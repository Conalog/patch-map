import {snapshotDocument, validateStoredDocument} from './snapshot.mjs';
import {cloneSnapshotJSON} from './snapshot-json.mjs';
import {admitStoredStructure, finite} from './structure.mjs';
import {createViewerListenerBoundary, createViewerSignal} from './viewer-signal.mjs';

const historyLimit = 50;

function moveObject(row, {x, y}) {
  if (row.kind !== 'object' || row.placement === null) throw new Error('EDITOR_PLACED_OBJECT_REQUIRED');
  x = finite(x, 'placement.x') || 0;
  y = finite(y, 'placement.y') || 0;
  if (row.placement.x === x && row.placement.y === y) return row;
  return {...row, placement: {...row.placement, x, y}};
}

function setStringMembers(row, memberIds, objects) {
  if (row.kind !== 'connection' || row.attributes?.display !== 'string') throw new Error('EDITOR_STRING_REQUIRED');
  if (!Array.isArray(memberIds) || new Set(memberIds).size !== memberIds.length) {
    throw new Error('EDITOR_INVALID_STRING_MEMBERS');
  }
  for (const id of memberIds) {
    if (!objects.has(id)) throw new Error(`EDITOR_UNKNOWN_ENDPOINT:${id}`);
  }
  if (memberIds.length < 2) return null;
  const links = memberIds.slice(1).map((target, index) => ({source: memberIds[index], target}));
  return {...row, links};
}

function sameEdit(before, after) {
  if (before === after) return true;
  if (after === null) return false;
  if (before.kind === 'object') {
    return before.placement.x === after.placement.x && before.placement.y === after.placement.y;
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
  let endpoints;
  for (const edit of edits) {
    if (edit?.type !== 'move' && edit?.type !== 'set-string-members') throw new Error('EDITOR_INVALID_OPERATION');
    const row = changes.has(edit.id) ? changes.get(edit.id) : rows.get(edit.id);
    if (!row) throw new Error(`EDITOR_UNKNOWN_TARGET:${edit.id}`);
    const next = edit.type === 'move'
      ? moveObject(row, edit)
      : setStringMembers(row, edit.memberIds, endpoints ??= admitStoredStructure(document.structure).objects);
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
  const appearance = removed.size ? removeAppearanceRefs(document.appearance, removed) : document.appearance;
  const next = {...document, structure, appearance};
  // Finite object positions preserve admitted identities and view references.
  // Validate both views when wiring changes can affect the tree projection.
  if ([...changes.keys()].some(id => rows.get(id).kind === 'connection')) validateStoredDocument(next);
  return next;
}

export function createEditorSession(document) {
  let current = snapshotDocument(document);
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
    project = undefined;
    publications.length = 0;
    past.length = 0;
    future.length = 0;
    changes.clear();
    publicListeners.clear();
  }

  function publish(next) {
    const previous = current;
    current = next;
    const state = Object.freeze({revision: ++revision, canUndo: past.length > 0, canRedo: future.length > 0});
    if (!project && !changes.observed) return;
    publications.push({previous, next, state});
    if (publishing) return;
    publishing = true;
    try {
      for (const publication of publications) {
        project?.(publication.previous, publication.next);
        changes.emit(publication.state);
      }
    } finally {
      publications.length = 0;
      publishing = false;
    }
  }

  return {
    get document() { return current; },
    projectWith(listener) { project = listener; },
    close,
    dispose() {
      close();
      current = undefined;
    },
    transaction(operations) {
      assertOpen();
      const next = applyOperations(current, operations);
      if (next === current) return false;
      past.push(current);
      if (past.length > historyLimit) past.shift();
      future.length = 0;
      publish(next);
      return true;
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
    exportDocument({compactAppearance = false} = {}) {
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
