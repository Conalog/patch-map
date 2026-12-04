import {createDocumentCore} from './core.mjs';
import {compactSnapshotAppearance} from './snapshot-appearance.mjs';
import {cloneSnapshotJSON} from './snapshot-json.mjs';

function validateStoredDocument(document) {
  const views = ['layoutView', 'treeView'].filter(view => Object.hasOwn(document?.appearance ?? {}, view));
  if (!views.length) throw new TypeError('SNAPSHOT_VIEW_REQUIRED');
  for (const view of views) createDocumentCore(document, view);
}

export function snapshotDocument(document, {compactAppearance = false} = {}) {
  const snapshot = cloneSnapshotJSON(document, {forExport: true});
  validateStoredDocument(snapshot);
  if (compactAppearance !== true) return snapshot;
  const compacted = compactSnapshotAppearance(snapshot);
  if (compacted !== snapshot) {
    try {
      validateStoredDocument(compacted);
    } catch {
      return snapshot;
    }
  }
  return compacted;
}
