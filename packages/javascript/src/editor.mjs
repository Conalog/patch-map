import {appearanceReferences, createFragments} from './editor-fragment.mjs';
import {snapshotDocument, copyStoredDocument, validateStoredDocument} from './snapshot.mjs';
import {cloneSnapshotJSON} from './snapshot-json.mjs';
import {readLayoutIndex} from './layout-bindings.mjs';
import {admitStoredStructure, finite, storedObjectBounds} from './structure.mjs';
import {createViewerListenerBoundary, createViewerSignal} from './viewer-signal.mjs';
import {createEditorRecords} from './editor-records.mjs';
import {applyAuthoredPatch, applyGeometryPatch} from './editor-patch.mjs';
import {createHistory, replayRecords, runCommands, sameSelection, validateCommands} from './editor-history.mjs';

function gridCellTemplate(entry) {
  return entry?.children?.find(child => child.visible !== false) ?? entry?.children?.[0] ?? {
    elements: [{id: 'background', kind: 'rect', fill: '#ffffff', border: {color: '#808080', width: 1}}],
  };
}

// Resolve only the target grid and its authored layer. Vacancy projection never
// traverses unrelated rows and does not own or mutate the stored document.
export function projectGridVacancyRecords(records, id) {
  const grid = records.get('row', id);
  const entry = records.get('layer', id);
  if (grid?.kind !== 'grid' || (!grid.emptyCells?.length && !grid.filledCells)) return {row: grid, layer: entry};
  const {rows, columns, emptyCells, filledCells, ...frame} = grid;
  const occupied = filledCells && new Set(filledCells.map(([row, column]) => row * columns + column));
  const vacancies = [], excluded = [];
  const add = (row, column) => {
    const cell = [row, column];
    if (records.get('row', `${id}.${row}.${column}`)) excluded.push(cell);
    else vacancies.push(cell);
  };
  if (occupied) {
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        if (!occupied.has(row * columns + column)) add(row, column);
      }
    }
  } else {
    for (const [row, column] of emptyCells) add(row, column);
  }
  if (!vacancies.length) return {row: grid, layer: entry};
  let layer;
  if (!entry || entry.children) {
    const template = gridCellTemplate(entry);
    const children = [...(entry?.children ?? []), ...vacancies.map(([row, column]) =>
      ({...template, ref: `${id}.${row}.${column}`, visible: false}))];
    layer = entry ? {...entry, children} : {ref: id, children};
  } else {
    layer = {...entry, cellOverrides: [...(entry.cellOverrides ?? []),
      ...vacancies.map(cell => ({cell, visible: false}))]};
  }
  return {row: {...frame, rows, columns, ...(excluded.length && {emptyCells: excluded})}, layer};
}

function moveObject(row, {x, y}) {
  return transformObject(row, {placement: {x, y}});
}

function coordinates(base, patch, fields) {
  if (patch === undefined) return base;
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('EDITOR_COORDINATES_REQUIRED');
  const next = {...base};
  for (const [key, value] of Object.entries(patch)) {
    if (!fields.includes(key)) throw new Error(`EDITOR_COORDINATE_FIELD:${key}`);
    next[key] = finite(value, key) || 0;
  }
  return next;
}

function transformObject(row, {placement, bounds}) {
  if (row.kind !== 'object' || row.placement === null) throw new Error('EDITOR_PLACED_OBJECT_REQUIRED');
  return {...row, placement: coordinates(row.placement, placement, ['x', 'y', 'angle']),
    ...(bounds === undefined ? {} : {bounds: {...row.bounds, ...storedObjectBounds(bounds)}})};
}

function transformGrid(row, {placement, cellBounds, gap}) {
  if (row.kind !== 'grid') throw new Error('EDITOR_GRID_REQUIRED');
  return {...row, placement: coordinates(row.placement, placement, ['x', 'y', 'angle']),
    ...(cellBounds === undefined ? {} : {cellBounds: {...row.cellBounds, ...storedObjectBounds(cellBounds)}}),
    ...(gap === undefined ? {} : {gap: coordinates(row.gap, gap, ['x', 'y'])})};
}

