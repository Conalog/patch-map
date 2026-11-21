// V1 documents authored before inset became the only spacing field may carry both.
// Fold after definition overrides, so a partial override still replaces the original side.
export function normalizeFrameInset(frame) {
  if (!frame || frame.margin === undefined) return frame;
  const {margin, inset = 0, ...rest} = frame;
  // The old admission check also accepted a scalar margin identical to inset.
  // Its sides were undefined in layout, so it contributed zero.
  if (typeof margin === 'number' && margin === inset && Number.isFinite(inset) && inset >= 0)
    return {...rest, inset};
  const box = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if ((!Number.isFinite(inset) && !(box(inset) && Object.values(inset).every(Number.isFinite))) ||
      !box(margin) || !Object.values(margin).every(value => Number.isFinite(value) && value >= 0)) {
    throw new Error('INVALID_ELEMENT_INSETS');
  }
  const sides = {};
  for (const side of ['top', 'right', 'bottom', 'left']) {
    sides[side] = (typeof inset === 'number' ? inset : inset[side] ?? 0) + (margin[side] ?? 0);
    if (!Number.isFinite(sides[side])) throw new Error('INVALID_ELEMENT_INSETS');
  }
  return {...rest, inset: sides};
}
