import {snapshotDocument, validateStoredDocument} from './snapshot.mjs';
import {cloneSnapshotJSON} from './snapshot-json.mjs';
import {compileStoredAppearance, sameStoredAppearance} from './stored-appearance.mjs';
import {admitStoredStructure, finite, storedObjectBounds} from './structure.mjs';
import {createViewerListenerBoundary, createViewerSignal} from './viewer-signal.mjs';

const historyLimit = 50;

export function projectGridVacancies(document, id) {
  const grid = document.structure.find(row => row.id === id && row.kind === 'grid');
  if (!grid || (!grid.emptyCells?.length && !grid.filledCells)) return document;
  const {rows, columns, emptyCells, filledCells, ...frame} = grid;
  const occupied = filledCells && new Set(filledCells.map(([row, column]) => row * columns + column));
  const reserved = new Set(document.structure.map(row => row.id));
  const vacancies = [], excluded = [];
  const add = (row, column) => {
    const cell = [row, column];
    if (reserved.has(`${id}.${row}.${column}`)) excluded.push(cell);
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
  if (!vacancies.length) return document;
  const scene = [...document.appearance.layoutView.scene];
  const index = scene.findIndex(entry => entry.ref === id);
  const entry = scene[index];
  if (!entry || entry.children) {
    const template = entry?.children.find(child => child.visible !== false) ?? entry?.children[0] ?? {
      elements: [{id: 'background', kind: 'rect', fill: '#ffffff', border: {color: '#808080', width: 1}}],
    };
    const children = [...(entry?.children ?? []), ...vacancies.map(([row, column]) =>
      ({...template, ref: `${id}.${row}.${column}`, visible: false}))];
    if (entry) scene[index] = {...entry, children};
    else scene.push({ref: id, children});
  } else {
    scene[index] = {...entry, cellOverrides: [...(entry.cellOverrides ?? []),
      ...vacancies.map(cell => ({cell, visible: false}))]};
  }
  const structure = document.structure.map(row => row === grid
    ? {...frame, rows, columns, ...(excluded.length && {emptyCells: excluded})} : row);
  return {...document, structure, appearance: {...document.appearance, layoutView: {scene}}};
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

function sameEdit(before, after) {
  if (before === after) return true;
  if (after === null || before.kind !== after.kind) return false;
  if (before.kind === 'object' || before.kind === 'grid') {
    const a = before.placement, b = after.placement;
    if (a === null || b === null) return a === b;
    if (a.x !== b.x || a.y !== b.y || (a.angle ?? 0) !== (b.angle ?? 0)) return false;
    if (before.kind === 'object') {
      return before.bounds?.width === after.bounds?.width && before.bounds?.height === after.bounds?.height;
    }
    return before.cellBounds.width === after.cellBounds.width && before.cellBounds.height === after.cellBounds.height &&
      (before.gap?.x ?? 0) === (after.gap?.x ?? 0) && (before.gap?.y ?? 0) === (after.gap?.y ?? 0);
  }
  if (before.links.length !== after.links.length) return false;
  const outgoing = new Map(before.links.map(({source, target}) => [source, target]));
  return after.links.every(({source, target}) => outgoing.get(source) === target);
}

function removeAppearanceRefs(appearance, removed) {
  const {layoutView, treeView} = appearance;
  const next = {...appearance};
  if (layoutView) next.layoutView = {...layoutView, scene: layoutView.scene.filter(({ref}) => !removed.has(ref))};
  if (treeView) {
    next.treeView = {...treeView};
    if (treeView.roots) next.treeView.roots = treeView.roots.filter(ref => !removed.has(ref));
    if (treeView.nodes) next.treeView.nodes = treeView.nodes.filter(({ref}) => !removed.has(ref));
  }
  return next;
}

function applyOperations(document, operations) {
  if (!Array.isArray(operations)) throw new TypeError('EDITOR_OPERATIONS_REQUIRED');
  const edits = cloneSnapshotJSON(operations);
  const rows = new Map(document.structure.map(row => [row.id, row]));
  const changes = new Map();
  let draftStrokes;
  let endpoints;
  for (const edit of edits) {
    if (!['move', 'transform-object', 'transform-grid', 'set-string-members'].includes(edit?.type)) {
      throw new Error('EDITOR_INVALID_OPERATION');
    }
    const row = changes.has(edit.id) ? changes.get(edit.id) : rows.get(edit.id);
    if (!row) throw new Error(`EDITOR_UNKNOWN_TARGET:${edit.id}`);
    let next;
    switch (edit.type) {
      case 'move': next = moveObject(row, edit); break;
      case 'transform-object': next = transformObject(row, edit); break;
      case 'transform-grid': next = transformGrid(row, edit); break;
      case 'set-string-members':
        next = setStringMembers(row, edit, endpoints ??= admitStoredStructure(document.structure).objects);
        if (row.kind === 'object' && next?.kind === 'connection') {
          const {draftStyle} = edit;
          if (draftStyle !== undefined && (!draftStyle || typeof draftStyle !== 'object' || Array.isArray(draftStyle))) {
            throw new Error('EDITOR_INVALID_STRING_OPTIONS');
          }
          (draftStrokes ??= new Map()).set(row.id, {...draftStyle, ref: row.id, kind: 'line'});
        }
        break;
    }
    if (sameEdit(rows.get(edit.id), next)) changes.delete(edit.id);
    else changes.set(edit.id, next);
  }
  if (!changes.size) return document;

  const removed = new Set([...changes].filter(([, row]) => row === null).map(([id]) => id));
  const structure = [];
  for (const row of document.structure) {
    if (removed.has(row.id)) continue;
    if (row.kind === 'hierarchy' && (removed.has(row.source) || removed.has(row.target))) continue;
    structure.push(changes.get(row.id) ?? row);
  }
  let appearance = removed.size ? removeAppearanceRefs(document.appearance, removed) : document.appearance;
  let changedStringKinds, addedLines, wiringChanged = removed.size > 0;
  for (const [id, row] of changes) {
    const original = rows.get(id);
    if (original.kind !== 'connection' && row?.kind !== 'connection') continue;
    wiringChanged = true;
    if (!row || original.kind === row.kind) continue;
    (changedStringKinds ??= new Set()).add(id);
    if (row.kind === 'connection') (addedLines ??= []).push(draftStrokes.get(id));
  }
  if (changedStringKinds && appearance.layoutView) {
    const retained = appearance.layoutView.scene.filter(({ref}) => !changedStringKinds.has(ref));
    const scene = addedLines ? [...retained, ...addedLines] : retained;
    appearance = {...appearance, layoutView: {...appearance.layoutView, scene}};
  }
  const next = {...document, structure, appearance};
  // Finite object positions preserve admitted identities and view references.
  // Validate both views when wiring changes can affect the tree projection.
  if (wiringChanged) validateStoredDocument(next);
  return next;
}

function retainProjectionRows(previous, next) {
  if (previous.length !== next.length) return null;
  const rows = [];
  let changed = false;
  for (let index = 0; index < previous.length; index++) {
    const before = previous[index], after = next[index];
    if (sameStoredAppearance(before, after)) {
      rows.push(before);
      continue;
    }
    if (before.kind !== 'object' || after.kind !== 'object' || !before.placement || !after.placement) return null;
    const {placement: beforePlacement, bounds: beforeBounds, ...beforeIdentity} = before;
    const {placement: afterPlacement, bounds: afterBounds, ...afterIdentity} = after;
    if (!sameStoredAppearance(beforeIdentity, afterIdentity)) return null;
    changed = true;
    rows.push(after);
  }
  return changed ? rows : previous;
}

export function createEditorSession(document, defaultHistory = true) {
  if (typeof defaultHistory !== 'boolean') throw new Error('EDITOR_INVALID_HISTORY_OPTION');
  let current = snapshotDocument(document);
  let rawRows;
  let layoutIndex;

  // Use the normal layout compilation whenever it represents the committed
  // document. A preview with extra cells or a host palette must not supply it.
  function committedLayout() {
    if (!layoutIndex) {
      const index = new Map();
      compileStoredAppearance(current.appearance, admitStoredStructure(current.structure), 'layoutView', undefined, index);
      layoutIndex = index;
    }
    return layoutIndex;
  }

  const projections = new WeakMap([[current, {}]]);
  const past = [];
  const future = [];
  const changes = createViewerSignal();
  const publicListeners = createViewerListenerBoundary();
  const publications = [];
  let project;
  let closed = false;
  let publishing = false;
  let revision = 0;

  function assertOpen() {
    if (closed) throw new Error('DISPOSED');
  }

  function close() {
    closed = true;
    layoutIndex = undefined;
    project = undefined;
    publications.length = 0;
    past.length = 0;
    future.length = 0;
    changes.clear();
    publicListeners.clear();
  }

  function publish(next) {
    const previous = current;
    if (projections.get(previous) !== projections.get(next)) layoutIndex = undefined;
    current = next;
    if (previous !== next) rawRows = undefined;
    const state = Object.freeze({revision: ++revision, canUndo: past.length > 0, canRedo: future.length > 0});
    if (!project && !changes.observed) return;
    publications.push({previous, next, state});
    if (publishing) return;
    publishing = true;
    try {
      for (const publication of publications) {
        const {previous, next} = publication;
        if (previous !== next) project?.(previous, next, projections.get(previous) !== projections.get(next));
        changes.emit(publication.state);
      }
    } finally {
      publications.length = 0;
      publishing = false;
    }
  }

  function record(next, history) {
    if (next === current) {
      if (!history && (past.length || future.length)) {
        past.length = 0;
        future.length = 0;
        publish(current);
      }
      return false;
    }
    if (history) {
      past.push(current);
      if (past.length > historyLimit) past.shift();
    } else {
      past.length = 0;
    }
    future.length = 0;
    publish(next);
    return true;
  }

  return {
    get document() { return current; },
    prepareLayoutIndex(projected, palette) {
      if (layoutIndex) return;
      if (projected !== current || palette !== undefined) {
        committedLayout();
        return;
      }
      layoutIndex = new Map();
      return layoutIndex;
    },
    appearance: Object.freeze({
      get(id) {
        assertOpen();
        const value = committedLayout().get(id);
        return value && structuredClone(value);
      },
    }),
    projectWith(listener) { project = listener; },
    close,
    dispose() {
      close();
      current = undefined;
    },
    geometryRows(edits, restore = false) {
      assertOpen();
      rawRows ??= new Map(current.structure.map(row => [row.id, row]));
      const changed = new Map();
      for (const edit of edits) {
        const id = restore ? edit : edit?.id;
        const row = changed.get(id) ?? rawRows.get(id);
        if (row?.kind !== 'object' && row?.kind !== 'grid') throw new Error('EDITOR_UNKNOWN_TARGET:' + id);
        if (restore) changed.set(id, row);
        else if (edit.type === 'transform-object') changed.set(id, transformObject(row, edit));
        else if (edit.type === 'transform-grid') changed.set(id, transformGrid(row, edit));
        else throw new Error('EDITOR_INVALID_OPERATION');
      }
      return [...changed.values()];
    },
    transaction(operations, {history = defaultHistory} = {}) {
      assertOpen();
      if (typeof history !== 'boolean') throw new Error('EDITOR_INVALID_HISTORY_OPTION');
      const next = applyOperations(current, operations);
      projections.set(next, next.appearance === current.appearance ? projections.get(current) : {});
      return record(next, history);
    },
    replace(document, {history = defaultHistory} = {}) {
      assertOpen();
      if (typeof history !== 'boolean') throw new Error('EDITOR_INVALID_HISTORY_OPTION');
      const next = snapshotDocument(document);
      if (!next.appearance.layoutView) throw new Error('EDITOR_LAYOUT_REQUIRED');
      if (sameStoredAppearance(next, current)) return record(current, history);
      const retained = sameStoredAppearance(next.appearance, current.appearance)
        ? retainProjectionRows(current.structure, next.structure) : null;
      if (retained) {
        next.structure = retained;
        next.appearance = current.appearance;
      }
      projections.set(next, retained ? projections.get(current) : {});
      return record(next, history);
    },
    undo() {
      assertOpen();
      if (!past.length) return false;
      future.push(current);
      publish(past.pop());
      return true;
    },
    redo() {
      assertOpen();
      if (!future.length) return false;
      past.push(current);
      publish(future.pop());
      return true;
    },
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
