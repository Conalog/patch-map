import * as THREE from 'three';
import {rectangleLayer, textureLayer} from './three-backend.mjs';

const names = ['rectBounds', 'rectShape', 'rectFill', 'rectBorder', 'rectTiming'];
const dimOffset = names.length * 4;
const cornerOffset = dimOffset + 1;
const idleRunMs = 2000;
const retirementBudgetMs = 2;
// The base label plus both palettes fit within 16 fragment texture bindings.
const imagePaletteLimit = 3;
const rasterPaletteLimit = 12;

function sameRasterLabel(first, second) {
  const a = first.source, b = second.source;
  const from = a.parent, to = b.parent;
  return first.map === second.map && first.dimsWithBackground === second.dimsWithBackground &&
    a.material.opacity === b.material.opacity && a.material.color.equals(b.material.color) &&
    a.position.x === b.position.x && a.position.y === b.position.y &&
    a.scale.x === b.scale.x && a.scale.y === b.scale.y && a.rotation.z === b.rotation.z &&
    from.position.x === to.position.x && from.position.y === to.position.y && from.rotation.z === to.rotation.z;
}

function place(source, frame, region) {
  const group = source.parent;
  const angle = group.rotation.z;
  const sine = angle ? Math.sin(angle) : 0;
  const cosine = angle ? Math.cos(angle) : 1;
  frame.x = group.position.x + source.position.x * cosine - source.position.y * sine;
  frame.y = group.position.y + source.position.x * sine + source.position.y * cosine;
  frame.angle = angle + source.rotation.z;
  frame.sine = frame.angle ? Math.sin(frame.angle) : 0;
  frame.cosine = frame.angle ? Math.cos(frame.angle) : 1;
  frame.width = source.scale.x;
  frame.height = -source.scale.y;
  if (region) {
    const x = (region.x - .5) * frame.width;
    const y = (region.y - .5) * frame.height;
    frame.x += x * frame.cosine - y * frame.sine;
    frame.y += x * frame.sine + y * frame.cosine;
    frame.width *= region.width;
    frame.height *= region.height;
  }
  return frame;
}

export function meshBounds(mesh) {
  const frame = place(mesh, {});
  const halfWidth = (Math.abs(frame.cosine * frame.width) + Math.abs(frame.sine * frame.height)) / 2;
  const halfHeight = (Math.abs(frame.sine * frame.width) + Math.abs(frame.cosine * frame.height)) / 2;
  return {left: frame.x - halfWidth, right: frame.x + halfWidth,
    top: frame.y - halfHeight, bottom: frame.y + halfHeight};
}

