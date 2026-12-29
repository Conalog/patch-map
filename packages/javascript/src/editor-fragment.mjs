import {sameStoredAppearance} from './layout-bindings.mjs';

// Visit only reference-bearing fields of the storage schema. Attributes, metadata,
// asset URLs, palette keys and local element IDs are deliberately opaque.
export function appearanceReferences(appearance, visit) {
  const reference = (owner, field, collection) => {
    if (typeof owner?.[field] !== 'string') return;
    const next = visit(collection, owner[field]);
    if (next !== undefined && next !== owner[field]) owner[field] = next;
  };
  const color = value => reference(value, 'token', 'palette');
  const element = value => {
    color(value.fill);
    color(value.tint);
    color(value.border?.color);
    if (value.kind === 'image' || value.kind === undefined) reference(value, 'asset', 'assets');
  };
  const presentation = value => {
    if (!value) return;
    reference(value, 'definition', 'definitions');
    color(value.color);
    color(value.fill);
    color(value.border?.color);
    for (const item of value.elements ?? []) element(item);
    if (value.overrides) presentation(value.overrides);
  };
  for (const entry of appearance.layoutView?.scene ?? []) {
    presentation(entry);
    for (const child of entry.children ?? []) presentation(child);
    for (const cell of entry.cellOverrides ?? []) presentation(cell);
  }
  presentation(appearance.treeView?.defaultNode);
  for (const node of appearance.treeView?.nodes ?? []) presentation(node);
  for (const definition of Object.values(appearance.definitions ?? {})) presentation(definition);
}

