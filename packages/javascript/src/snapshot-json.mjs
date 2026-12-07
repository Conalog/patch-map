function invalidJSON() {
  throw new TypeError('INVALID_SNAPSHOT_JSON');
}

const objectConstructorSource = Function.prototype.toString.call(Object);
const arrayConstructorSource = Function.prototype.toString.call(Array);

function isJSONPrototype(prototype, array, foreignPrototypes) {
  if (prototype === null) return !array;
  if (prototype === (array ? Array.prototype : Object.prototype)) return true;
  const known = foreignPrototypes.get(prototype);
  if (known !== undefined) return known === array;

  // JSON parsed in an iframe has that realm's built-in prototypes.
  // Read descriptors so class instances and accessors are not treated as JSON.
  const constructor = Object.getOwnPropertyDescriptor(prototype, 'constructor')?.value;
  if (typeof constructor !== 'function' ||
      Object.getOwnPropertyDescriptor(constructor, 'prototype')?.value !== prototype ||
      Function.prototype.toString.call(constructor) !== (array ? arrayConstructorSource : objectConstructorSource)) return false;
  foreignPrototypes.set(prototype, array);
  return true;
}

export function cloneSnapshotJSON(input, {forExport = false, normalization} = {}) {
  return copy(input, new Map(), new WeakMap(), forExport, 'document', normalization);
}

function copy(value, seen, foreignPrototypes, forExport, scope, normalization) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (Number.isFinite(value)) return forExport && value === 0 ? 0 : value;
  if (typeof value !== 'object') invalidJSON();
  const previous = seen.get(value);
  if (previous === null) invalidJSON();
  if (previous !== undefined) return previous;
  const array = Array.isArray(value);
  const prototype = Object.getPrototypeOf(value);
  if (!isJSONPrototype(prototype, array, foreignPrototypes)) {
    if (scope !== 'metadata-value') invalidJSON();
    try { return Date.prototype.toISOString.call(value); }
    catch { invalidJSON(); }
  }

  seen.set(value, null);
  const keys = Reflect.ownKeys(value);
  const count = array ? keys.length - 1 : keys.length;
  if (array && count !== value.length) invalidJSON();
  const result = array ? new Array(count) : {};
  const childScope = scope === 'metadata' || scope === 'metadata-value' ? 'metadata-value' : undefined;
  for (let index = 0; index < count; index++) {
    const key = keys[index];
    if (array && key !== String(index)) invalidJSON();
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !field?.enumerable || !Object.hasOwn(field, 'value')) invalidJSON();
    let child;
    if (!array && field.value === undefined) {
      if (forExport && (!normalization || childScope === 'metadata-value')) continue;
      // A stored override can remove a value before undefined is omitted.
      if (normalization) normalization.needed = true;
    } else {
      // Metadata can normalize dates, so its copies cannot be reused by other
      // fields that reference the same input objects.
      child = scope === 'document' && key === 'metadata'
        ? copy(field.value, new Map(), foreignPrototypes, forExport, 'metadata', normalization)
        : copy(field.value, seen, foreignPrototypes, forExport, childScope, normalization);
    }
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
