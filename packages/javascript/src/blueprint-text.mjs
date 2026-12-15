import {isTextWeight} from './default-font.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const positive = value => Number.isFinite(value) && value > 0;
const legacyWeightNames = new Map([['lighter', 300], ['normal', 400], ['bold', 700], ['bolder', 700]]);

export function blueprintTextColor(component, standalone = false) {
  return standalone ? component.style?.fill ?? 0 : component.tint ?? 0xffffff;
}

// Alpha.11/12 use 16px when fontSize is omitted or invalid, and only
// interpret numeric fontSize and complete integer autoFont bounds.
export function blueprintText(style = {}, naturalSize = false) {
  const range = style.autoFont;
  const validRange = record(range) && Number.isSafeInteger(range.min) && range.min > 0 &&
    Number.isSafeInteger(range.max) && range.max >= range.min;
  // Pixi's fit probe requires a content frame, so unsized primitives use the minimum.
  const size = validRange ? (naturalSize ? range.min : {min:range.min,max:range.max})
    : positive(style.fontSize) ? style.fontSize : 16;
  const rawWeight = style.fontWeight;
  const weight = typeof rawWeight === 'string' && /^[3-7]00$/.test(rawWeight)
    ? Number(rawWeight) : legacyWeightNames.get(rawWeight) ?? rawWeight;
  const font = isTextWeight(weight) ? {size, weight} : {size};
  const wrap = style.wordWrap === true ? 'word' : 'none';
  const overflow = style.overflow === 'ellipsis' ? 'ellipsis' : 'clip';
  const alpha = Number.isFinite(style.alpha) ? Math.max(0, Math.min(1, style.alpha)) : 1;
  const spacing = {};
  if (positive(style.lineHeight)) spacing.lineHeight = style.lineHeight;
  if (Number.isFinite(style.letterSpacing) && style.letterSpacing >= 0) spacing.letterSpacing = style.letterSpacing;
  return {policy:{font,...spacing,wrap,overflow},alpha};
}