function gridOwners(rows) {
  const occupancy = new Map();
  return id => {
    const match = /^(.*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/s.exec(id);
    if (!match) return;
    const grid = rows.get(match[1]);
    if (grid?.kind !== 'grid') return;
    const row = Number(match[2]), column = Number(match[3]);
    if (row >= grid.rows || column >= grid.columns) return;
    if (!occupancy.has(grid)) occupancy.set(grid, new Set(
      (grid.emptyCells ?? grid.filledCells ?? []).map(([r, c]) => r * grid.columns + c)));
    const listed = occupancy.get(grid).has(row * grid.columns + column);
    return (grid.filledCells ? listed : !listed) ? match[1] : undefined;
  };
}

/** Capture authored records and storage dependencies, without exporting an editor. */
function capture({structure, appearance: source = {}}, ids, getRow, subset) {
  const rows = getRow ? {get: getRow} : new Map(structure.map(row => [row.id, row]));
  const gridOwner = gridOwners(rows);
  const needed = new Set();
  const visit = id => {
    if (needed.has(id)) return;
    const row = rows.get(id);
    if (!row) {
      const owner = gridOwner(id);
      if (owner) visit(owner);
      return;
    }
    needed.add(id);
    if (row.kind === 'connection') for (const link of row.links) {
      visit(link.source);
      visit(link.target);
    }
    if (row.kind === 'hierarchy') { visit(row.source); visit(row.target); }
  };
  for (const id of ids) visit(id);
  const included = id => needed.has(id) || needed.has(gridOwner(id));
  const scene = source.layoutView?.scene ?? [];
  const appearance = {layoutView: {scene: subset ? subset('layer', needed, included) : scene.filter(entry => included(entry.ref))}};
  if (source.treeView) {
    const {roots, nodes, ...options} = source.treeView;
    appearance.treeView = {...options,
      ...(roots && {roots: roots.filter(included)}),
      nodes: subset ? subset('treeNode', needed, included) : (nodes ?? []).filter(node => included(node.ref)),
    };
  }
  // A queue keeps dependency lookup bounded to the reachable dictionaries.
  const queue = [];

  const capture = (collection, key) => {
    const name = collection === 'palette' ? key.split('.')[0] : key;
    if (Object.hasOwn(appearance[collection] ?? {}, name)) return key;
    const dictionary = source[collection];
    const value = dictionary && Object.hasOwn(dictionary, name) ? dictionary[name] : undefined;
    if (value !== undefined) {
      appearance[collection] ??= Object.create(null);
      appearance[collection][name] = structuredClone(value);
      if (collection === 'definitions') queue.push(appearance[collection][name]);
    }
    return key;
  };
  // The reference walk writes to its inputs, so isolate the selected records first.
  const fragment = structuredClone({structure: subset ? subset('row', needed, included) : structure.filter(row => needed.has(row.id)), appearance});
  appearanceReferences(fragment.appearance, capture);
  for (let index = 0; index < queue.length; index++) {
    appearanceReferences({definitions: {entry: queue[index]}}, capture);
  }
  for (const collection of collections) {
    if (appearance[collection]) fragment.appearance[collection] = appearance[collection];
  }
  return fragment;
}

const collections = ['assets', 'palette', 'definitions'];

function lookup(mapping, key) {
  return (mapping instanceof Map ? mapping.get(key) :
    mapping && Object.hasOwn(mapping, key) ? mapping[key] : undefined) ?? key;
}

function renameDictionary(name, entries, target, mapping, createId) {
  const valid = key => typeof key === 'string' && key.length > 0 &&
    (name !== 'palette' || (key.trim() && !key.includes('.')));
  const names = new Map();
  const reserved = new Set();
  for (const key of Object.keys(entries)) {
    const next = lookup(mapping, key);
    if (!valid(next) || reserved.has(next)) throw new Error('FRAGMENT_KEY_COLLISION');
    reserved.add(next);
    names.set(key, next);
  }
  for (const [key, next] of names) {
    if (!Object.hasOwn(target, next) || sameStoredAppearance(target[next], entries[key])) continue;
    if (!createId) throw new Error('FRAGMENT_KEY_COLLISION');
    let fresh;
    for (let attempt = 0; attempt < 1000; attempt++) {
      const candidate = createId();
      if (!valid(candidate) || reserved.has(candidate) ||
        Object.hasOwn(target, candidate) || Object.hasOwn(entries, candidate)) continue;
      fresh = candidate;
      break;
    }
    if (!fresh) throw new Error('FRAGMENT_ID_EXHAUSTED');
    names.set(key, fresh);
    reserved.add(fresh);
  }
  return names;
}

function remap(fragment, mappings, target) {
  const copy = structuredClone(fragment);
  const grids = new Map(copy.structure.filter(row => row.kind === 'grid').map(row => [row.id, row]));
  const gridOwner = gridOwners(grids);
  const id = key => {
    const mapped = lookup(mappings.structureIds, key);
    if (mapped !== key) return mapped;
    const owner = gridOwner(key);
    return owner ? lookup(mappings.structureIds, owner) + key.slice(owner.length) : key;
  };
  const assigned = new Set();
  for (const row of copy.structure) {
    row.id = id(row.id);
    if (typeof row.id !== 'string' || !row.id || assigned.has(row.id)) throw new Error('FRAGMENT_ID_COLLISION');
    assigned.add(row.id);
    if (row.kind === 'connection') for (const link of row.links) {
      link.source = id(link.source); link.target = id(link.target);
    }
    if (row.kind === 'hierarchy') { row.source = id(row.source); row.target = id(row.target); }
  }
  if (grids.size) {
    const occupied = gridOwners(new Map(Array.from(grids.values(), grid => [grid.id, grid])));
    for (const row of copy.structure) if (occupied(row.id)) throw new Error('FRAGMENT_ID_COLLISION');
  }
  for (const entry of copy.appearance.layoutView?.scene ?? []) {
    entry.ref = id(entry.ref);
    for (const child of entry.children ?? []) child.ref = id(child.ref);
  }
  const tree = copy.appearance.treeView;
  if (tree?.roots) tree.roots = tree.roots.map(id);
  for (const node of tree?.nodes ?? []) node.ref = id(node.ref);
  // Resolve resources before comparing definitions, then rewrite the scene once.
  const names = {};
  const rewrite = (collection, key) => {
    const dot = collection === 'palette' ? key.indexOf('.') : -1;
    const root = dot < 0 ? key : key.slice(0, dot);
    const name = names[collection]?.get(root) ?? lookup(mappings[collection], root);
    return name + (dot < 0 ? '' : key.slice(dot));
  };
  for (const name of collections) {
    const entries = copy.appearance[name];
    if (!entries) continue;
    if (name === 'definitions') appearanceReferences({definitions: entries}, rewrite);
    const keys = renameDictionary(name, entries, target?.[name] ?? {}, mappings[name], mappings.createId);
    names[name] = keys;
    copy.appearance[name] = Object.fromEntries(Array.from(keys, ([key, next]) => [next, entries[key]]));
  }
  const {layoutView, treeView} = copy.appearance;
  appearanceReferences({layoutView, treeView}, rewrite);
  return copy;
}

export function createFragments(read, getRow, subset) {
  return Object.freeze({
    capture(ids) { return capture(read(), ids, getRow, subset); },
    remap(fragment, mappings = {}) { return remap(fragment, mappings, read().appearance); },
  });
}
