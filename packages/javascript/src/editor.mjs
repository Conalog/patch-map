import {createFragments} from './editor-fragment.mjs';
import {snapshotDocument, copyStoredDocument, validateStoredDocument} from './snapshot.mjs';
import {cloneSnapshotJSON} from './snapshot-json.mjs';
import {readLayoutIndex} from './layout-bindings.mjs';
import {admitStoredStructure, finite, storedObjectBounds} from './structure.mjs';
import {createViewerListenerBoundary, createViewerSignal} from './viewer-signal.mjs';
import {createEditorRecords} from './editor-records.mjs';
import {applyAuthoredPatch, applyGeometryPatch} from './editor-patch.mjs';

const historyLimit = 50;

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

export function createEditorSession(document, defaultHistory = true, mountLayout) {
  if (typeof defaultHistory !== 'boolean') throw new Error('EDITOR_INVALID_HISTORY_OPTION');
  let current = copyStoredDocument(document);
  validateStoredDocument(current, mountLayout && 'layoutView');
  let layoutIndex;
  if (mountLayout) {
    layoutIndex = new Map();
    mountLayout(current, layoutIndex);
  }
  let stateId = identity();
  const store = createEditorRecords(current, assertOpen);
  const past = [];
  const future = [];
  const changes = createViewerSignal();
  const publicListeners = createViewerListenerBoundary();
  let handles = new WeakMap();
  const lineage = new WeakMap();
  let project, prepareProjection, prepareDelta, selection, runtimePalette;
  let closed = false;
  let busy = false;
  let revision = 0;

  function assertOpen() {
    if (closed) throw new Error('DISPOSED');
  }
  function close() {
    closed = true;
    project = prepareProjection = prepareDelta = selection = layoutIndex = undefined;
    past.length = future.length = 0;
    changes.clear();
    handles = new WeakMap();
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

  function commit(origin, prepare, target, restoreSelection) {
    assertOpen();
    if (busy) throw new Error('EDITOR_REENTRANT_WRITE');
    busy = true;
    try {
      const draft = store.begin();
      const previous = current;
      const selected = selection?.get();
      let result;
      try {
        const geometry = prepare(draft);
        result = geometry ? store.geometry(current, geometry.rows, geometry.previous) : draft.finish(current, layoutIndex, prepareProjection, prepareDelta, runtimePalette);
      } catch (error) {
        draft.rollback();
        throw error;
      }
      if (!result) {
        draft.rollback();
        if (!target) return false;
        // An external group can end at the same content with a distinct lineage.
        result = {next: current, rows: new Map(), records: [], rebuild: false};
      }
      const {next, rows, journal, geometry, rebuild} = result;
      const before = stateId;
      current = next;
      stateId = target ?? identity();
      if (rebuild) layoutIndex = result.prepared?.index;
      const derived = project?.(previous, next, rebuild, rows, Boolean(geometry), result);
      if (restoreSelection && selection && (selected.length !== restoreSelection.length ||
          selected.some((id, index) => id !== restoreSelection[index]))) selection.set(restoreSelection);
      let handle;
      if (!target) {
        const step = {before, after: stateId, journal, geometry, selected, final: geometry && !restoreSelection ? selected : selection?.get()};
        if (defaultHistory) {
          past.push(step);
          if (past.length > historyLimit) past.shift();
          future.length = 0;
        } else {
          handle = identity();
          handles.set(handle, step);
          lineage.set(before, stateId);
        }
      } else if (defaultHistory) {
        if (origin === 'undo') future.push(past.pop());
        else past.push(future.pop());
      }
      revision++;
      if (changes.observed) {
        const records = result.records ?? Array.from(rows.keys(), key => ({at:'row', key}));
        const affected = new Set(rows.keys());
        if (derived?.[Symbol.iterator]) for (const id of derived) affected.add(id);
        for (const record of records) if (record.at === 'layer' || record.at === 'treeNode') affected.add(record.key);
        changes.emit(Object.freeze({revision, stateId, origin, geometryOnly: Boolean(geometry),
        orderChanged: Boolean(result.orderChanged), canUndo: past.length > 0,
        canRedo: future.length > 0, records: Object.freeze(records.map(Object.freeze)),
        affectedIds: Object.freeze([...affected]), ...(handle && {handle})}));
      }
      return true;
    } finally {
      busy = false;
    }
  }

  function transaction(operations, options = {}, origin = 'api') {
    if (!Array.isArray(operations)) throw new TypeError('EDITOR_OPERATIONS_REQUIRED');
    if (!options || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).some(key => key !== 'selectionAfter')) throw new Error('EDITOR_INVALID_OPTIONS');
    const {selectionAfter} = options;
    if (selectionAfter !== undefined && (!Array.isArray(selectionAfter) ||
        !selectionAfter.every(id => typeof id === 'string' && id.length))) throw new Error('EDITOR_INVALID_SELECTION');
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
    }, undefined, selectionAfter);
  }

  function replay(steps, direction) {
    assertOpen();
    if (direction !== 'undo' && direction !== 'redo') throw new Error('EDITOR_INVALID_DIRECTION');
    if (!steps.length) return false;
    const undo = direction === 'undo';
    if (undo) steps.reverse();
    let target = stateId;
    for (const step of steps) {
      if (!step || target !== (undo ? step.after : step.before) ||
          (!defaultHistory && lineage.get(step.before) !== step.after)) throw new Error('EDITOR_STALE_HISTORY');
      target = undo ? step.before : step.after;
    }
    return commit(direction, draft => {
      if (steps.length === 1 && steps[0].geometry) {
        const {rows, previous} = steps[0].geometry;
        return undo ? {rows: previous, previous: rows} : {rows, previous};
      }
      for (const {journal, geometry} of steps) {
        if (geometry) {
          for (const [id, row] of undo ? geometry.previous : geometry.rows) draft.set('row', id, row);
          continue;
        }
        if (undo) {
          for (let i = journal.length - 1; i >= 0; i--) draft.replay(journal[i].backward);
        } else for (const item of journal) draft.replay(item.forward);
      }
    }, target, undo ? steps.at(-1).selected : steps.at(-1).final);
  }
  return {
    get document() { return current; },
    get stateId() { return stateId; },
    records: store.records,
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
    bindSelection(api) { selection = api; },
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
    gesture: ops => transaction(ops, {}, 'gesture'),
    replay(tokens, direction) {
      if (defaultHistory || !Array.isArray(tokens)) throw new Error('EDITOR_EXTERNAL_HISTORY_REQUIRED');
      return replay(tokens.map(token => handles.get(token)), direction);
    },
    undo: () => replay(past.slice(-1), 'undo'),
    redo: () => replay(future.slice(-1), 'redo'),
    export({compactAppearance = false} = {}) {
      if (!current) throw new Error('DISPOSED');
      if (compactAppearance === true) return snapshotDocument(current, {compactAppearance});
      return cloneSnapshotJSON(current, {forExport: true});
    },
    onChange(listener) {
      assertOpen();
      if (typeof listener !== 'function') throw new TypeError('INVALID_EDITOR_LISTENER');
      return changes.subscribe(publicListeners.wrap('editorchange', listener));
    },
  };
}