function setStringMembers(row, {memberIds, keepIncomplete = false}, objects) {
  const draft = row.kind === 'object' && row.placement === null;
  if ((!draft && row.kind !== 'connection') || row.attributes?.display !== 'string') {
    throw new Error('EDITOR_STRING_REQUIRED');
  }
  if (typeof keepIncomplete !== 'boolean') throw new Error('EDITOR_INVALID_STRING_OPTIONS');
  if (!Array.isArray(memberIds) || new Set(memberIds).size !== memberIds.length) {
    throw new Error('EDITOR_INVALID_STRING_MEMBERS');
  }
  for (const id of memberIds) {
    if (!objects.has(id)) throw new Error(`EDITOR_UNKNOWN_ENDPOINT:${id}`);
  }
  if (!keepIncomplete && memberIds.length < 2) return null;
  if (!memberIds.length) {
    if (draft) return row;
    const next = {...row, kind: 'object', placement: null};
    delete next.links;
    return next;
  }
  const links = memberIds.length === 1
    ? [{source: memberIds[0], target: memberIds[0]}]
    : memberIds.slice(1).map((target, index) => ({source: memberIds[index], target}));
  const next = {...row, kind: 'connection', links};
  delete next.placement;
  delete next.bounds;
  return next;
}

function editString(draft, row, edit) {
  const {id, draftStyle} = edit;
  const next = setStringMembers(row, edit, {
    has: key => draft.get('row', key)?.kind === 'object' || draft.cell(key) !== undefined,
  });
  if (row.kind === 'connection' && next?.kind === 'connection' && row.links.length === next.links.length) {
    const links = new Map(row.links.map(link => [link.source, link.target]));
    if (next.links.every(link => links.get(link.source) === link.target)) return;
  }
  draft.set('row', id, next ?? undefined);
  if (!next || next.kind !== row.kind) {
    if (next?.kind === 'connection') {
      if (draftStyle !== undefined && (!draftStyle || typeof draftStyle !== 'object' || Array.isArray(draftStyle))) {
        throw new Error('EDITOR_INVALID_STRING_OPTIONS');
      }
      draft.set('layer', id, {...draftStyle, ref: id, kind: 'line'});
    } else draft.set('layer', id, undefined);
  }
  if (next) return;
  removeTreeReferences(draft, new Set([id]));
}

function removeTreeReferences(draft, removed) {
  for (const id of removed.keys()) {
    for (const key of draft.hierarchyEdges(id)) draft.set('row', key, undefined);
  }
  for (const id of removed.keys()) draft.set('treeNode', id, undefined);
  const tree = draft.tree();
  if (tree?.roots?.some(id => removed.has(id))) {
    draft.edit({type: 'set-tree', options: {...tree, roots: tree.roots.filter(key => !removed.has(key))}});
  }
}