function makeRun(plane, material, rectStyles) {
  const stride = cornerOffset + (rectStyles ? 4 : 0);
  const mesh = new THREE.Mesh(new THREE.InstancedBufferGeometry(), material);
  mesh.frustumCulled = false;
  let capacity = 0;
  let count = 0;
  let buffer;
  let firstChange = Infinity;
  let lastChange = -1;

  function write(index, frame, entry, glyph) {
    const {source} = entry;
    const bounds = index * stride;
    const shape = bounds + 4;
    const color = shape + 4;
    const outline = color + 4;
    const timing = outline + 4;
    const uniforms = source.material.userData.rectangle;
    const fill = uniforms ? uniforms.color : source.material.color;
    const motion = source.userData.heightMotion;
    const visible = source.visible && source.parent.visible && frame.width !== 0 && (frame.height !== 0 || motion?.height);
    // Expand only the submitted quad. Selection still reads the original mesh frame.
    const borderOutset = uniforms?.borderOutset ?? 0;
    const borderExpansion = 2 * borderOutset;
    const values = buffer.array;
    const label = glyph && source.userData.glyphLabel;
    const x = glyph ? (glyph.x - .5) * frame.width : 0;
    const y = glyph ? (glyph.y - .5) * frame.height : 0;
    values[bounds] = frame.x + x * frame.cosine - y * frame.sine;
    values[bounds + 1] = frame.y + x * frame.sine + y * frame.cosine;
    values[bounds + 2] = visible ? frame.width * (glyph?.width ?? 1) + borderExpansion : 0;
    values[bounds + 3] = visible ? frame.height * (glyph?.height ?? 1) + borderExpansion : 0;
    values[shape] = frame.sine;
    values[shape + 1] = frame.cosine;
    values[shape + 2] = uniforms
      ? rectStyles ? uniforms.fillOpacity ?? 1 : uniforms.radius ? uniforms.radius + borderOutset : 0
      : Number(entry.rasterRepeat);
    values[shape + 3] = uniforms?.selectionStrokeCssPx ?? (entry.imageSlot === undefined ? -1 : -2 - entry.imageSlot);
    values[color] = fill.r * (label?.color.r ?? 1);
    values[color + 1] = fill.g * (label?.color.g ?? 1);
    values[color + 2] = fill.b * (label?.color.b ?? 1);
    values[color + 3] = label ? source.material.opacity * label.opacity : source.material.opacity;
    const region = glyph ?? entry.imageRegion;
    values[outline] = uniforms?.borderColor.r ?? region?.u ?? 0;
    values[outline + 1] = uniforms?.borderColor.g ?? region?.v ?? 0;
    values[outline + 2] = uniforms?.borderColor.b ?? region?.du ?? 1;
    values[outline + 3] = uniforms?.borderWidth ?? region?.dv ?? 1;
    values[timing] = visible && motion ? motion.height + borderExpansion : values[bounds + 3];
    values[timing + 1] = motion?.shiftY ?? 0;
    values[timing + 2] = motion?.start ?? 0;
    values[timing + 3] = motion?.end ?? 0;
    values[bounds + dimOffset] = entry.dimsWithBackground;
    if (rectStyles && uniforms) {
      const target = bounds + cornerOffset;
      const radius = uniforms.radius ?? 0;
      if (typeof radius === 'number') {
        values.fill(radius ? radius + borderOutset : 0, target, target + 4);
      } else {
        values[target] = radius.topLeft ? radius.topLeft + borderOutset : 0;
        values[target + 1] = radius.topRight ? radius.topRight + borderOutset : 0;
        values[target + 2] = radius.bottomRight ? radius.bottomRight + borderOutset : 0;
        values[target + 3] = radius.bottomLeft ? radius.bottomLeft + borderOutset : 0;
      }
    }
    firstChange = Math.min(firstChange, index);
    lastChange = Math.max(lastChange, index);
  }

  function reserve(additional) {
    const index = count;
    count += additional;
    if (count <= capacity) return index;
    capacity = Math.max(16, capacity);
    while (capacity < count) capacity *= 2;
    const geometry = new THREE.InstancedBufferGeometry().copy(plane);
    const values = new Float32Array(capacity * stride);
    if (buffer) values.set(buffer.array);
    buffer = new THREE.InstancedInterleavedBuffer(values, stride).setUsage(THREE.DynamicDrawUsage);
    for (const [index, name] of names.entries()) {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 4, index * 4));
    }
    geometry.setAttribute('dimBackground', new THREE.InterleavedBufferAttribute(buffer, 1, dimOffset));
    if (rectStyles) geometry.setAttribute('rectCorners', new THREE.InterleavedBufferAttribute(buffer, 4, cornerOffset));
    mesh.geometry.dispose();
    mesh.geometry = geometry;
    return index;
  }

  function writeStroke(index, {material, userData: {strokeQuads, polygon}}) {
    const values = buffer.array;
    let {color, opacity} = polygon ?? material;
    const borderStart = polygon?.end;
    let offset = index * stride;
    for (let point = 0; point < strokeQuads.length; point += 8, offset += stride) {
      if (point === borderStart) ({color, opacity} = material);
      // A negative radius marks four explicit corners encoded in the existing
      // bounds, shape and timing attributes.
      for (let i = 0; i < 6; i++) values[offset + i] = strokeQuads[point + i];
      values[offset + 6] = -1;
      values[offset + 7] = 0;
      values[offset + 8] = color.r;
      values[offset + 9] = color.g;
      values[offset + 10] = color.b;
      values[offset + 11] = opacity;
      values.fill(0, offset + 12, offset + stride);
      values[offset + 16] = strokeQuads[point + 6];
      values[offset + 17] = strokeQuads[point + 7];
    }
    firstChange = Math.min(firstChange, index);
    lastChange = Math.max(lastChange, offset / stride - 1);
  }

  return {
    mesh, rectStyles,
    begin(order) {
      count = 0;
      mesh.renderOrder = order;
      mesh.visible = true;
    },
    push(frame, entry, glyph) {
      const index = reserve(1);
      write(index, frame, entry, glyph);
      return index;
    },
    pushStroke(source, count) {
      const index = reserve(count);
      writeStroke(index, source);
      return index;
    },
    writeStroke,
    write,
    setSelectionOutlineSize(index, width, height) {
      const offset = index * stride;
      const values = buffer.array;
      values[offset + 2] = width;
      values[offset + 3] = height;
      values[offset + 16] = height; // Same static height at both ends of the shader interpolation.
      firstChange = Math.min(firstChange, index);
      lastChange = Math.max(lastChange, index);
    },
    flush() {
      if (lastChange < firstChange) return;
      mesh.geometry.instanceCount = count;
      const {array} = buffer;
      let area = 0, stroke = false;
      for (let offset = 0; offset < count * stride; offset += stride) {
        if (array[offset + 6] < 0) stroke = true;
        else area += Math.abs(array[offset + 2]) * Math.max(Math.abs(array[offset + 3]), Math.abs(array[offset + 16]));
      }
      mesh.userData.batchArea = area;
      mesh.userData.emptyBatch = area === 0 && !stroke;
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(firstChange * stride, (lastChange - firstChange + 1) * stride);
      buffer.needsUpdate = true;
      firstChange = Infinity;
      lastChange = -1;
    },
  };
}

