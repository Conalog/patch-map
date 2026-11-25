const hexColor = /^#[0-9a-f]{6}$/i;
const isGroup = value => value !== null && typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

export function readColorPalette(value, path, declared) {
  const colors = new Map();
  if (value === undefined) return colors;
  if (!isGroup(value)) throw new TypeError(`INVALID_COLOR_PALETTE:${path}`);
  const ancestors = new Set();
  function visit(group, prefix) {
    if (ancestors.has(group)) throw new TypeError(`INVALID_COLOR_PALETTE:${path}.${prefix}`);
    ancestors.add(group);
    for (const [name, value] of Object.entries(group)) {
      const key = prefix ? `${prefix}.${name}` : name;
      if (!name.trim() || name.includes('.')) throw new TypeError(`INVALID_PALETTE_KEY:${path}.${key}`);
      if (isGroup(value) && !declared?.has(key)) {
        visit(value, key);
        continue;
      }
      if (declared && !declared.has(key)) continue;
      if (typeof value !== 'string' || !hexColor.test(value)) {
        throw new TypeError(`INVALID_PALETTE_COLOR:${path}.${key}`);
      }
      colors.set(key, value);
    }
    ancestors.delete(group);
  }
  visit(value, '');
  return colors;
}

export function writeColorPalette(colors) {
  const palette = {};
  const set = (group, name, value) =>
    Object.defineProperty(group, name, {value, enumerable:true, writable:true, configurable:true});
  for (const [key, color] of colors) {
    const names = key.split('.');
    const name = names.pop();
    let group = palette;
    for (const parent of names) {
      if (!Object.hasOwn(group, parent)) set(group, parent, {});
      group = group[parent];
    }
    set(group, name, color);
  }
  return palette;
}
