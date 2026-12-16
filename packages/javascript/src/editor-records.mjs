import {compileEditorBindings} from './core.mjs';
import {sameStoredAppearance} from './stored-appearance.mjs';
import {validateStoredDocument} from './snapshot.mjs';
import {admitStoredStructure, gridCellPlacement} from './structure.mjs';

const fields = {row: 'id', layer: 'ref', treeNode: 'ref'};
const dictionaries = {metadata: 'metadata', asset: 'assets', definition: 'definitions', palette: 'palette'};

// Only reuse already admitted layers when every other field is unchanged.
// Reference equality covers nested fields retained by patches and history.
function onlyInteractivity({forward, backward}) {
  const next = forward.value;
  const previous = backward.value;
  if (Object.hasOwn(next, 'interactive') && typeof next.interactive !== 'boolean') return false;
  for (const key of Object.keys(next)) {
    if (key !== 'interactive' && next[key] !== previous[key]) return false;
  }
  for (const key of Object.keys(previous)) {
    if (key !== 'interactive' && !Object.hasOwn(next, key)) return false;
  }
  return true;
}

function optionsOf(tree) {
  if (!tree) return;
  const {nodes, ...options} = tree;
  return options;
}

// A stable key and successor are sufficient to restore a removed or moved record.
// Integer positions are needed only when writing back to the packed storage arrays.
function collection(values, field) {
  const entries = new Map();
  let head, tail;
  if (field) {
    for (const [index, value] of (values ?? []).entries()) {
      const key = value[field];
      if (tail !== undefined) entries.get(tail).next = key;
      else head = key;
      entries.set(key, {value, index, prev: tail});
      tail = key;
    }
  } else {
    for (const [key, value] of Object.entries(values ?? {})) entries.set(key, {value});
  }

  function write(key, value, before) {
    const old = entries.get(key);
    if (field && old) {
      if (value !== undefined && old.next === before) {
        old.value = value;
        return;
      }
      if (old.prev === undefined) head = old.next;
      else entries.get(old.prev).next = old.next;
      if (old.next === undefined) tail = old.prev;
      else entries.get(old.next).prev = old.prev;
    }
    if (value === undefined) entries.delete(key);
    else if (!field) entries.set(key, {value});
    else {
      const prev = before === undefined ? tail : entries.get(before).prev;
      if (prev === undefined) head = key;
      else entries.get(prev).next = key;
      if (before === undefined) tail = key;
      else entries.get(before).prev = key;
      entries.set(key, {value, prev, next: before, index: old?.index});
    }
  }

  function* keys() {
    if (!field) yield* entries.keys();
    else for (let id = head; id !== undefined; id = entries.get(id).next) yield id;
  }

  return {entries, keys, write, present: values !== undefined};
}

