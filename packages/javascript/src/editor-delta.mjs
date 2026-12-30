import {prepareStoredChanges} from './structure.mjs';
import {sameStoredAppearance} from './stored-appearance.mjs';

// Diff the exceptions of a stable template. Compile against the original
// coordinates, with just the affected members present in the temporary grid.
function changedCells(row, previous, layer, cell) {
  if (!previous || !layer || previous.children || layer.children) return;
  const {cellOverrides: old = [], ...base} = previous;
  const {cellOverrides: current = [], ...next} = layer;
  if (!Array.isArray(current) || !sameStoredAppearance(base, next)) return;
  const byCell = new Map(old.map(item => [item.cell.join('.'), item]));
  const seen = new Set(), changed = [];
  const filledCells = [];
  for (const item of current) {
    if (!Array.isArray(item?.cell) || item.cell.length !== 2 || !item.cell.every(Number.isSafeInteger)) return;
    const key = item.cell.join('.');
    if (seen.has(key)) return;
    seen.add(key);
    if (!sameStoredAppearance(byCell.get(key), item)) {
      if (!cell(row.id + '.' + key)) return;
      changed.push(item);
      filledCells.push(item.cell);
    }
    byCell.delete(key);
  }
  for (const item of byCell.values()) filledCells.push(item.cell);
  const {emptyCells, ...grid} = row;
  return {row: {...grid, filledCells}, layer: {...next, cellOverrides: changed}};
}

// Validate the final graph before publishing any row or presentation changes.
// Lookups use the draft so preview-only cells can never become saved endpoints.
export function prepareEditorDelta(compile, graph, {
  appearance, records, rows, get, cell, previousLayer, position, reordered, index, palette, resourceOwners,
}) {
  const resources = records.some(({at}) => ['definition', 'asset', 'palette'].includes(at));
  if (resources && appearance.treeView) return;
  const owners = resources ? resourceOwners(records) : new Set();
  const beforeIds = new Set();
  const sparse = new Set();
  const graphRows = new Map(rows);
  for (const {at, key} of records) {
    if (at === 'metadata' || at === 'definition' || at === 'palette' || at === 'asset' ||
        (at === 'containers' && ['metadata','definition','palette','asset'].includes(key))) continue;
    if (at !== 'row' && at !== 'layer') return;
    if (appearance.treeView && at === 'row' &&
        (graph.hierarchies.has(key) || rows.get(key)?.kind === 'hierarchy')) return;
    owners.add(key);
  }
  const source = [], layers = [];
  for (const key of owners) {
    const row = get('row', key);
    const layer = get('layer', key);
    if (!resources && !reordered && row?.kind === 'grid' && !rows.has(key)) {
      const subset = changedCells(row, previousLayer(key), layer, cell);
      if (subset) {
        source.push(subset.row);
        layers.push(subset.layer);
        sparse.add(key);
        continue;
      }
    }
    if (layer) layers.push(layer);
    // A newly authored direct cell layer has no previous graph binding, but
    // still needs its owning grid when validating its appearance.
    if (cell(key)) return;
    if (graph.objects.get(key)?.group !== undefined) return;
    if (row && row.kind !== 'connection' && row.kind !== 'hierarchy') source.push(row);
    beforeIds.add(key);
    for (const id of graph.grids.get(key)?.members ?? []) {
      if (get('layer', id)) return;
      beforeIds.add(id);
    }
  }
  const context = {
    objects: {has: id => get('row', id)?.kind === 'object' || Boolean(cell(id))},
    exists: id => ['object', 'grid', 'connection'].includes(get('row', id)?.kind) || Boolean(cell(id)),
  };
  const relations = new Map();
  for (const {ref} of layers) {
    const row = get('row', ref);
    if (row?.kind === 'connection') relations.set(ref, row);
  }
  const delta = compile(appearance, source, layers, new Map(), {relations});
  delta.sparse = sparse;
  delta.shared = resources;
  delta.changedAssets = records.filter(record => record.at === 'asset').map(record => record.key);
  delta.paletteChanged = records.some(record => record.at === 'palette');
  if (palette !== undefined) {
    const rendered = compile(appearance, source, layers, undefined, {relations}, palette);
    delta.colors = rendered.colors;
    delta.bindings = rendered.bindings;
    delta.lines = rendered.lines;
    delta.sequence = rendered.sequence;
  }
  for (const key of owners) {
    const old = previousLayer(key), layer = get('layer', key);
    if ((old?.children || layer?.children) &&
        !sameStoredAppearance(old?.children?.map(item => item.ref), layer?.children?.map(item => item.ref))) {
      reordered = true;
    }
  }
  for (const [id, object] of delta.admitted.objects) {
    if (object.group !== undefined && (get('row', id) || get('layer', id))) return;
  }
  for (const id of beforeIds) {
    if (context.exists(id)) continue;
    if (appearance.treeView && (graph.objects.has(id) || graph.grids.has(id) || graph.relations.has(id))) return;
    if (!graphRows.has(id)) graphRows.set(id, undefined);
  }
  if (graphRows.size) delta.commitGraph = prepareStoredChanges(graph, graphRows, position, context);
  delta.owners = owners;
  delta.reordered = reordered;
  return {delta, publish() {
    for (const id of beforeIds) index.delete(id);
    for (const [id, value] of delta.index) index.set(id, value);
  }};
}

// Only a change in painter order or membership needs a new packed order.
// Bindings and geometry for every other owner retain their identities.
export function applyEditorDelta(delta, graph, sequence, bindings, lines, reset) {
  const {owners, admitted, scene} = delta;
  delta.commitGraph?.();
  const ids = new Set(owners);
  let orderChanged = delta.reordered;
  for (const id of owners) {
    if (!delta.sparse?.has(id)) {
      for (const member of graph.grids.get(id)?.members ?? []) ids.add(member);
    }
    for (const member of admitted.grids.get(id)?.members ?? []) ids.add(member);
  }
  for (const id of ids) {
    if (delta.sparse?.has(id)) continue;
    const had = bindings.has(id) || lines.has(id);
    const has = delta.bindings.has(id) || delta.lines.has(id);
    orderChanged ||= had !== has || bindings.has(id) !== delta.bindings.has(id) ||
      lines.get(id)?.entry.type !== delta.lines.get(id)?.entry.type;
    for (const name of ['objects', 'grids', 'polylines']) {
      const next = admitted[name].get(id);
      if (next) graph[name].set(id, next);
      else graph[name].delete(id);
    }
    if (!delta.bindings.has(id)) bindings.delete(id);
    if (!delta.lines.has(id)) lines.delete(id);
    reset(id);
  }
  for (const [id, binding] of delta.bindings) bindings.set(id, binding);
  for (const [id, line] of delta.lines) {
    if (!orderChanged) {
      line.entry = lines.get(id).entry;
      line.entry.style = line.style;
    }
    lines.set(id, line);
  }
  if (orderChanged) {
    const retained = new Map();
    for (const entry of sequence) if (!ids.has(entry.id)) retained.set(entry.id, entry);
    for (const entry of delta.sequence) retained.set(entry.id, entry);
    sequence.length = 0;
    const append = id => {
      const entry = retained.get(id);
      if (entry) { sequence.push(entry); retained.delete(id); }
    };
    for (const layer of scene) {
      const grid = graph.grids.get(layer.ref);
      if (!grid) append(layer.ref);
      else if (layer.children) for (const child of layer.children) append(child.ref);
      else for (const cell of grid.members) append(cell);
    }
    // Preview-only cells may have no stored layer.
    for (const entry of retained.values()) sequence.push(entry);
  }
  return {ids, orderChanged};
}
