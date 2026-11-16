import {createHash} from 'node:crypto';
import {copyFile, mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCore} from '../src/core.mjs';

const sampleIds = ['HXuYYJMgaZG2xy9', 'ib4yQzD9I1HYrVN', 'C29ZwIFD7KB7VO9'];
const sides = ['top', 'right', 'bottom', 'left'];

function fail(id, field, message) {
  throw new Error(`${id}.${field}: ${message}`);
}

function numeric(value, id, field, minimum = -Infinity) {
  if (!Number.isFinite(value) || value < minimum) fail(id, field, 'invalid number');
  return value;
}

function validateOrder(value, id, field) {
  if (Object.hasOwn(value, 'zIndex') || Object.hasOwn(value, 'order')) {
    fail(id, field, 'numeric order is unsupported');
  }
}

function size(value, id, field) {
  const amount = numeric(value?.value, id, field, 0);
  if (value.unit === 'px') return amount;
  if (value.unit === '%') return `${amount}%`;
  fail(id, field, 'expected px or %');
}

function insets(value, id, field) {
  return Object.fromEntries(sides.map(side => [side, numeric(value?.[side] ?? 0, id, `${field}.${side}`, 0)]));
}

function color(value, colors, id, field) {
  if (Number.isInteger(value) && value >= 0 && value <= 0xffffff) {
    return `#${value.toString(16).padStart(6, '0')}`;
  }
  if (typeof value === 'string' && Object.hasOwn(colors, value)) value = colors[value];
  if (value === 'white' || /^#[0-9a-f]{6}$/i.test(value) || /^hsl\([\d.,% -]+\)$/.test(value)) return value;
  fail(id, field, `unsupported color ${value}`);
}

export function representative(records) {
  return records.filter(record => sampleIds.includes(record.id));
}

export function duplicateScene(input) {
  const result = structuredClone(input);
  const duplicate = structuredClone(input);
  const {objects, grids, relations} = duplicate.structure;
  const extents = objects.map(object => [object.placement.x, object.placement.x + object.bounds.width]);
  for (const grid of grids) {
    const columns = Math.max(0, ...grid.cells.map(row => row.length));
    const width = columns * grid.cellBounds.width + Math.max(columns - 1, 0) * grid.gap.x;
    extents.push([grid.placement.x, grid.placement.x + width]);
  }
  if (!extents.length) throw new Error('Cannot duplicate an empty benchmark scene');
  const shift = Math.ceil(Math.max(...extents.map(([, right]) => right)) - Math.min(...extents.map(([left]) => left))) + 400;
  const prefix = id => `copy2/${id}`;
  for (const object of [...objects, ...grids]) {
    object.id = prefix(object.id);
    object.placement.x += shift;
  }
  for (const grid of grids) grid.cells = grid.cells.map(row => row.map(id => id === null ? null : prefix(id)));
  for (const relation of relations) {
    relation.id = prefix(relation.id);
    for (const link of relation.links) {
      link.source = prefix(link.source);
      link.target = prefix(link.target);
    }
  }
  function rewrite(entry) {
    if (entry.objectId) entry.objectId = prefix(entry.objectId);
    else if (entry.relationId) entry.relationId = prefix(entry.relationId);
    else if (entry.gridId) {
      entry.gridId = prefix(entry.gridId);
      entry.children.forEach(rewrite);
    } else {
      entry.id = prefix(entry.id);
      entry.points = entry.points.map(([x, y]) => [x + shift, y]);
    }
  }
  duplicate.appearance.scene.forEach(rewrite);
  for (const key of ['objects', 'grids', 'relations']) result.structure[key].push(...duplicate.structure[key]);
  result.appearance.scene.push(...duplicate.appearance.scene);
  result.initial.push(...duplicate.initial.map(change => ({...change, objectId: prefix(change.objectId)})));
  return result;
}

export function convertKuchinashi(records, resources, {only = null} = {}) {
  if (!Array.isArray(records)) throw new Error('Expected a legacy record array');
  const subset = only && new Set(only);
  const source = subset ? records.filter(record => subset.has(record.id)) : records;
  const structure = {objects: [], grids: [], relations: []};
  const appearance = {definitions: Object.create(null), assets: Object.create(null), scene: []};
  const urls = new Map();
  const initial = [];
  const objectIds = new Set();
  const sceneEntries = new Map();
  const linksReport = [];
  let cellCount = 0;
  let elementCount = 0;
  const included = new Set();

  function readImage(source, id, field) {
    if (typeof source !== 'string' || !Object.hasOwn(resources.images, source)) {
      fail(id, field, 'missing local image mapping');
    }
    if (!urls.has(source)) {
      const asset = `image-${urls.size + 1}.svg`;
      urls.set(source, asset);
      appearance.assets[asset] = {source: `/artifacts/kuchinashi/assets/${asset}`};
    }
    return urls.get(source);
  }

  for (const record of source) {
    const {id, type, attrs} = record;
    if (typeof id !== 'string' || !id || included.has(id)) fail(id, 'id', 'invalid or repeated source ID');
    included.add(id);
    validateOrder(record, id, 'record');
    validateOrder(attrs, id, 'attrs');
    if (type === 'relations') continue;
    if (type !== 'grid' && type !== 'item') fail(id, 'type', 'unsupported record type');
    const position = {
      x: numeric(attrs.x, id, 'attrs.x'),
      y: numeric(attrs.y, id, 'attrs.y'),
      angle: numeric(attrs.angle, id, 'attrs.angle'),
    };
    const item = type === 'grid' ? record.item : record;
    if (item.contentOrientation !== 'upright' && item.contentOrientation !== undefined) {
      fail(id, 'contentOrientation', 'unsupported content orientation');
    }
    if (item.contentOrientation === 'upright' && position.angle !== 0) {
      fail(id, 'contentOrientation', 'rotated upright items require a display policy');
    }
    const bounds = {
      width: numeric(item.size.width, id, 'size.width', Number.MIN_VALUE),
      height: numeric(item.size.height, id, 'size.height', Number.MIN_VALUE),
    };
    const padding = insets(item.padding, id, 'padding');
    let hasBar = false;
    let barVisible = false;
    const elements = item.components.map((component, index) => {
      const prefix = `components.${index}`;
      validateOrder(component, id, prefix);
      const frame = {
        width: size(component.size.width, id, `${prefix}.size.width`),
        height: size(component.size.height, id, `${prefix}.size.height`),
        inset: component.type === 'background' ? 0 : padding,
        margin: insets(component.margin, id, `${prefix}.margin`),
        anchor: component.placement ?? 'center',
      };
      if (!['center', 'bottom'].includes(frame.anchor)) fail(id, `${prefix}.placement`, 'unsupported anchor');
      const tint = color(component.tint ?? 0xffffff, resources.colors, id, `${prefix}.tint`);
      const base = {id: component.id, frame, tint, visible: component.show !== false};
      if (component.type === 'icon') {
        return {...base, kind: 'image', asset: readImage(component.source.src, id, `${prefix}.source.src`)};
      }
      if (component.source.type !== 'rect' || !['background', 'bar'].includes(component.type)) {
        fail(id, prefix, 'unsupported component');
      }
      const fill = color(component.source.fill, resources.colors, id, `${prefix}.source.fill`);
      const radius = numeric(component.source.radius ?? 0, id, `${prefix}.source.radius`, 0);
      const width = numeric(component.source.borderWidth ?? 0, id, `${prefix}.source.borderWidth`, 0);
      const border = width > 0
        ? {width, color: color(component.source.borderColor, resources.colors, id, `${prefix}.source.borderColor`)}
        : undefined;
      if (component.type === 'bar') {
        if (hasBar) fail(id, prefix, 'multiple legacy bars are unsupported');
        hasBar = true;
        barVisible = component.show !== false;
        return {...base, kind: 'rect', fill, radius, border, frame: {...frame, heightFraction: {input: 'level'}},
          visible: {input: 'barVisible'}};
      }
      return {...base, kind: 'rect', fill, radius, border};
    });
    appearance.definitions[id] = {elements};

    function bind(objectId) {
      if (objectIds.has(objectId)) fail(id, 'cells', `duplicate object ${objectId}`);
      objectIds.add(objectId);
      elementCount += elements.length;
      if (hasBar) initial.push({objectId, inputs: {level: 1, barVisible}});
      return {objectId, definition: id, visible: record.show !== false};
    }

    if (type === 'grid') {
      const children = [];
      const cells = record.cells.map((row, rowIndex) => row.map((cell, columnIndex) => {
        if (cell === null) return null;
        if (cell !== 1) fail(id, `cells.${rowIndex}.${columnIndex}`, 'unsupported inactive cell');
        const cellId = `${id}.${rowIndex}.${columnIndex}`;
        children.push(bind(cellId));
        cellCount++;
        return cellId;
      }));
      const gap = {x: numeric(record.gap.x, id, 'gap.x'), y: numeric(record.gap.y, id, 'gap.y')};
      structure.grids.push({id, placement: position, cellBounds: bounds, gap, cells});
      sceneEntries.set(id, {gridId: id, children});
    } else {
      structure.objects.push({id, placement: position, bounds});
      sceneEntries.set(id, bind(id));
    }
  }

  for (const {id, type, links, style, show} of source) {
    if (type === 'relations') {
      validateOrder(style, id, 'style');
      if (style.cap !== 'round' || style.join !== 'round') fail(id, 'style', 'expected round legacy links');
      const included = [];
      for (const [index, link] of links.entries()) {
        if (!objectIds.has(link.source) || !objectIds.has(link.target)) {
          if (subset) continue;
          fail(id, `links.${index}`, 'unknown endpoint');
        }
        included.push({source: link.source, target: link.target});
      }
      structure.relations.push({id, links: included});
      linksReport.push({id, total: links.length, included: included.length, excluded: links.length - included.length,
        ...(subset ? {links: included} : {})});
      appearance.scene.push({
        relationId: id, visible: show !== false,
        color: color(style.color, resources.colors, id, 'style.color'),
        width: numeric(style.width, id, 'style.width', Number.MIN_VALUE), cap: 'round',
      });
    } else {
      appearance.scene.push(sceneEntries.get(id));
    }
  }

  createCore(structure, appearance).dispose();
  return {
    scene: {structure, appearance, initial},
    resources: urls,
    inventory: {grids: structure.grids.length, items: structure.objects.length, relations: structure.relations.length,
      cells: cellCount, links: linksReport.reduce((sum, entry) => sum + entry.included, 0), elements: elementCount,
      sceneOrder: source.map(record => record.id), linksReport},
  };
}

async function main([sourceFlag, sourcePath, resourceFlag, resourcePath, outFlag, output, ...extra]) {
  if (sourceFlag !== '--source' || resourceFlag !== '--resources' || outFlag !== '--out' || !output || extra.length) {
    throw new Error('Usage: node tools/kuchinashi.mjs --source FILE --resources FILE --out DIRECTORY');
  }
  const input = await readFile(sourcePath);
  const records = JSON.parse(input);
  const resources = JSON.parse(await readFile(resourcePath, 'utf8'));
  const full = convertKuchinashi(records, resources);
  if (representative(records).length !== sampleIds.length) throw new Error('Representative records are missing');
  const sample = convertKuchinashi(records, resources, {only: sampleIds});
  const outputAssets = path.join(output, 'assets');
  const assetPrefix = `/${path.relative(process.cwd(), outputAssets).split(path.sep).join('/')}/`;
  const assets = [];
  for (const [url, asset] of full.resources) {
    const file = path.resolve(path.dirname(resourcePath), resources.images[url]);
    const bytes = await readFile(file);
    if (!/<svg[\s>]/i.test(bytes.toString('utf8'))) throw new Error(`Invalid SVG for ${asset}`);
    assets.push({url, file, asset, sha256: createHash('sha256').update(bytes).digest('hex')});
    full.scene.appearance.assets[asset].source = assetPrefix + asset;
    const sampleAsset = sample.resources.get(url);
    if (sampleAsset) sample.scene.appearance.assets[sampleAsset].source = assetPrefix + asset;
  }
  await mkdir(outputAssets, {recursive: true});
  for (const {file, asset} of assets) await copyFile(file, path.join(outputAssets, asset));
  const manifest = {
    source: path.resolve(sourcePath), sha256: createHash('sha256').update(input).digest('hex'),
    palette: resources.colors, assets, full: full.inventory, sample: sample.inventory,
  };
  for (const [name, data] of [['sample', sample.scene], ['full', full.scene], ['manifest', manifest]]) {
    await writeFile(path.join(output, `${name}.json`), JSON.stringify(data));
  }
  console.log(JSON.stringify({
    source: manifest.sha256, grids: full.inventory.grids, items: full.inventory.items, relations: full.inventory.relations,
    cells: full.inventory.cells, links: full.inventory.links, elements: full.inventory.elements, assets: assets.length,
    sampleCells: sample.inventory.cells, sampleLinks: sample.inventory.links,
  }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