function editCells(draft, {gridId, occupied}, cells) {
  const grid = draft.get('row', gridId);
  if (grid?.kind !== 'grid' || !Array.isArray(cells) || typeof occupied !== 'boolean') throw new Error('EDITOR_INVALID_CELL');
  const changed = new Map();
  for (const cell of cells) {
    if (!Array.isArray(cell) || cell.length !== 2 || !cell.every(Number.isInteger) ||
        cell[0] < 0 || cell[1] < 0 || cell[0] >= grid.rows || cell[1] >= grid.columns) throw new Error('EDITOR_INVALID_CELL');
    const id = gridId + '.' + cell.join('.');
    if (occupied && draft.get('row', id)) throw new Error('DUPLICATE_OR_INVALID_ID');
    if (Boolean(draft.cell(id)) !== occupied) changed.set(id, cell);
  }
  if (!changed.size) return;
  const field = grid.filledCells ? 'filledCells' : 'emptyCells';
  const coords = grid[field] ?? [];
  const keep = cell => !changed.has(gridId + '.' + cell.join('.'));
  draft.set('row', gridId, {...grid, [field]: occupied === Boolean(grid.filledCells) ?
    [...coords, ...changed.values()] : coords.filter(keep)});
  const group = draft.get('layer', gridId);
  if (occupied) {
    if (!group || group.children) {
      const children = [...(group?.children ?? [])];
      const template = gridCellTemplate(group);
      for (const ref of changed.keys()) if (!draft.get('layer', ref)) children.push({...template, ref, visible: true});
      draft.set('layer', gridId, {...group, ref: gridId, children});
    }
    return;
  }
  for (const ref of changed.keys()) draft.set('layer', ref, undefined);
  if (group?.children) draft.set('layer', gridId, {...group, children: group.children.filter(entry => !changed.has(entry.ref))});
  if (group?.cellOverrides) draft.set('layer', gridId, {...group, cellOverrides: group.cellOverrides.filter(entry => keep(entry.cell))});
  removeTreeReferences(draft, changed);
}

function isTransform(edit) {
  return edit?.type === 'move' || edit?.type === 'transform-object' || edit?.type === 'transform-grid';
}

// Resets and empty patches need the full draft to preserve optional field
// presence and re-resolve inherited/content-sized bounds.
function isGeometryEdit(edit) {
  if (isTransform(edit)) return true;
  if (edit?.type !== 'update' || !edit.patch || typeof edit.patch !== 'object') return false;
  const fields = Object.keys(edit.patch);
  return fields.length > 0 && fields.every(key => {
    if (!['placement','bounds','gap','cellBounds'].includes(key)) return false;
    const value = edit.patch[key];
    if (!value || typeof value !== 'object') return false;
    const axes = Object.keys(value);
    return axes.length > 0 && axes.every(axis => Number.isFinite(value[axis]));
  });
}

function transformRow(row, edit) {
  if (!row) throw new Error('EDITOR_UNKNOWN_TARGET:' + edit.id);
  if (edit.type === 'move') return moveObject(row, edit);
  return edit.type === 'transform-object' ? transformObject(row, edit) : transformGrid(row, edit);
}

function apply(draft, edit) {
  if (!edit || typeof edit !== 'object') throw new Error('EDITOR_INVALID_OPERATION');
  if (edit.type === 'update') return applyAuthoredPatch(draft, edit.id, edit.patch, true);
  if (edit.type === 'set-cell') return editCells(draft, edit, [edit.cell]);
  if (edit.type === 'set-cells') return editCells(draft, edit, edit.cells);
  if (isTransform(edit)) return draft.set('row', edit.id, transformRow(draft.get('row', edit.id), edit));
  if (edit.type !== 'set-string-members') return draft.edit(edit);
  const row = draft.get('row', edit.id);
  if (!row) throw new Error('EDITOR_UNKNOWN_TARGET:' + edit.id);
  return editString(draft, row, edit);
}

function sameGeometry(a, b) {
  return a.placement.x === b.placement.x && a.placement.y === b.placement.y &&
    a.placement.angle === b.placement.angle && a.bounds?.width === b.bounds?.width &&
    a.bounds?.height === b.bounds?.height && a.cellBounds?.width === b.cellBounds?.width &&
    a.cellBounds?.height === b.cellBounds?.height && a.gap?.x === b.gap?.x && a.gap?.y === b.gap?.y;
}

const identity = () => Object.freeze({});

