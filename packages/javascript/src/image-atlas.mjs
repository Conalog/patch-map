import {CanvasTexture, SRGBColorSpace} from 'three';

const pageSize = 1024;
const maxPages = 2;
const maxImageSize = 256;
const maxPending = 32;
const maxCopiesPerFrame = 8;
// Tile origins and gutters protect bilinear samples through mip level 4.
const gutter = 16;
const pageBytes = pageSize * pageSize * 4;
const mipmappedPageBytes = (pageBytes - 1) / 3 * 4;

function alignedTileSize(size) {
  return Math.ceil(size / gutter) * gutter + gutter * 2;
}

function createPage() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = pageSize;
  const context = canvas.getContext('2d', {colorSpace: 'srgb'});
  if (!context) return undefined;
  return {canvas, context, texture: null, sources: new Set(),
    free: [{x: 0, y: 0, width: pageSize, height: pageSize}]};
}

function closePage(page) {
  page.texture?.dispose();
  page.canvas.width = page.canvas.height = 0;
}

function findFit(page, width, height) {
  let fit = -1;
  let smallestArea = Infinity;
  for (const [index, slot] of page.free.entries()) {
    const area = slot.width * slot.height;
    if (slot.width >= width && slot.height >= height && area < smallestArea) {
      fit = index;
      smallestArea = area;
    }
  }
  return fit;
}

function takeTile(page, index, width, height) {
  const [{x, y, width: availableWidth, height: availableHeight}] = page.free.splice(index, 1);
  if (availableWidth > width) {
    page.free.push({x: x + width, y, width: availableWidth - width, height});
  }
  if (availableHeight > height) {
    page.free.push({x, y: y + height, width: availableWidth, height: availableHeight - height});
  }
  return {x, y, width, height};
}

function returnTile(page, tile) {
  const {free} = page;
  for (let index = 0; index < free.length;) {
    const next = free[index];
    if (next.y === tile.y && next.height === tile.height &&
        (next.x + next.width === tile.x || tile.x + tile.width === next.x)) {
      tile = {...tile, x: Math.min(tile.x, next.x), width: tile.width + next.width};
    } else if (next.x === tile.x && next.width === tile.width &&
        (next.y + next.height === tile.y || tile.y + tile.height === next.y)) {
      tile = {...tile, y: Math.min(tile.y, next.y), height: tile.height + next.height};
    } else {
      index++;
      continue;
    }
    free.splice(index, 1);
    index = 0;
  }
  free.push(tile);
}

function stageImage(canvas, image, width, height, tileWidth, tileHeight) {
  // Replacing the scratch backing store also clears origin taint after a failed source.
  canvas.width = tileWidth;
  canvas.height = tileHeight;
  const context = canvas.getContext('2d', {colorSpace: 'srgb', willReadFrequently: true});
  if (!context) return false;
  const right = width + gutter;
  const bottom = height + gutter;
  const rightGutter = tileWidth - right;
  const bottomGutter = tileHeight - bottom;
  try {
    context.imageSmoothingEnabled = false;
    context.drawImage(image, gutter, gutter);
    context.drawImage(image, 0, 0, 1, height, 0, gutter, gutter, height);
    context.drawImage(image, width - 1, 0, 1, height, right, gutter, rightGutter, height);
    context.drawImage(image, 0, 0, width, 1, gutter, 0, width, gutter);
    context.drawImage(image, 0, height - 1, width, 1, gutter, bottom, width, bottomGutter);
    context.drawImage(image, 0, 0, 1, 1, 0, 0, gutter, gutter);
    context.drawImage(image, width - 1, 0, 1, 1, right, 0, rightGutter, gutter);
    context.drawImage(image, 0, height - 1, 1, 1, 0, bottom, gutter, bottomGutter);
    context.drawImage(image, width - 1, height - 1, 1, 1, right, bottom, rightGutter, bottomGutter);
    // Origin taint applies to the whole canvas. Check on scratch before touching a live page.
    context.getImageData(0, 0, 1, 1);
    return true;
  } catch {
    return false;
  }
}

