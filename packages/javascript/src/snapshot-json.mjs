function invalidJSON() {
  throw new TypeError('INVALID_SNAPSHOT_JSON');
}

export function cloneSnapshotJSON(input, {forExport = false} = {}) {
  return copy(input, new Map(), forExport);
}

function copy(value, seen, forExport) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (Number.isFinite(value)) return forExport && value === 0 ? 0 : value;
  if (typeof value !== 'object') invalidJSON();
  const previous = seen.get(value);
  if (previous === null) invalidJSON();
  if (previous !== undefined) return previous;
  const array = Array.isArray(value);
  const prototype = Object.getPrototypeOf(value);
  if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) invalidJSON();

  seen.set(value, null);
  const keys = Reflect.ownKeys(value);
  const count = array ? keys.length - 1 : keys.length;
  if (array && count !== value.length) invalidJSON();
  const result = array ? new Array(count) : {};
  for (let index = 0; index < count; index++) {
    const key = keys[index];
    if (array && key !== String(index)) invalidJSON();
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !field?.enumerable || !Object.hasOwn(field, 'value')) invalidJSON();
    const child = copy(field.value, seen, forExport);
    if (key === '__proto__') {
      Object.defineProperty(result, key, {value: child, enumerable: true, configurable: true, writable: true});
    } else {
      result[key] = child;
    }
  }
  // Retain shared references in the private source. Export copies each
  // occurrence independently, as serialization to plain JSON would.
  if (forExport) seen.delete(value);
  else seen.set(value, result);
  return result;
}