export function createEditorSession(document, mountLayout) {
  let current = copyStoredDocument(document);
  validateStoredDocument(current, mountLayout && 'layoutView');
  let layoutIndex;
  if (mountLayout) {
    layoutIndex = new Map();
    mountLayout(current, layoutIndex);
  }
  let stateId = identity();
  const store = createEditorRecords(current, assertOpen);
  const history = createHistory();
  const historyChanges = createViewerSignal();
  const changes = createViewerSignal();
  const publicListeners = createViewerListenerBoundary();
  let provisional = false;
  let invalid = false;
  let project, prepareProjection, prepareDelta, selection, runtimePalette;
  let closed = false;
  let busy = false;
  let replaySelection;
  let revision = 0;

  function assertReadable() {
    if (provisional) throw new Error('EDITOR_COMMAND_ACCESS');
    if (invalid) throw new Error('EDITOR_RELOAD_REQUIRED');
  }
  function assertOpen() {
    assertReadable();
    if (closed) throw new Error('DISPOSED');
  }
  function close() {
    closed = true;
    project = prepareProjection = prepareDelta = selection = layoutIndex = undefined;
    history.clear();
    changes.clear();
    historyChanges.clear();
  }
  function committedLayout() {
    if (!layoutIndex) {
      layoutIndex = readLayoutIndex(current.appearance, admitStoredStructure(current.structure));
    }
    return layoutIndex;
  }
  function appearance(id) {
    assertOpen();
    const value = committedLayout().get(id);
    return value && structuredClone(value);
  }

  function guardWrite() {
    if (busy) throw new Error('EDITOR_REENTRANT_WRITE');
    assertOpen();
  }

  function publishHistory(origin, merged) {
    if (historyChanges.observed) historyChanges.emit(Object.freeze({origin, merged, ...history.flags()}));
  }

  function commit(origin, prepare, {entry, selectionBefore, selectionAfter, historyId, commands} = {}) {
    guardWrite();
    busy = true;
    const undo = origin === 'undo';
    try {
      const previous = current;
      const selected = selection?.get();
      let result;
      const execute = commands?.length ? () => {
        provisional = true;
        try {
          runCommands(commands, origin, () => { invalid = true; });
        } catch (error) {
          if (invalid) throw new Error('EDITOR_RELOAD_REQUIRED', {cause: error});
          throw error;
        } finally {
          provisional = false;
        }
      } : undefined;
      if (prepare) {
        const draft = store.begin();
        try {
          const geometry = prepare(draft);
          result = geometry ? store.geometry(current, geometry.rows, geometry.previous, execute)
            : draft.finish(current, layoutIndex, prepareProjection, prepareDelta, runtimePalette, execute);
        } catch (error) {
          draft.rollback();
          throw error;
        }
        if (!result) {
          draft.rollback();
          if (!entry) return false;
          // The endpoints of a group may have identical drawing content.
          execute?.();
          result = {next: current, rows: new Map(), records: [], rebuild: false};
        }
      } else execute?.();

      const before = stateId;
      let derived;
      if (result) {
        const {next, rebuild, rows, geometry} = result;
        current = next;
        stateId = entry ? (undo ? entry.before : entry.after) : identity();
        if (rebuild) layoutIndex = result.prepared?.index;
        revision++;
        derived = project?.(previous, next, rebuild, rows, Boolean(geometry), result);
        if (closed) return true;
      }
      if (selectionAfter && selection && !sameSelection(selection.get(), selectionAfter)) selection.set(selectionAfter);
      const final = !selectionAfter && result?.geometry ? selected : selection?.get();
      if (!entry && !result && !commands && sameSelection(selected, final)) return false;
      let merged = false;
      if (entry) history.advance(undo);
      else merged = history.record(historyId, before, stateId, selectionBefore ?? selected, final, result, commands);
      if (result && changes.observed) {
        const {rows, geometry} = result;
        const records = result.records ?? Array.from(rows.keys(), key => ({at:'row', key}));
        const affected = new Set(rows.keys());
        if (derived?.[Symbol.iterator]) for (const id of derived) affected.add(id);
        for (const record of records) if (record.at === 'layer' || record.at === 'treeNode') affected.add(record.key);
        changes.emit(Object.freeze({revision, stateId, origin, geometryOnly: Boolean(geometry),
          orderChanged: Boolean(result.orderChanged), ...history.flags(),
          records: Object.freeze(records.map(Object.freeze)), affectedIds: Object.freeze([...affected])}));
      }
      if (entry) replaySelection = selectionAfter;
      publishHistory(origin, merged);
      return true;
    } finally {
      replaySelection = undefined;
      busy = false;
    }
  }

  function transaction(input, options, origin = 'api', selectionBefore) {
    const compound = !Array.isArray(input);
    if (compound && (!input || typeof input !== 'object')) throw new TypeError('EDITOR_OPERATIONS_REQUIRED');
    if (compound && options !== undefined) throw new Error('EDITOR_INVALID_OPTIONS');
    const config = compound ? input : options === undefined ? {} : options;
    const keys = compound ? ['commands','edits','selectionBefore','selectionAfter','historyId'] : ['selectionBefore','selectionAfter','historyId'];
    if (!config || typeof config !== 'object' || Array.isArray(config) ||
        Object.keys(config).some(key => !keys.includes(key))) throw new Error('EDITOR_INVALID_OPTIONS');
    const {selectionAfter, historyId} = config;
    if (historyId !== undefined && (typeof historyId !== 'string' || !historyId)) throw new Error('EDITOR_INVALID_HISTORY_ID');
    selectionBefore ??= config.selectionBefore;
    for (const ids of [selectionBefore, selectionAfter]) {
      if (ids === undefined) continue;
      if (!Array.isArray(ids)) throw new Error('EDITOR_INVALID_SELECTION');
      for (const id of ids) {
        if (typeof id !== 'string' || !id.length) throw new Error('EDITOR_INVALID_SELECTION');
      }
    }
    const commands = compound ? validateCommands(input.commands) : undefined;
    const settings = {selectionBefore: selectionBefore?.slice(), selectionAfter: selectionAfter?.slice(), historyId, commands};
    if (compound && !Object.hasOwn(input, 'edits')) return commit(origin, undefined, settings);
    const operations = compound ? input.edits : input;
    if (!Array.isArray(operations)) throw new TypeError('EDITOR_OPERATIONS_REQUIRED');
    if (!compound && !operations.length) return commit(origin, undefined, settings);
    return commit(origin, draft => {
      const transforms = operations.every(isTransform);
      const edits = transforms ? operations : cloneSnapshotJSON(operations, {strict: true});
      const rows = transforms || edits.every(isGeometryEdit) ? new Map() : undefined;
      for (let index = 0; index < edits.length; index++) {
        const edit = edits[index];
        try {
          if (!rows) {
            apply(draft, edit);
            continue;
          }
          const original = store.get('row', edit.id);
          const row = rows.get(edit.id) ?? original;
          if (edit.type === 'update' && !row) {
            // A grid cell exists without a row, but cannot move independently.
            throw new Error(draft.cell(edit.id) ? 'EDITOR_INVALID_PATCH_FIELD' : 'EDITOR_UNKNOWN_OBJECT');
          }
          const updated = edit.type === 'update' ? applyGeometryPatch(row, edit.patch) : transformRow(row, edit);
          if (sameGeometry(original, updated)) rows.delete(edit.id);
          else rows.set(edit.id, updated);
        } catch (error) {
          error.operationIndex = index;
          error.target = edit?.key ?? edit?.id ?? edit?.gridId;
          throw error;
        }
      }
      if (rows) return {rows};
    }, settings);
  }

  function replay(undo) {
    guardWrite();
    const entry = history.peek(undo);
    if (!entry) return false;
    const prepare = entry.steps.length ? draft => replayRecords(draft, entry.steps, undo) : undefined;
    return commit(undo ? 'undo' : 'redo', prepare, {
      entry, selectionAfter: undo ? entry.selected : entry.final, commands: entry.commands,
    });
  }

  return {
    get document() { return current; },
    get stateId() { return stateId; },
    records: store.records,
    gridLayers: id => store.subset('layer', [id], () => true),
    fragments: createFragments(() => { assertOpen(); return current; }, id => store.get('row', id), store.subset),
    prepareLayoutIndex(projected, palette) {
      runtimePalette = palette;
      if (layoutIndex) return;
      if (projected !== current || palette !== undefined) {
        committedLayout();
        return;
      }
      layoutIndex = new Map();
      return layoutIndex;
    },
    appearance: Object.freeze({get: appearance}),
    objects: Object.freeze({
      get(id) {
        assertOpen();
        const structure = store.resolved(id);
        return structure && {structure, appearance: appearance(id)};
      },
      update(id, patch) { return transaction([{type:'update', id, patch}]); },
      updateMany(updates, patch) {
        if (!Array.isArray(updates)) throw new TypeError('UPDATES_ARRAY_REQUIRED');
        return transaction(patch === undefined ?
          updates.map(({objectId, ...fields}) => ({type:'update', id:objectId, patch:fields})) :
          updates.map(id => ({type:'update', id, patch})));
      },
    }),
    projectWith(listener, prepare, incremental) {
      project = listener;
      prepareProjection = prepare;
      prepareDelta = incremental;
    },
    get replaySelection() { return replaySelection; },
    bindSelection(api) { selection = api; },
    assertIdle() { if (busy) throw new Error('EDITOR_REENTRANT_WRITE'); },
    close,
    dispose() {
      close();
      current = undefined;
      store.clear();
    },
    geometryRows(edits, restore = false) {
      assertOpen();
      const changed = new Map();
      for (const edit of edits) {
        const id = restore ? edit : edit?.id;
        const row = changed.get(id) ?? store.get('row', id);
        if (row?.kind !== 'object' && row?.kind !== 'grid') throw new Error('EDITOR_UNKNOWN_TARGET:' + id);
        if (restore) changed.set(id, row);
        else if (edit.type === 'transform-object') changed.set(id, transformObject(row, edit));
        else if (edit.type === 'transform-grid') changed.set(id, transformGrid(row, edit));
        else throw new Error('EDITOR_INVALID_OPERATION');
      }
      return [...changed.values()];
    },
    transaction: (ops, options) => transaction(ops, options),
    gesture: (ops, before) => transaction(ops, {}, 'gesture', before),
    sealHistory: history.seal,
    guardWrite,
    pointerSelection(selected, final, key, notify) {
      guardWrite();
      busy = true;
      try {
        const merged = history.record(key === true ? undefined : key, stateId, stateId, selected, final);
        try { notify(); } finally { publishHistory('gesture', merged); }
      } finally {
        busy = false;
      }
    },
    undo: () => replay(true),
    redo: () => replay(false),
    onHistoryChange(listener) {
      assertOpen();
      if (typeof listener !== 'function') throw new TypeError('INVALID_EDITOR_LISTENER');
      return historyChanges.subscribe(publicListeners.wrap('historychange', listener));
    },
    export({compactAppearance = false, pruneUnusedAssets = false} = {}) {
      assertReadable();
      if (!current) throw new Error('DISPOSED');
      const snapshot = compactAppearance === true
        ? snapshotDocument(current, {compactAppearance})
        : cloneSnapshotJSON(current, {forExport: true});
      const {assets} = snapshot.appearance;
      if (pruneUnusedAssets === true && assets) {
        const unused = new Set(Object.keys(assets));
        if (unused.size) {
          appearanceReferences(snapshot.appearance, (collection, key) => {
            if (collection === 'assets') unused.delete(key);
          });
          for (const key of unused) delete assets[key];
        }
      }
      return snapshot;
    },
    onChange(listener) {
      assertOpen();
      if (typeof listener !== 'function') throw new TypeError('INVALID_EDITOR_LISTENER');
      return changes.subscribe(publicListeners.wrap('editorchange', listener));
    },
  };
}
