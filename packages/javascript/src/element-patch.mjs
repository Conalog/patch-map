import {expandInset} from './frame-inset.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const common = ['id', 'frame', 'visible', 'orientation', 'extendHitArea', 'alpha'];
const fields = {
  rect: new Set([...common, 'fill', 'border', 'radius', 'tint']),
  text: new Set([...common, 'text', 'fill', 'font', 'wrap', 'overflow', 'fitAlign']),
  image: new Set([...common, 'asset', 'tint']),
  frame: new Set(['x', 'y', 'width', 'height', 'heightFraction', 'inset', 'anchor']),
  inset: new Set(['top', 'right', 'bottom', 'left']),
  border: new Set(['width', 'color']),
  font: new Set(['size']),
  size: new Set(['min', 'max']),
};

// The authored value is also the reset destination. Element membership stays fixed at runtime.
export function patchElement(current, patch, authored, shape = current.kind) {
  let result = current;
  for (const key of Object.keys(patch)) {
    const value = patch[key];
    if (key === 'kind') throw new Error('ELEMENT_KIND_IMMUTABLE');
    if (!fields[shape]?.has(key) || value === undefined) throw new Error('INVALID_ELEMENT_PATCH');
    if (key === 'id') continue;
    let next = value;
    if (value === null) {
      next = authored[key];
      if (sameElement(current[key], next)) continue;
    } else if (record(value)) {
      let previous = current[key];
      let original = authored[key];
      let changes = value;
      if (key === 'inset') {
        changes = expandInset(value, true);
        if (typeof previous === 'number') previous = expandInset(previous);
        if (typeof original === 'number') original = expandInset(original);
      }
      next = patchElement(record(previous) ? previous : {}, changes, record(original) ? original : {}, key);
    }
    if (Object.is(current[key], next)) continue;
    if (result === current) result = {...current};
    if (next === undefined) delete result[key];
    else result[key] = next;
  }
  return result;
}

export function sameElement(left, right) {
  if (Object.is(left, right)) return true;
  if (!record(left) || !record(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key =>
    Object.hasOwn(right, key) && sameElement(left[key], right[key]));
}
