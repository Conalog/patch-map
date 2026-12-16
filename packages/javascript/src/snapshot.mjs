import {createDocumentCore} from './core.mjs';
import {compactSnapshotAppearance} from './snapshot-appearance.mjs';
import {cloneSnapshotJSON, detachSharedSnapshotValues} from './snapshot-json.mjs';
import {preserveUndefinedOverrides} from './snapshot-overrides.mjs';

export function validateStoredDocument(document, admittedView) {
  const views = ['layoutView', 'treeView'].filter(view => Object.hasOwn(document?.appearance ?? {}, view));
  if (!views.length) throw new TypeError('SNAPSHOT_VIEW_REQUIRED');
  for (const view of views) if (view !== admittedView) createDocumentCore(document, view).dispose();
}

export function copyStoredDocument(document) {
  const undefinedOverrides = [];
  const snapshot = cloneSnapshotJSON(document, {forExport: true, undefinedOverrides});
  if (undefinedOverrides.length) {
    preserveUndefinedOverrides(snapshot);
    for (const [record, field] of undefinedOverrides) delete record[field];
  }
  return snapshot;
}

export function snapshotDocument(document, {compactAppearance = false} = {}) {
  const snapshot = copyStoredDocument(document);
  validateStoredDocument(snapshot);
  if (compactAppearance !== true) return snapshot;
  const compacted = compactSnapshotAppearance(snapshot);
  if (compacted !== snapshot) {
    try {
      validateStoredDocument(compacted);
    } catch {
      return snapshot;
    }
    // Compaction can reuse cached overrides and nested values. Detach only
    // repeated objects in the accepted appearance before returning it.
    detachSharedSnapshotValues(compacted.appearance);
  }
  return compacted;
}