export function createOrderedBatches(plane, imageAtlas, pixelRatio = 1) {
  const scene = new THREE.Scene();
  const rectangles = rectangleLayer();
  const rectangleLayers = [rectangles];
  const blockSize = imageAtlas ? 768 : 512;
  const glyphLimit = blockSize * 4;
  const blocks = [];
  const entries = new WeakMap();
  const pendingBlocks = new Set();
  const idleBlocks = new Set();
  const mixedLayers = new Map();
  const imageLayers = new Map();
  const imageBlocks = new Map();
  const zoomDependentBlocks = new Set();
  const retiredImages = new Set();
  const atlasLayers = [];
  let retirementTimer;
  let preparedZoom = 1;
  const frame = {};

  function requireRectStyles(block, source) {
    const style = source.material.userData.rectangle;
    if (block.rectStyles || !style || (typeof (style.radius ?? 0) === 'number' && (style.fillOpacity ?? 1) === 1)) return;
    // Keep the compact path for untouched blocks. Avoid resizing a block's
    // instance buffers again when the user toggles its styles during editing.
    block.rectStyles = block.checkMaps = block.rebuild = true;
  }

  function createBlock() {
    const block = {entries: [], runs: [], activeRuns: 0, changed: new Set(), rebuild: true,
      maps: new Map(), visibleLabels: 0, checkMaps: false, separateLabels: false,
      labelSlots: false, mixed: null, reservedGlyphs: 0, rasterPalette: [],
      imageMaps: new Map(), visibleImages: new Map(), imagePalette: [], imageLayers: new Map(), checkImages: false};
    pendingBlocks.add(block);
    return block;
  }

  function releaseBlockMembership(block) {
    releaseImageLayers(block);
    const mixed = block.mixed;
    if (mixed && !mixed.label.value?.userData.glyphAtlas && --mixed.blocks === 0) {
      mixedLayers.delete(mixed.key);
      mixed.label.value = null;
      mixed.material.dispose();
    }
    block.mixed = null;
    if (imageAtlas) for (const map of block.imageMaps.keys()) {
      const owners = imageBlocks.get(map);
      owners.delete(block);
      if (!owners.size) {
        imageBlocks.delete(map);
        retiredImages.add(map);
      }
    }
    block.maps.clear();
    block.imageMaps.clear();
    block.visibleImages.clear();
    block.imagePalette.length = 0;
    block.rasterPalette.length = 0;
    block.changed.clear();
    block.visibleLabels = block.reservedGlyphs = 0;
    block.hasStroke = false;
    block.separateLabels = block.labelSlots = false;
    zoomDependentBlocks.delete(block);
  }

  // Value updates and moves within a block retain its resource indices.
  function rebuildBlockMembership(block) {
    releaseBlockMembership(block);
    for (const entry of block.entries) {
      entry.block = block;
      entry.run = null;
      entry.rasterRepeat = false;
      block.reservedGlyphs += entry.reserved;
      if (entry.kind === 'stroke') block.hasStroke = true;
      if (entry.kind === 'rect') requireRectStyles(block, entry.source);
      if (entry.kind === 'text' && entry.map) {
        block.visibleLabels++;
        block.maps.set(entry.map, (block.maps.get(entry.map) ?? 0) + 1);
      }
      if (entry.kind !== 'image') continue;
      entry.checkAtlas = true;
      if (entry.map) {
        block.imageMaps.set(entry.map, (block.imageMaps.get(entry.map) ?? 0) + 1);
        if (imageAtlas) {
          let owners = imageBlocks.get(entry.map);
          if (!owners) imageBlocks.set(entry.map, owners = new Set());
          owners.add(block);
          retiredImages.delete(entry.map);
        }
      }
      if (entry.visibleImage)
        block.visibleImages.set(entry.visibleImage, (block.visibleImages.get(entry.visibleImage) ?? 0) + 1);
    }
    block.checkMaps = block.checkImages = block.rebuild = true;
    pendingBlocks.add(block);
  }

  function disposeBlock(block) {
    releaseBlockMembership(block);
    for (const run of block.runs) {
      scene.remove(run.mesh);
      disposeRun(run);
    }
    block.runs.length = block.activeRuns = 0;
    idleBlocks.delete(block);
    pendingBlocks.delete(block);
  }

  function track(source, kind, dimsWithBackground = false, before) {
    const anchor = before === undefined ? undefined : entries.get(before);
    if (before !== undefined && !anchor) throw new Error('UNKNOWN_BATCH_ANCHOR');
    if (entries.has(source)) throw new Error('DUPLICATE_BATCH_SOURCE');
    let block = anchor?.block ?? blocks.at(-1);
    if (!block || (!anchor && block.entries.length === blockSize)) {
      block = createBlock();
      blocks.push(block);
    }
    if (kind === 'stroke') block.hasStroke = true;
    if (kind === 'rect') requireRectStyles(block, source);
    const entry = {source, kind, block, dimsWithBackground, map: null, reserved: 0, glyphCount: 0,
      rasterRepeat: false, active: false, alias: null, run: null};
    if (anchor) block.entries.splice(block.entries.indexOf(anchor), 0, entry);
    else block.entries.push(entry);
    entries.set(source, entry);
    block.rebuild = true;
    pendingBlocks.add(block);
    if (block.entries.length > blockSize) {
      const next = createBlock();
      next.entries = block.entries.splice(Math.ceil(block.entries.length / 2));
      blocks.splice(blocks.indexOf(block) + 1, 0, next);
      rebuildBlockMembership(block);
      rebuildBlockMembership(next);
    }
  }

  function untrack(source) {
    const entry = entries.get(source);
    if (!entry) return false;
    const block = entry.block;
    const index = blocks.indexOf(block);
    block.entries.splice(block.entries.indexOf(entry), 1);
    entries.delete(source);
    if (entry.alias) {
      entry.texture.sync(null);
      scene.remove(entry.alias);
      entry.texture.material.dispose();
    }
    entry.run = entry.alias = entry.texture = null;
    if (!block.entries.length) {
      disposeBlock(block);
      blocks.splice(index, 1);
      return true;
    }
    rebuildBlockMembership(block);
    const previous = blocks[index - 1];
    const next = blocks[index + 1];
    const canMerge = other => other && block.entries.length + other.entries.length <= blockSize &&
      block.reservedGlyphs + other.reservedGlyphs <= glyphLimit;
    const neighbor = canMerge(next) ? next : canMerge(previous) ? previous : null;
    if (neighbor) {
      const first = neighbor === previous ? neighbor : block;
      const second = neighbor === previous ? block : neighbor;
      first.entries.push(...second.entries);
      disposeBlock(second);
      second.entries.length = 0;
      blocks.splice(blocks.indexOf(second), 1);
      rebuildBlockMembership(first);
    }
    return true;
  }

  function orderBefore(sources, anchor) {
    if (!sources.length) return;
    const boundary = entries.get(anchor);
    let block = boundary.block;
    let blockIndex;
    let slot = block.entries.indexOf(boundary);
    let membershipChanged;
    // The owner's sources occupy the contiguous slots before its outline.
    // Keep the commands and render orders in sync without untracking them.
    for (let i = sources.length - 1; i >= 0; i--) {
      if (--slot < 0) {
        blockIndex ??= blocks.indexOf(block);
        block = blocks[--blockIndex];
        slot = block.entries.length - 1;
      }
      const source = sources[i];
      const entry = entries.get(source);
      const order = anchor.renderOrder - 1 + (i + 1) / (sources.length + 1);
      if (block.entries[slot] === entry && source.renderOrder === order) continue;
      block.entries[slot] = entry;
      source.renderOrder = order;
      if (entry.alias) entry.alias.renderOrder = order;
      if (entry.block !== block) (membershipChanged ??= new Set()).add(block);
      block.rebuild = true;
      pendingBlocks.add(block);
    }
    if (membershipChanged) for (const changed of membershipChanged) rebuildBlockMembership(changed);
  }

  function updateOrder(sources) {
    let index = 0;
    for (const block of blocks) {
      if (sources && !block.entries.every((entry, i) => entry.source === sources[index + i])) {
        block.entries = block.entries.map((_, i) => entries.get(sources[index + i]));
        rebuildBlockMembership(block);
      }
      let lastRun;
      for (const entry of block.entries) {
        const order = index++;
        // A retained run keeps its instance buffer. Only its painter position
        // moves. Changed blocks assign their run positions when prepared.
        if (!block.rebuild && entry.run && entry.run !== lastRun) {
          entry.run.mesh.renderOrder = order;
          lastRun = entry.run;
        }
        entry.source.renderOrder = order;
        if (entry.alias) entry.alias.renderOrder = order;
      }
    }
    return index;
  }

  // Only live glyph ranges count against a block. An overflow label is drawn
  // with its ordinary whole-string texture at the same painter position.
  function reserveGlyphs(source, needed) {
    const entry = entries.get(source);
    const total = entry.block.reservedGlyphs - entry.reserved + needed;
    // A move can transfer existing reservations into a full block. Releasing
    // or shrinking a reservation must still succeed in that block.
    if (needed > entry.reserved && total > glyphLimit) return false;
    entry.block.reservedGlyphs = total;
    entry.reserved = needed;
    return true;
  }

  function invalidate(source) {
    const entry = entries.get(source);
    const block = entry.block;
    if (entry.kind === 'rect') requireRectStyles(block, source);
    if (entry.kind === 'stroke') {
      const count = source.userData.strokeQuads.length / 8;
      if (count !== entry.strokeCount) {
        entry.strokeCount = count;
        block.rebuild = true;
      }
    } else if (entry.kind === 'text') {
      if (entry.glyphCount !== entry.reserved) {
        entry.glyphCount = entry.reserved;
        block.rebuild = true;
      }
      const map = isVisible(source) ? source.material.map : null;
      if (map !== entry.map) {
        if (entry.map) {
          block.visibleLabels--;
          const count = block.maps.get(entry.map) - 1;
          if (count) block.maps.set(entry.map, count);
          else block.maps.delete(entry.map);
        }
        if (map) {
          block.visibleLabels++;
          block.maps.set(map, (block.maps.get(map) ?? 0) + 1);
        }
        entry.map = map;
        block.checkMaps = true;
      }
    } else if (entry.kind === 'image') {
      const map = source.material.map ?? null;
      const visible = Boolean(map && isVisible(source));
      if (imageAtlas) {
        if (visible) imageAtlas.enqueue(map, source.scale);
        const previous = entry.visibleImage;
        entry.visibleImage = visible ? map : null;
        if (previous !== entry.visibleImage) {
          entry.checkAtlas = true;
          if (visible) block.checkImages = true;
          if (previous) {
            const count = block.visibleImages.get(previous) - 1;
            if (count) block.visibleImages.set(previous, count);
            else {
              block.visibleImages.delete(previous);
              block.checkImages = true;
            }
          }
          if (visible) {
            const count = block.visibleImages.get(map) ?? 0;
            block.visibleImages.set(map, count + 1);
            if (!count) block.checkImages = true;
          }
        }
      }
      if (map !== entry.map) {
        const previousPage = entry.imageRegion?.texture;
        if (entry.map) {
          const count = block.imageMaps.get(entry.map) - 1;
          if (count) block.imageMaps.set(entry.map, count);
          else {
            block.imageMaps.delete(entry.map);
            if (imageAtlas) {
              const owners = imageBlocks.get(entry.map);
              owners.delete(block);
              if (!owners.size) {
                imageBlocks.delete(entry.map);
                retiredImages.add(entry.map);
              }
            }
          }
        }
        if (map) {
          const count = block.imageMaps.get(map) ?? 0;
          block.imageMaps.set(map, count + 1);
          if (imageAtlas && !count) {
            let owners = imageBlocks.get(map);
            if (!owners) imageBlocks.set(map, owners = new Set());
            owners.add(block);
            retiredImages.delete(map);
          }
        }
        entry.map = map;
        const region = imageAtlas?.get(map);
        entry.imageRegion = region && atlasZoomLimit(entry, region) <= preparedZoom ? region : undefined;
        if (!previousPage || entry.imageRegion?.texture !== previousPage || !entry.run) {
          entry.imageRegion = undefined;
          block.checkImages = true;
          block.rebuild = true;
        }
      } else if (block.imagePalette.length < imagePaletteLimit && readyImage(map) &&
          !imageAtlas?.get(map) && !block.imagePalette.includes(map)) {
        // TextureLoader keeps its map identity while the image becomes ready.
        block.checkImages = true;
      }
      const region = visible && imageAtlas?.get(map);
      const zoomLimit = region ? atlasZoomLimit(entry, region) : Infinity;
      if (entry.atlasZoomLimit !== zoomLimit) {
        entry.atlasZoomLimit = zoomLimit;
        if (region || entry.imageRegion) {
          entry.checkAtlas = true;
          block.checkImages = true;
        }
      }
      if (!entry.run && entry.active !== visible) block.rebuild = true;
    }
    block.changed.add(entry);
    pendingBlocks.add(block);
  }

  // A selection outline keeps its painter-order slot. A selection delta changes only its
  // dimensions in the CPU buffer. prepare() publishes the range on the next draw.
  function setSelectionOutlineVisible(source, selected) {
    if (source.visible === selected) return;
    source.visible = selected;
    const entry = entries.get(source);
    if (!entry.run || entry.block.rebuild) return; // Rebuild reads source.visible.
    const visible = selected && source.parent.visible && source.scale.x !== 0 && source.scale.y !== 0;
    entry.run.setSelectionOutlineSize(entry.index, visible ? source.scale.x : 0, visible ? -source.scale.y : 0);
    pendingBlocks.add(entry.block);
  }

  function setHighlightTarget(source, highlighted) {
    const entry = entries.get(source);
    entry.dimsWithBackground = !highlighted;
    entry.block.changed.add(entry);
    pendingBlocks.add(entry.block);
  }

  function isVisible(source) {
    return source.visible && source.parent.visible && source.scale.x !== 0 && source.scale.y !== 0;
  }

  function placeAlias(entry) {
    const {alias, source} = entry;
    entry.texture.sync(source.material.map, entry.dimsWithBackground);
    place(source, frame, entry.map?.userData.labelRegion);
    alias.position.set(frame.x, frame.y, 0);
    alias.rotation.z = frame.angle;
    alias.scale.set(frame.width, -frame.height, 1);
  }

  function readyImage(map) {
    return map?.image?.width > 0 && map.image.height > 0;
  }

  function releaseImageLayers(block) {
    for (const layer of block.imageLayers.values()) {
      if (--layer.blocks) continue;
      imageLayers.delete(layer.key);
      if (layer.label) layer.label.value = null;
      for (const image of layer.images) image.value = null;
      layer.material.dispose();
    }
    block.imageLayers.clear();
  }

  function atlasZoomLimit({source}, region) {
    if (source.userData.heightMotion) return Infinity;
    return Math.max(region.width / source.scale.x, region.height / Math.abs(source.scale.y)) /
      (pixelRatio * region.mipScale);
  }

  function updateImagePalette(block) {
    block.checkImages = false;
    const pages = new Set();
    const ordinary = new Set();
    block.minZoom = 0;
    if (imageAtlas && block.visibleImages.size) for (const entry of block.entries) {
      if (!entry.visibleImage) continue;
      const region = imageAtlas.get(entry.map);
      const previous = entry.useAtlas;
      if (!region) {
        entry.useAtlas = false;
        if (previous) block.rebuild = true;
        ordinary.add(entry.map);
        continue;
      }
      const limit = entry.atlasZoomLimit = atlasZoomLimit(entry, region);
      // Zooming out can require the ordinary mip chain. Keep that binding during
      // camera motion; reconsider atlas sampling at the next element change.
      if (entry.checkAtlas || entry.atlasCandidate !== region) {
        entry.useAtlas = limit <= preparedZoom;
        entry.atlasCandidate = region;
      } else if (limit > preparedZoom) entry.useAtlas = false;
      entry.checkAtlas = false;
      if (Boolean(previous) !== entry.useAtlas) block.rebuild = true;
      if (entry.useAtlas) {
        block.minZoom = Math.max(block.minZoom, limit);
        pages.add(region.texture);
      } else {
        ordinary.add(entry.map);
      }
    }
    if (block.minZoom > 0) zoomDependentBlocks.add(block);
    else zoomDependentBlocks.delete(block);
    const repeated = map => block.imageMaps.get(map) >= 2 && readyImage(map) &&
      (ordinary.has(map) || !imageAtlas?.get(map));
    const palette = [...pages];
    const choices = imageAtlas
      ? [...block.imagePalette.filter(map => ordinary.has(map)), ...ordinary]
      : [...block.imagePalette, ...block.imageMaps.keys()];
    for (const map of choices) {
      if (palette.length >= imagePaletteLimit) break;
      if (repeated(map) && !palette.includes(map)) palette.push(map);
    }
    if (palette.length === block.imagePalette.length && palette.every((map, i) => map === block.imagePalette[i])) return;
    releaseImageLayers(block);
    block.imagePalette = palette;
    block.rebuild = true;
  }

  function rectangleMaterial(block) {
    const index = Number(Boolean(block.hasStroke)) + 2 * Number(Boolean(block.rectStyles));
    return rectangleLayers[index] ??= rectangleLayer(null, {...rectangles,
      strokeQuads: Boolean(block.hasStroke), rectStyles: Boolean(block.rectStyles)});
  }

  function atlasMaterial(block, map) {
    const index = Number(Boolean(block.hasStroke)) + 2 * Number(Boolean(block.rectStyles));
    return atlasLayers[index] ??= rectangleLayer(map, rectangleMaterial(block));
  }

  function imageMaterial(block, base) {
    if (!block.imagePalette.length && !block.rasterPalette.length) return base.material;
    let layer = block.imageLayers.get(base);
    if (!layer) {
      const map = base.label?.value ?? null;
      const palette = [...block.imagePalette, ...block.rasterPalette];
      const key = `${base.strokeQuads}:${base.rectStyles}:${map?.id ?? -1}:${palette.map(image => image.id).join(':')}`;
      layer = imageLayers.get(key);
      if (!layer) {
        layer = rectangleLayer(map, base, palette);
        layer.key = key;
        layer.blocks = 0;
        imageLayers.set(key, layer);
      }
      layer.blocks++;
      block.imageLayers.set(base, layer);
    }
    return layer.material;
  }

  function dominantMap(block, previous) {
    const minimum = Math.max(2, Math.floor(block.visibleLabels / 2) + 1);
    // Even if every duplicate belongs to one map, it cannot reach a majority.
    if (block.visibleLabels - block.maps.size + 1 < minimum) return null;
    if (block.maps.get(previous) >= minimum) return previous;
    for (const [map, count] of block.maps) if (count >= minimum) return map;
    return null;
  }

  function updateLabelMaterial(block) {
    block.checkMaps = false;
    const previous = block.mixed?.label.value ?? null;
    const map = dominantMap(block, previous);
    // Raster fallbacks can use ordinary mipmapped textures in the same ordered
    // run as the rectangles and images. Glyph-atlas labels keep their own path.
    const previousRaster = block.rasterPalette;
    const repeated = texture => texture !== map && !texture.userData.glyphAtlas && block.maps.get(texture) >= 2;
    const raster = previousRaster.filter(repeated);
    for (const texture of block.maps.keys()) {
      if (raster.length >= rasterPaletteLimit) break;
      if (repeated(texture) && !raster.includes(texture)) raster.push(texture);
    }
    if (raster.length !== previousRaster.length || raster.some((texture, i) => texture !== previousRaster[i])) {
      releaseImageLayers(block);
      block.rasterPalette = raster;
      block.rebuild = true;
    }
    const separate = block.maps.size > (map ? 1 : 0) + raster.length;
    // Reserve positions only in blocks that actually use the mixed draw. Keep
    // those slots through zoom-out; a diverse visible block uses the plain runs.
    // Glyph labels already rebuild when their instance count changes. Reserving
    // an extra quad for each offscreen label only adds work at viewport edges.
    const slots = map ? !map.userData.glyphAtlas : !block.visibleLabels && block.labelSlots;
    if (slots !== block.labelSlots) block.rebuild = true;
    block.labelSlots = slots;
    if (block.separateLabels || separate || raster.length) {
      if (map !== previous) block.rebuild = true;
      else for (const entry of block.changed) {
        if (entry.kind !== 'text') continue;
        const rasterSlot = raster.indexOf(entry.map);
        const slot = rasterSlot < 0 ? undefined : block.imagePalette.length + rasterSlot;
        const separateEntry = !entry.glyphCount && entry.map && entry.map !== map && slot === undefined;
        if (entry.imageSlot !== slot || Boolean(separateEntry) !== entry.active) {
          block.rebuild = true;
          break;
        }
      }
    }
    block.separateLabels = separate;
    if (map === previous && (!block.mixed || block.mixed.rectStyles === Boolean(block.rectStyles))) return;
    // Mixed image variants also hold the label texture. Drop them before the
    // ordinary label layer releases its last reference to that texture.
    releaseImageLayers(block);
    if (block.imagePalette.length || raster.length) block.rebuild = true;
    if (block.mixed && !previous.userData.glyphAtlas && --block.mixed.blocks === 0) {
      mixedLayers.delete(block.mixed.key);
      block.mixed.label.value = null;
      block.mixed.material.dispose();
    }
    block.mixed = null;
    if (map?.userData.glyphAtlas) {
      block.mixed = atlasMaterial(block, map);
    } else if (map) {
      const key = `${!!block.hasStroke}:${!!block.rectStyles}:${map.id}`;
      block.mixed = mixedLayers.get(key);
      if (!block.mixed) {
        block.mixed = rectangleLayer(map, rectangleMaterial(block));
        block.mixed.key = key;
        block.mixed.blocks = 0;
        mixedLayers.set(key, block.mixed);
      }
      block.mixed.blocks++;
    }
    for (const run of block.runs) run.mesh.material = (block.mixed ?? rectangleMaterial(block)).material;
  }

  function writeEntry(entry, append) {
    const {run, source} = entry;
    if (entry.kind === 'stroke') {
      if (append) entry.index = run.pushStroke(source, entry.strokeCount);
      else run.writeStroke(entry.index, source);
      return;
    }
    place(source, frame, entry.map?.userData.labelRegion);
    const glyphs = source.userData.glyphLabel?.glyphs;
    if (!glyphs) {
      if (append) entry.index = run.push(frame, entry);
      else run.write(entry.index, frame, entry);
      return;
    }
    for (let i = 0; i < glyphs.length; i++) {
      if (append) {
        const slot = run.push(frame, entry, glyphs[i]);
        if (!i) entry.index = slot;
      } else run.write(entry.index + i, frame, entry, glyphs[i]);
    }
  }

  // Hidden rects, including the editor's GPU outline slots, do not break a
  // run of matching draws. Keep every slot for incremental edits.
  function markRasterRepeats(block, mainRaster) {
    let head;
    let hasRepeats = false;
    for (const entry of block.entries) {
      if (entry.kind === 'rect' && !entry.source.visible) continue;
      const eligible = entry.kind === 'text' && !entry.glyphCount && entry.map &&
        (entry.map === mainRaster || block.rasterPalette.includes(entry.map));
      const repeat = Boolean(eligible && head && sameRasterLabel(head, entry));
      if (entry.rasterRepeat !== repeat) {
        entry.rasterRepeat = repeat;
        block.changed.add(entry);
      }
      if (repeat) hasRepeats = true;
      else head = eligible ? entry : undefined;
    }
    block.hasRasterRepeats = hasRepeats;
  }

  function disposeRun(run) {
    run.mesh.geometry.dispose();
    run.mesh.dispose();
  }

  function retireIdleRuns() {
    retirementTimer = undefined;
    const now = performance.now();
    let next = Infinity;
    for (const block of idleBlocks) {
      const {runs, activeRuns} = block;
      // Higher slots become idle first and can be removed without moving other slots.
      while (runs.length > activeRuns && runs.at(-1).retireAt <= now) {
        const run = runs.pop();
        scene.remove(run.mesh);
        disposeRun(run);
        if (performance.now() - now >= retirementBudgetMs) {
          retirementTimer = setTimeout(retireIdleRuns, 16);
          return;
        }
      }
      if (runs.length === activeRuns) idleBlocks.delete(block);
      else next = Math.min(next, runs.at(-1).retireAt);
    }
    if (next < Infinity) retirementTimer = setTimeout(retireIdleRuns, Math.max(0, next - performance.now()));
  }

  function rebuild(block) {
    let activeRun = null;
    let runIndex = 0;
    let runGlyphs = 0;
    // Keep admitted labels when they move into the same block, with the same
    // bound on the glyph buffer of each draw run.
    const splitGlyphRuns = block.reservedGlyphs > glyphLimit;
    const baseRectangles = rectangleMaterial(block);
    for (const entry of block.entries) {
      const {source} = entry;
      if (entry.kind === 'stroke' && !entry.strokeCount) {
        entry.run = null;
        continue;
      }
      const region = entry.kind === 'image' && entry.useAtlas ? imageAtlas?.get(entry.map) : undefined;
      const rasterSlot = entry.kind === 'text' && !entry.glyphCount ? block.rasterPalette.indexOf(entry.map) : -1;
      const imageSlot = rasterSlot >= 0 ? block.imagePalette.length + rasterSlot :
        entry.kind === 'image' ? block.imagePalette.indexOf(region?.texture ?? entry.map) : -1;
      entry.imageSlot = imageSlot < 0 ? undefined : imageSlot;
      entry.imageRegion = imageSlot < 0 ? undefined : region;
      const labelSlot = entry.kind === 'text' && block.labelSlots && (!entry.map || entry.map === block.mixed?.label.value);
      if (entry.kind === 'rect' || entry.kind === 'stroke' || labelSlot || entry.glyphCount || imageSlot >= 0) {
        entry.active = false;
        if (entry.alias?.visible) {
          entry.alias.visible = false;
          entry.texture.sync(null);
        }
        const base = entry.glyphCount ? atlasMaterial(block, entry.map) : block.mixed ?? baseRectangles;
        const material = imageMaterial(block, base);
        if (!activeRun || activeRun.mesh.material !== material ||
            (splitGlyphRuns && runGlyphs + entry.glyphCount > glyphLimit)) {
          activeRun = block.runs[runIndex];
          if (activeRun && activeRun.rectStyles !== base.rectStyles) {
            scene.remove(activeRun.mesh);
            disposeRun(activeRun);
            activeRun = undefined;
          }
          if (!activeRun) {
            activeRun = makeRun(plane, material, base.rectStyles);
            block.runs[runIndex] = activeRun;
            scene.add(activeRun.mesh);
          }
          runIndex++;
          activeRun.mesh.material = material;
          activeRun.begin(source.renderOrder);
          runGlyphs = 0;
        }
        if (splitGlyphRuns) runGlyphs += entry.glyphCount;
        entry.run = activeRun;
        writeEntry(entry, true);
      } else {
        entry.run = null;
        entry.active = isVisible(source);
        if (!entry.active) {
          if (entry.alias?.visible) {
            entry.alias.visible = false;
            // Release the draw material's reference when the source label drops its map.
            entry.texture.sync(null);
          }
          continue;
        }
        activeRun = null;
        if (!entry.alias) {
          entry.texture = textureLayer(source.material, rectangles.dimMultiplier);
          entry.alias = new THREE.Mesh(plane, entry.texture.material);
          entry.alias.renderOrder = source.renderOrder;
          scene.add(entry.alias);
        }
        entry.alias.visible = true;
        placeAlias(entry);
      }
    }
    if (runIndex < block.activeRuns) {
      const retireAt = performance.now() + idleRunMs;
      for (let i = runIndex; i < block.activeRuns; i++) {
        const run = block.runs[i];
        run.mesh.visible = false;
        run.retireAt = retireAt;
      }
      idleBlocks.add(block);
      retirementTimer ??= setTimeout(retireIdleRuns, idleRunMs);
    } else if (runIndex === block.runs.length && idleBlocks.delete(block) && !idleBlocks.size) {
      clearTimeout(retirementTimer);
      retirementTimer = undefined;
    }
    block.activeRuns = runIndex;
    block.rebuild = false;
  }

  function prepare(now, zoom) {
    rectangles.time.value = now;
    rectangles.zoom.value = zoom;
    if (zoom !== preparedZoom) {
      preparedZoom = zoom;
      for (const block of zoomDependentBlocks) {
        if (zoom >= block.minZoom) continue;
        block.checkImages = block.rebuild = true;
        pendingBlocks.add(block);
      }
    }
    if (imageAtlas) for (const map of imageAtlas.prepare()) {
      for (const block of imageBlocks.get(map) ?? []) {
        block.checkImages = block.rebuild = true;
        pendingBlocks.add(block);
      }
    }
    for (const block of pendingBlocks) {
      if (block.checkImages) updateImagePalette(block);
      if (block.checkMaps) updateLabelMaterial(block);
      const map = block.mixed?.label.value;
      const raster = map?.userData.rasterLabel ? map : null;
      if (raster || block.rasterPalette.length || block.hasRasterRepeats) markRasterRepeats(block, raster);
      if (block.rebuild) {
        rebuild(block);
      } else {
        for (const entry of block.changed) {
          if (entry.run) writeEntry(entry, false);
          else if (entry.active) placeAlias(entry);
        }
      }
      for (let i = 0; i < block.activeRuns; i++) block.runs[i].flush();
      block.changed.clear();
    }
    pendingBlocks.clear();
    for (const map of retiredImages) imageAtlas.release(map);
    retiredImages.clear();
    imageAtlas?.releaseRetired();
  }

  return {
    scene, prepare, track, untrack, orderBefore, updateOrder, invalidate, reserveGlyphs, setSelectionOutlineVisible, setHighlightTarget,
    setDimMultiplier(value) { rectangles.dimMultiplier.value = value; },
    dispose() {
      clearTimeout(retirementTimer);
      retirementTimer = undefined;
      idleBlocks.clear();
      for (const block of blocks) {
        releaseImageLayers(block);
        for (const run of block.runs) disposeRun(run);
        for (const entry of block.entries) entry.texture?.material.dispose();
      }
      for (const layer of mixedLayers.values()) layer.material.dispose();
      mixedLayers.clear();
      for (const layer of atlasLayers) if (layer) {
        layer.label.value = null;
        layer.material.dispose();
      }
      atlasLayers.length = 0;
      for (const layer of rectangleLayers) layer?.material.dispose();
      imageBlocks.clear();
      zoomDependentBlocks.clear();
      retiredImages.clear();
      scene.clear();
      blocks.length = 0;
      pendingBlocks.clear();
    },
  };
}
