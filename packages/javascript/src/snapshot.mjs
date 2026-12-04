import {createDocumentCore} from './core.mjs';
import {compactSnapshotAppearance} from './snapshot-appearance.mjs';

export {readSnapshotDefinitionSharing} from './snapshot-sharing.mjs';

function invalidJSON() {
  throw new TypeError('INVALID_SNAPSHOT_JSON');
}

function checkJSON(value, ancestors) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string' || Number.isFinite(value)) return;
  if (typeof value !== 'object' || ancestors.has(value)) invalidJSON();
  const array = Array.isArray(value);
  const prototype = Object.getPrototypeOf(value);
  if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) invalidJSON();

  ancestors.add(value);
  const fields = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(fields);
  if (array && keys.length !== value.length + 1) invalidJSON();
  for (const key of keys) {
    if (array && key === 'length') continue;
    const field = fields[key];
    if (typeof key !== 'string' || !field.enumerable || !Object.hasOwn(field, 'value')) invalidJSON();
    if (array && (String(Number(key)) !== key || !Number.isInteger(Number(key)) || Number(key) < 0 || Number(key) >= value.length)) invalidJSON();
    checkJSON(field.value, ancestors);
  }
  ancestors.delete(value);
}

function validateStoredDocument(document) {
  const views = ['layoutView', 'treeView'].filter(view => Object.hasOwn(document?.appearance ?? {}, view));
  if (!views.length) throw new TypeError('SNAPSHOT_VIEW_REQUIRED');
  for (const view of views) createDocumentCore(document, view);
}

export function snapshotDocument(document, {compactAppearance = false} = {}) {
  checkJSON(document, new Set());
  const snapshot = JSON.parse(JSON.stringify(document));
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