export function createImageAtlas(upload, request) {
  const pages = [];
  const regions = new Map();
  const queue = new Set();
  const unavailable = new WeakSet();
  const fullAt = new WeakMap();
  const retired = [];
  let capacityVersion = 0;
  let scratch;
  let closed = false;
  let uploads = 0;
  let staged;

  function enqueue(source) {
    if (closed || !source || regions.has(source) || queue.has(source) ||
        unavailable.has(source) || fullAt.get(source) === capacityVersion || queue.size === maxPending) return;
    if (staged?.additions.has(source)) {
      staged.active.add(source);
      return;
    }
    const image = source.image;
    const width = image?.naturalWidth;
    const height = image?.naturalHeight;
    if (!image?.complete || !Number.isInteger(width) || !Number.isInteger(height) ||
        width < 1 || height < 1 || width !== image.width || height !== image.height ||
        width > maxImageSize || height > maxImageSize || source.colorSpace !== SRGBColorSpace ||
        !source.flipY || source.premultiplyAlpha) return;
    queue.add(source);
  }

  function finishUpload() {
    const {page, texture, additions, active, valid} = staged;
    if (valid === undefined) return [];
    staged = undefined;
    const published = [];
    for (const [source, region] of additions) {
      if (valid && active.has(source)) {
        page.sources.add(source);
        regions.set(source, region);
      } else {
        returnTile(page, region.tile);
        capacityVersion++;
        if (active.has(source)) unavailable.add(source);
      }
    }
    if (valid && active.size) {
      if (page.texture) retired.push(page.texture);
      page.texture = texture;
      for (const source of page.sources) {
        regions.get(source).uv.texture = texture;
        published.push(source);
      }
    } else {
      texture.dispose();
      if (!page.sources.size) {
        pages.splice(pages.indexOf(page), 1);
        closePage(page);
      }
    }
    return published;
  }

  function prepare() {
    if (staged) return finishUpload();
    if (!queue.size) return [];
    let changedPage;
    const additions = new Map();
    let attempts = 0;
    for (const source of queue) {
      if (attempts === maxCopiesPerFrame) break;
      const image = source.image;
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      const tileWidth = alignedTileSize(width);
      const tileHeight = alignedTileSize(height);
      let page = changedPage ?? pages.find(candidate => findFit(candidate, tileWidth, tileHeight) >= 0);
      if (page && findFit(page, tileWidth, tileHeight) < 0) {
        if (pages.length < maxPages || pages.some(candidate => findFit(candidate, tileWidth, tileHeight) >= 0)) {
          continue;
        }
        page = undefined;
      }
      if (!page && pages.length === maxPages) {
        fullAt.set(source, capacityVersion);
        queue.delete(source);
        continue;
      }
      attempts++;
      queue.delete(source);
      scratch ??= document.createElement('canvas');
      if (!stageImage(scratch, image, width, height, tileWidth, tileHeight)) {
        unavailable.add(source);
        continue;
      }
      if (!page) {
        page = createPage();
        if (!page) {
          unavailable.add(source);
          continue;
        }
        pages.push(page);
      }
      const tile = takeTile(page, findFit(page, tileWidth, tileHeight), tileWidth, tileHeight);
      try {
        page.context.clearRect(tile.x, tile.y, tileWidth, tileHeight);
        page.context.drawImage(scratch, tile.x, tile.y);
      } catch {
        returnTile(page, tile);
        unavailable.add(source);
        if (!page.sources.size && changedPage !== page) {
          pages.splice(pages.indexOf(page), 1);
          closePage(page);
        }
        continue;
      }
      changedPage = page;
      additions.set(source, {page, tile, uv: {
        texture: null, u: (tile.x + gutter) / pageSize,
        v: 1 - (tile.y + gutter + height) / pageSize,
        du: width / pageSize, dv: height / pageSize, width, height,
        mipScale: Math.min(gutter, (width | height) & -(width | height)),
      }});
    }
    if (!changedPage) return [];
    // Upload into a separate texture. The published binding and its pixels stay valid
    // until the backend accepts the replacement and the batcher has switched its UVs.
    const texture = new CanvasTexture(changedPage.canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.userData.imageAtlas = true;
    const transaction = staged = {page: changedPage, texture, additions, active: new Set(additions.keys()), valid: undefined};
    uploads++;
    let accepted;
    try {
      accepted = upload(texture);
    } catch {
      accepted = false;
    }
    if (typeof accepted === 'boolean') {
      transaction.valid = accepted;
      return finishUpload();
    }
    const finish = valid => {
      if (closed || staged !== transaction) return;
      transaction.valid = valid;
      request();
    };
    accepted.then(finish, () => finish(false));
    return [];
  }

  return {
    enqueue, prepare,
    get(source) { return regions.get(source)?.uv; },
    get pending() { return staged ? staged.valid !== undefined : queue.size > 0; },
    releaseRetired() {
      for (const texture of retired) texture.dispose();
      retired.length = 0;
    },
    release(source) {
      queue.delete(source);
      staged?.active.delete(source);
      const region = regions.get(source);
      if (!region) return;
      regions.delete(source);
      capacityVersion++;
      const {page, tile} = region;
      page.sources.delete(source);
      if (page.sources.size || staged?.page === page) {
        returnTile(page, tile);
        return;
      }
      pages.splice(pages.indexOf(page), 1);
      closePage(page);
    },
    stats() {
      const textures = pages.filter(page => page.texture).length + retired.length + (staged ? 1 : 0);
      return {pages: pages.length, regions: regions.size, pending: queue.size + (staged?.active.size ?? 0), uploads,
        gpuBytes: textures * mipmappedPageBytes, uploadBytes: uploads * pageBytes};
    },
    dispose() {
      if (closed) return;
      closed = true;
      queue.clear();
      regions.clear();
      staged?.texture.dispose();
      staged = undefined;
      for (const texture of retired) texture.dispose();
      retired.length = 0;
      for (const page of pages) closePage(page);
      pages.length = 0;
      if (scratch) scratch.width = scratch.height = 0;
      scratch = undefined;
    },
  };
}
