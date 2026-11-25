const hexColor = /^#[0-9a-f]{6}$/i;

export function readColorPalette(value, path, declared) {
  const colors = new Map();
  if (value === undefined) return colors;
  if (value === null || typeof value !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new TypeError(`INVALID_COLOR_PALETTE:${path}`);
  }
  for (const [key, color] of Object.entries(value)) {
    if (declared && !declared.has(key)) continue;
    if (!key.trim() || typeof color !== 'string' || !hexColor.test(color)) {
      throw new TypeError(`INVALID_PALETTE_COLOR:${path}.${key}`);
    }
    colors.set(key, color);
  }
  return colors;
}
