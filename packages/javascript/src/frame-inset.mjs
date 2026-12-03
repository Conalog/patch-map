export function expandInset(inset, allowAxisReset = false) {
  if (typeof inset === 'number') return {top: inset, right: inset, bottom: inset, left: inset};
  const hasX = Object.hasOwn(inset, 'x');
  const hasY = Object.hasOwn(inset, 'y');
  if (!hasX && !hasY) return inset;

  const {x, y, ...sides} = inset;
  const valid = value => Number.isFinite(value) || (allowAxisReset && value === null);
  if ((hasX && !valid(x)) || (hasY && !valid(y))) throw new Error('INVALID_ELEMENT_INSETS');
  if (hasX) {
    if (!Object.hasOwn(sides, 'left')) sides.left = x;
    if (!Object.hasOwn(sides, 'right')) sides.right = x;
  }
  if (hasY) {
    if (!Object.hasOwn(sides, 'top')) sides.top = y;
    if (!Object.hasOwn(sides, 'bottom')) sides.bottom = y;
  }
  return sides;
}

export function normalizeFrameInset(frame) {
  const inset = frame?.inset;
  if (inset === null || typeof inset !== 'object' || Array.isArray(inset)) return frame;
  const expanded = expandInset(inset);
  return expanded === inset ? frame : {...frame, inset: expanded};
}