function cellOf(get, id, occupancy) {
  const match = /^(.*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/s.exec(id);
  if (!match) return;
  const [, gridId, r, c] = match;
  const grid = get('row', gridId);
  const row = Number(r), column = Number(c);
  if (grid?.kind !== 'grid' || row >= grid.rows || column >= grid.columns) return;
  const coords = grid.emptyCells ?? grid.filledCells;
  if (coords && !occupancy.has(coords)) occupancy.set(coords, new Set(coords.map(pair => pair.join('.'))));
  const listed = coords && occupancy.get(coords).has(r + '.' + c);
  if (grid.filledCells ? !listed : listed) return;
  return {gridId, row, column};
}

export function createEditorRecords(document, assertOpen) {
  const {appearance, structure, metadata} = document;
  const tables = new Map([
    ['row', collection(structure, 'id')],
    ['layer', collection(appearance.layoutView.scene, 'ref')],
    ['treeNode', collection(appearance.treeView?.nodes, 'ref')],
    ...Object.entries(dictionaries).map(([at, name]) =>
      [at, collection(at === 'metadata' ? metadata : appearance[name])]),
  ]);
  let tree = optionsOf(appearance.treeView);
  function table(at) {
    const result = tables.get(at);
    if (!result) throw new Error('EDITOR_UNKNOWN_COLLECTION');
    return result;
  }
  const get = (at, key) => table(at).entries.get(key)?.value;
  const occupancy = new WeakMap();
  const cell = id => cellOf(get, id, occupancy);
  const read = fn => (...args) => {
    assertOpen();
    return structuredClone(fn(...args));
  };
  const records = Object.freeze({
    get: read(get),
    keys: read(at => [...table(at).keys()]),
    treeOptions: read(() => tree),
    hasContainer: read(at => table(at).present),
  });

  function resolved(id) {
    const row = get('row', id);
    if (row?.kind === 'grid') {
      const {emptyCells, filledCells, ...base} = row;
      return structuredClone({...base, placement: {angle: 0, ...row.placement}, gap: {x: 0, y: 0, ...row.gap}});
    }
    if (row?.kind === 'object' && row.placement) {
      return structuredClone({...row, placement: {angle: 0, ...row.placement}});
    }
    if (row) return structuredClone(row);
    const slot = cell(id);
    if (!slot) return;
    const grid = get('row', slot.gridId);
    const placement = gridCellPlacement({angle: 0, ...grid.placement}, grid.cellBounds,
      {x: 0, y: 0, ...grid.gap}, slot.row, slot.column);
    return {id, kind: 'cell', ...slot, placement, bounds: {...grid.cellBounds}};
  }

  function begin() {
    const journal = [];
    function apply({at, key, value, before}) {
      if (at === 'treeOptions') tree = value;
      else if (at === 'containers') table(key).present = value;
      else table(at).write(key, value, before);
    }
    function change(at, key, value, before) {
      const entry = at === 'treeOptions' || at === 'containers' ? undefined : table(at).entries.get(key);
      const previous = at === 'treeOptions' ? tree : at === 'containers' ? table(key).present : entry?.value;
      if (sameStoredAppearance(previous, value) && entry?.next === before) return;
      const forward = {at, key, value, before};
      journal.push({forward, backward: {at, key, value: previous, before: entry?.next, index: entry?.index}});
      apply(forward);
    }
    function set(at, key, value, before, move = false) {
      const owner = table(at);
      const field = Object.hasOwn(fields, at) && fields[at];
      if (typeof key !== 'string' || (field && (!key || (value !== undefined && value?.[field] !== key)))) {
        throw new Error('EDITOR_RECORD_KEY_MISMATCH');
      }
      if (before !== undefined && (!field || before === key || !owner.entries.has(before))) {
        throw new Error('EDITOR_INVALID_ANCHOR');
      }
      if (!owner.present && value !== undefined) change('containers', at, true);
      const anchor = value === undefined || move || before !== undefined ? before : owner.entries.get(key)?.next;
      change(at, key, value, anchor);
    }
    function edit(op) {
      const {type, at, key, before} = op;
      if (type === 'set-tree') {
        if (op.options === null) {
          for (const id of [...table('treeNode').keys()]) set('treeNode', id, undefined);
          change('containers', 'treeNode', false);
        } else if (!op.options || Object.hasOwn(op.options, 'nodes')) throw new Error('EDITOR_INVALID_TREE');
        change('treeOptions', undefined, op.options ?? undefined);
        return;
      }
      const owner = table(at);
      if (type === 'set-empty') {
        if (at === 'row' || at === 'layer' || owner.entries.size || typeof op.present !== 'boolean') {
          throw new Error('EDITOR_INVALID_CONTAINER');
        }
        change('containers', at, op.present);
        return;
      }
      if (type === 'insert' || type === 'set') {
        if (type === 'insert' && owner.entries.has(key)) throw new Error('EDITOR_DUPLICATE_RECORD');
        if (op.value === undefined) throw new Error('EDITOR_VALUE_REQUIRED');
        set(at, key, op.value, before);
      } else if (type === 'move-before' || type === 'remove') {
        if (!owner.entries.has(key)) throw new Error('EDITOR_UNKNOWN_TARGET:' + key);
        if (type === 'remove') set(at, key, undefined);
        else {
          if (!Object.hasOwn(fields, at)) throw new Error('EDITOR_INVALID_ORDER');
          set(at, key, get(at, key), before, true);
        }
      } else throw new Error('EDITOR_INVALID_OPERATION');
    }

    function rollback() {
      for (let i = journal.length - 1; i >= 0; i--) {
        const {backward} = journal[i];
        apply(backward);
        if (backward.index !== undefined) table(backward.at).entries.get(backward.key).index = backward.index;
      }
    }
    function finish(current, layoutIndex, prepare) {
      const touched = new Map();
      for (const {backward} of journal) {
        if (!touched.has(backward.at)) touched.set(backward.at, new Map());
        const keys = touched.get(backward.at);
        if (!keys.has(backward.key)) keys.set(backward.key, backward);
      }
      const rows = new Map();
      let orderChanged = false;
      let linksOnly = true;
      const records = [];
      let rebuild = false;
      const next = {...current};
      let visual = current.appearance;
      for (const [at, changes] of touched) {
        if (at === 'treeOptions' || at === 'containers') {
          const keys = [...changes.values()].filter(({value, key}) =>
            !sameStoredAppearance(value, at === 'treeOptions' ? tree : table(key).present));
          if (keys.length) {
            records.push({at});
            if (keys.some(({key}) => key !== 'metadata')) rebuild = true;
          }
          continue;
        }
        for (const {key, value, before} of changes.values()) {
          const entry = table(at).entries.get(key);
          const updated = entry?.value;
          if (entry && at === 'row' && entry.index === undefined) rebuild = true;
          if (sameStoredAppearance(value, updated) && before === entry?.next) continue;
          if (Object.hasOwn(fields, at) && (!entry || !value || before !== entry.next)) orderChanged = true;
          records.push({at, key});
          if (at === 'row') {
            rows.set(key, updated);
            if (value?.kind !== 'connection' || updated?.kind !== 'connection' || before !== entry?.next) {
              linksOnly = false;
            }
            if (!value || !updated || before !== entry?.next || value.kind !== updated.kind ||
                !(value.kind === 'object' && value.placement && updated.placement &&
                   !['width','height'].some(axis => value.bounds?.[axis] && !updated.bounds?.[axis]) ||
                  value.kind === 'grid' && value.rows === updated.rows && value.columns === updated.columns &&
                  sameStoredAppearance(value.emptyCells, updated.emptyCells) &&
                  sameStoredAppearance(value.filledCells, updated.filledCells))) rebuild = true;
          } else if (at !== 'metadata') rebuild = true;
        }
      }
      if (!records.length) return;
      // Order, membership, grid masks and shared resources require the full
      // admission path. Ordinary local styling only touches the owners below.
      if (layoutIndex !== null && touched.size === 1 && touched.has('layer') &&
          journal.every(({forward, backward}) => forward.before === backward.before &&
            forward.value && backward.value && get('row', forward.key)?.kind === 'object' &&
            get('row', forward.key).placement && table('layer').entries.get(forward.key)?.index !== undefined)) {
        if (layoutIndex && journal.every(onlyInteractivity)) {
          const interactivity = new Map();
          for (const {key} of records) {
            const entry = table('layer').entries.get(key);
            const layer = entry.value;
            // Removing a local lock restores the admitted definition policy.
            const interactive = layer.interactive ?? layer.overrides?.interactive ??
              (layer.definition === undefined ? true : visual.definitions[layer.definition].interactive ?? true);
            interactivity.set(key, interactive);
            visual.layoutView.scene[entry.index] = layer;
            layoutIndex.get(key).interactive = interactive;
          }
          return {next, records, rows, rebuild: false, journal, interactivity};
        }
        const index = new Map();
        const bindings = compileEditorBindings(visual, records.map(({key}) => get('row', key)),
          records.map(({key}) => get('layer', key)), index);
        if (!layoutIndex || records.every(({key}) => index.get(key)?.interactive === layoutIndex.get(key)?.interactive)) {
          for (const {key} of records) {
            const entry = table('layer').entries.get(key);
            visual.layoutView.scene[entry.index] = entry.value;
            layoutIndex?.set(key, index.get(key));
          }
          return {next, records, rows, rebuild: false, journal, bindings};
        }
      }
      const changed = at => touched.has(at) || touched.get('containers')?.has(at);
      if (rebuild) {
        visual = next.appearance = {...visual};
        const values = at => Array.from(table(at).keys(), id => get(at, id));
        if (touched.has('row')) next.structure = values('row');
        if (touched.has('layer')) visual.layoutView = {scene: values('layer')};
        if (touched.has('treeOptions') || changed('treeNode')) {
          if (!tree && table('treeNode').present) throw new Error('EDITOR_TREE_REQUIRED');
          if (!tree) delete visual.treeView;
          else visual.treeView = {...tree, ...(table('treeNode').present && {nodes: values('treeNode')})};
        }
      }
      for (const [at, name] of Object.entries(dictionaries)) {
        if (!changed(at)) continue;
        const host = at === 'metadata' ? next : visual;
        if (table(at).present) host[name] = Object.fromEntries(Array.from(table(at).keys(), key => [key, get(at, key)]));
        else delete host[name];
      }
      const onlyLinks = linksOnly && rows.size > 0 && records.every(record => record.at === 'row');
      let prepared;
      if (rebuild) {
        if (sameStoredAppearance(current, next)) return;
        // A prepared projection can also validate the authored layout. A session
        // without a renderer and link-only updates still need standalone admission.
        if (!onlyLinks && prepare) prepared = prepare(next);
        else validateStoredDocument(next);
        for (const at of ['row','layer','treeNode']) {
          if (!touched.has(at)) continue;
          let index = 0;
          for (const key of table(at).keys()) table(at).entries.get(key).index = index++;
        }
      } else {
        // Validate only the affected rows. These writes preserve membership, bindings and references.
        if (rows.size) admitStoredStructure([...rows.values()]);
        for (const [id, row] of rows) next.structure[table('row').entries.get(id).index] = row;
      }
      return {next, records, rows, rebuild: rebuild && !onlyLinks, journal, prepared, orderChanged};
    }
    return {get, cell, set, edit, gridWrites: new WeakMap(), keys: at => table(at).keys(), tree: () => tree, rollback, finish,
      replay: ({at, key, value, before}) => change(at, key, value, before)};
  }
  // A validated geometry batch never changes keys, order or reference validity.
  // Keep only the two row maps for replay, without record/order bookkeeping.
  function geometry(current, rows, restore) {
    if (!rows.size) return;
    const entries = tables.get('row').entries;
    const previous = restore ?? new Map();
    for (const [id, row] of rows) {
      const entry = entries.get(id);
      if (!restore) previous.set(id, entry.value);
      entry.value = row;
      current.structure[entry.index] = row;
    }
    return {next: {...current}, rows, geometry: {previous, rows}, rebuild: false};
  }
  function clear() {
    tables.clear();
    tree = undefined;
  }
  return {records, get, resolved, begin, geometry, clear};
}
