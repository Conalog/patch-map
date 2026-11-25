import {frameAnchors} from './element-geometry.mjs';
import {expandInset} from './frame-inset.mjs';
import {
  addConversionDecimals, isConversionNumber, multiplyConversionDecimals,
  roundConversionNumber, roundConversionPercentage,
} from './conversion-precision.mjs';

const sides = ['top', 'right', 'bottom', 'left'];

export class BlueprintPercentage {
  constructor(value) { this.value = value; }
}

export function blueprintRotation(attrs = {}) {
  return attrs.angle ?? (attrs.rotation ?? 0) * 180 / Math.PI;
}

export function hasBlueprintScale(attrs) {
  return (attrs?.scaleX ?? 1) !== 1 || (attrs?.scaleY ?? 1) !== 1;
}

function normalizeNumber(value) { return isConversionNumber(value) ? roundConversionNumber(value) : value; }

function compactInset(input) {
  const inset = expandInset(input);
  const stored = {};
  for (const side of sides) {
    if (inset[side] !== undefined) stored[side] = normalizeNumber(inset[side]);
  }

  const {top, right, bottom, left} = stored;
  const symmetricX = Number.isFinite(left) && left === right;
  const symmetricY = Number.isFinite(top) && top === bottom;
  if (symmetricX && symmetricY && left === top) return left;
  if (symmetricX) {
    delete stored.left;
    delete stored.right;
    stored.x = left;
  }
  if (symmetricY) {
    delete stored.top;
    delete stored.bottom;
    stored.y = top;
  }
  return stored;
}

export function normalizeBlueprintFrame(base, override) {
  const frame = {...base, ...override};
  const stored = {};
  for (const key of ['x', 'y', 'anchor', 'width', 'height', 'inset', 'heightFraction']) {
    const value = frame[key];
    if (value === undefined) continue;
    if ((key === 'width' || key === 'height') && value instanceof BlueprintPercentage) {
      stored[key] = roundConversionPercentage(value.value);
    } else if ((key === 'width' || key === 'height') && typeof value === 'string' && /^\d+(?:\.\d+)?%$/.test(value)) {
      stored[key] = roundConversionPercentage(value.slice(0,-1));
    } else if (key === 'inset' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
      stored[key] = compactInset(value);
    } else {
      stored[key] = normalizeNumber(value);
    }
  }
  return stored;
}

function centeredOffset(offset, start, end) {
  return addConversionDecimals(offset, multiplyConversionDecimals(addConversionDecimals(end, -start), .5));
}

// Pixi sizes bars and icons in the padded box, then applies margin only to anchored
// edges. Text also uses all margins for fitting, but still centers on the padded box.
export function blueprintFrame(type, placement, padding, margin, attrs = {}, size, backgroundInset = 0) {
  const anchor = placement ?? (type === 'bar' ? 'bottom' : 'center');
  if (!Object.hasOwn(frameAnchors, anchor)) throw new Error(`Unsupported blueprint placement: ${anchor}`);
  const [ax, ay] = frameAnchors[anchor];
  let x = attrs.x ?? 0, y = attrs.y ?? 0;
  if (type === 'background') return {x, y, ...size, inset: backgroundInset};
  if (type === 'text') {
    const inset = Object.fromEntries(sides.map(side => [side, addConversionDecimals(padding[side], margin[side])]));
    if (ax === .5) x = centeredOffset(x, margin.left, margin.right);
    if (ay === .5) y = centeredOffset(y, margin.top, margin.bottom);
    return {x, y, anchor, ...size, inset};
  }
  if (anchor !== 'none') {
    x = addConversionDecimals(x, ax === 0 ? margin.left : ax === 1 ? -margin.right : 0);
    y = addConversionDecimals(y, ay === 0 ? margin.top : ay === 1 ? -margin.bottom : 0);
  }
  return {x, y, anchor, ...size, inset: padding};
}
