const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const positive = value => Number.isFinite(value) && value > 0;

// Alpha.11/12 interpret only numeric fontSize and complete integer autoFont
// bounds. V1's omitted legacy size keeps the importer's contain behavior.
export function blueprintText(style = {}, override = {}) {
  const losses = [];
  const loss = (field, reason) => losses.push({field, reason});
  let size = 'contain';
  const range = style.autoFont;
  const validRange = record(range) && Number.isSafeInteger(range.min) && range.min > 0 &&
    Number.isSafeInteger(range.max) && range.max >= range.min;
  if (validRange) size = {min:range.min,max:range.max};
  else {
    if (range !== undefined) loss('autoFont','Invalid alpha autoFont bounds were ignored; both positive integer bounds are required');
    if (positive(style.fontSize)) size = style.fontSize;
    else if (style.fontSize !== undefined) {
      size = 16;
      loss('fontSize','Invalid alpha fontSize uses its 16px parser fallback');
    } else if (override.font === undefined) {
      loss('fontSize','Omitted legacy size retains contain import compatibility instead of alpha’s 16px parser default');
    }
  }
  let wrap = style.wordWrap === true ? (style.breakWords === true ? 'char' : 'word') : 'none';
  let overflow = style.overflow === 'ellipsis' ? 'ellipsis' : 'clip';
  if (override.overflow === undefined && style.overflow !== 'hidden' && style.overflow !== 'ellipsis') {
    loss('overflow','Alpha visible overflow is clipped to the v1 text frame');
  }
  if (style.wordWrap === true && style.wordWrapWidth !== undefined && style.wordWrapWidth !== 'auto') {
    loss('wordWrapWidth','V1 wraps at its frame width; a separate alpha wrap width is not preserved');
  }
  if (wrap === 'char') loss('breakWords','V1 char wrapping may break at any grapheme; alpha breakWords only splits overflowing words');
  for (const field of ['fontFamily','fontWeight','fontStyle','lineHeight','letterSpacing','align','whiteSpace','leading',
    'stroke','strokeWidth','dropShadow','padding','trim','textBaseline','fontVariant','tagStyles','filters']) {
    if (style[field] !== undefined) loss(field,`Authored ${field} is not represented by the v1 text policy`);
  }
  loss('metrics','Alpha semantic font metrics and line-breaking decisions can differ from v1 browser text measurement');

  if (override.font !== undefined) {
    const requested = override.font?.size;
    if (requested !== 'contain' && !positive(requested) &&
        !(record(requested) && positive(requested.min) && positive(requested.max) && requested.max >= requested.min)) {
      throw new TypeError('Invalid componentStyle font.size');
    }
    size = record(requested) ? {min:requested.min,max:requested.max} : requested;
  }
  if (override.wrap !== undefined) {
    if (!['none','word','char'].includes(override.wrap)) throw new TypeError('Invalid componentStyle wrap');
    wrap = override.wrap;
  }
  if (override.overflow !== undefined) {
    if (!['clip','ellipsis'].includes(override.overflow)) throw new TypeError('Invalid componentStyle overflow');
    overflow = override.overflow;
  }
  return {policy:{font:{size},wrap,overflow},losses};
}
