// Visit only reference-bearing fields of the storage schema. Attributes, metadata,
// asset URLs, palette keys and local element IDs are deliberately opaque.
function appearanceReferences(appearance, visit) {
  const reference = (owner, field, collection) => {
    if (typeof owner?.[field] === 'string') owner[field] = visit(collection, owner[field]);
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
export function captureEditorFragment(records, ids, authoredRows) {
  const rows = new Map(authoredRows ? [...authoredRows].map(row => [row.id, row]) :
    Array.from(records.keys('row')).map(id => [id, records.get('row', id)]));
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
  const appearance = {layoutView: {scene: Array.from(records.keys('layer')).filter(included).map(id => records.get('layer', id))}};
  const options = records.treeOptions();
  if (options) {
    appearance.treeView = {...options,
      ...(options.roots && {roots: options.roots.filter(included)}),
      nodes: Array.from(records.keys('treeNode')).filter(included).map(id => records.get('treeNode', id)),
    };
  }
  // A queue keeps dependency lookup bounded to the reachable dictionaries.
  const queue = [];
  const names = {definitions: 'definition', assets: 'asset', palette: 'palette'};
  const capture = (collection, key) => {
    const name = collection === 'palette' ? key.split('.')[0] : key;
    if (Object.hasOwn(appearance[collection] ?? {}, name)) return key;
    const value = records.get(names[collection], name);
    if (value !== undefined) {
      appearance[collection] ??= Object.create(null);
      appearance[collection][name] = structuredClone(value);
      if (collection === 'definitions') queue.push(appearance[collection][name]);
    }
    return key;
  };
  // Clone before walking: even read-only adapters may return owned references.
  const fragment = structuredClone({structure: [...rows.values()].filter(row => needed.has(row.id)), appearance});
  appearanceReferences(fragment.appearance, capture);
  for (let index = 0; index < queue.length; index++) {
    appearanceReferences({definitions: {entry: queue[index]}}, capture);
  }
  for (const collection of Object.keys(names)) {
    if (appearance[collection]) fragment.appearance[collection] = appearance[collection];
  }
  return fragment;
}

/** Remap explicit storage references; this function never rewrites service data. */
export function remapEditorFragment(fragment, mappings = {}) {
  const copy = structuredClone(fragment);
  const lookup = (name, key) => {
    const mapping = mappings[name];
    return (mapping instanceof Map ? mapping.get(key) :
      mapping && Object.hasOwn(mapping, key) ? mapping[key] : undefined) ?? key;
  };
  const grids = new Map(copy.structure.filter(row => row.kind === 'grid').map(row => [row.id, row]));
  const gridOwner = gridOwners(grids);
  const id = key => {
    const mapped = lookup('structureIds', key);
    if (mapped !== key) return mapped;
    const owner = gridOwner(key);
    return owner ? lookup('structureIds', owner) + key.slice(owner.length) : key;
  };
  for (const row of copy.structure) {
    row.id = id(row.id);
    if (row.kind === 'connection') for (const link of row.links) {
      link.source = id(link.source); link.target = id(link.target);
    }
    if (row.kind === 'hierarchy') { row.source = id(row.source); row.target = id(row.target); }
  }
  for (const entry of copy.appearance.layoutView?.scene ?? []) {
    entry.ref = id(entry.ref);
    for (const child of entry.children ?? []) child.ref = id(child.ref);
  }
  const tree = copy.appearance.treeView;
  if (tree?.roots) tree.roots = tree.roots.map(id);
  for (const node of tree?.nodes ?? []) node.ref = id(node.ref);
  appearanceReferences(copy.appearance, (collection, key) => {
    if (collection !== 'palette') return lookup(collection, key);
    const dot = key.indexOf('.');
    const root = dot < 0 ? key : key.slice(0, dot);
    return lookup(collection, root) + (dot < 0 ? '' : key.slice(dot));
  });
  for (const collection of ['definitions', 'assets', 'palette']) {
    if (copy.appearance[collection]) copy.appearance[collection] = Object.fromEntries(
      Object.entries(copy.appearance[collection]).map(([key, value]) => [lookup(collection, key), value]));
  }
  return copy;
}
