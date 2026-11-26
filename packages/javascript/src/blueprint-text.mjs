const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const positive = value => Number.isFinite(value) && value > 0;

export function blueprintTextColor(component, standalone = false) {
  return standalone ? component.style?.fill ?? 0 : component.tint ?? 0xffffff;
}

// Alpha.11/12 use 16px when fontSize is omitted or invalid, and only
// interpret numeric fontSize and complete integer autoFont bounds.
export function blueprintText(style = {}, naturalSize = false, collectDiagnostics = true) {
  const range = style.autoFont;
  const validRange = record(range) && Number.isSafeInteger(range.min) && range.min > 0 &&
    Number.isSafeInteger(range.max) && range.max >= range.min;
  // Pixi's fit probe requires a content frame, so unsized primitives use the minimum.
  const size = validRange ? (naturalSize ? range.min : {min:range.min,max:range.max})
    : positive(style.fontSize) ? style.fontSize : 16;
  const wrap = style.wordWrap === true ? (style.breakWords === true ? 'char' : 'word') : 'none';
  const overflow = style.overflow === 'ellipsis' ? 'ellipsis' : 'clip';
  const alpha = Number.isFinite(style.alpha) ? Math.max(0, Math.min(1, style.alpha)) : 1;
  const losses = collectDiagnostics ? [] : undefined;
  if (losses) {
    const loss = (field, reason) => losses.push({field, reason});
    if (!validRange && range !== undefined)
      loss('autoFont','Invalid alpha autoFont bounds were ignored; both positive integer bounds are required');
    if (!validRange && style.fontSize !== undefined && !positive(style.fontSize))
      loss('fontSize','Invalid alpha fontSize uses its 16px parser fallback');
    if (style.overflow !== 'hidden' && style.overflow !== 'ellipsis')
      loss('overflow','Alpha visible overflow is clipped to the v1 text frame');
    if (style.wordWrap === true && style.wordWrapWidth !== undefined && style.wordWrapWidth !== 'auto')
      loss('wordWrapWidth','V1 wraps at its frame width; a separate alpha wrap width is not preserved');
    if (wrap === 'char') loss('breakWords','V1 char wrapping may break at any grapheme; alpha breakWords only splits overflowing words');
    if (style.alpha !== undefined && !Number.isFinite(style.alpha)) loss('alpha','Invalid text style alpha was ignored');
    for (const field of ['fontFamily','fontWeight','fontStyle','lineHeight','letterSpacing','align','whiteSpace','leading',
      'stroke','strokeWidth','dropShadow','padding','trim','textBaseline','fontVariant','tagStyles','filters']) {
      if (style[field] !== undefined) loss(field,`Authored ${field} is not represented by the v1 text policy`);
    }
    loss('metrics','Alpha semantic font metrics and line-breaking decisions can differ from v1 browser text measurement');
  }

  return {policy:{font:{size},wrap,overflow},alpha,losses};
}
