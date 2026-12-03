const hexColor = /^#[0-9a-f]{6}$/i;
const shortHexColor = /^#[0-9a-f]{3}$/i;
function isGroup(value) {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function isImageTint(value) {
  return typeof value === 'string' ? hexColor.test(value) || shortHexColor.test(value)
    : Number.isInteger(value) && value >= 0 && value <= 0xffffff;
}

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

export function resolveColorToken(colors, reference, path) {
  if (!isGroup(reference) || !Object.prototype.propertyIsEnumerable.call(reference, 'token')) {
    throw new Error(`INVALID_COLOR_TOKEN:${path}`);
  }
  for (const key in reference) {
    if (key !== 'token' && Object.hasOwn(reference, key)) throw new Error(`INVALID_COLOR_TOKEN:${path}`);
  }
  const token = reference.token;
  if (typeof token !== 'string' || token.length === 0) throw new Error(`INVALID_COLOR_TOKEN:${path}`);
  const color = colors.get(token);
  if (color === undefined) throw new Error(`UNKNOWN_COLOR_TOKEN:${path}:${token}`);
  return color;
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
