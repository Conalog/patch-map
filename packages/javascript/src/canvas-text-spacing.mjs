import {graphemes} from './text-layout.mjs';

// Canvas text is centered at the advance midpoint. Older contexts lack native
// tracking, so measure and draw the same grapheme positions on that path.
export function trackedGlyphs(context, text, spacing) {
  let width = 0, left = Infinity, right = -Infinity, ascent = 0, descent = 0;
  const glyphs = graphemes(text).map(glyph => {
    const metrics = context.measureText(glyph);
    const x = width + metrics.width / 2;
    width += metrics.width + spacing;
    left = Math.min(left, x - metrics.actualBoundingBoxLeft);
    right = Math.max(right, x + metrics.actualBoundingBoxRight);
    ascent = Math.max(ascent, metrics.actualBoundingBoxAscent);
    descent = Math.max(descent, metrics.actualBoundingBoxDescent);
    return {glyph, x};
  });
  width = Math.max(0, width - spacing);
  return {glyphs, width, actualBoundingBoxLeft: glyphs.length ? width / 2 - left : 0,
    actualBoundingBoxRight: glyphs.length ? right - width / 2 : 0,
    actualBoundingBoxAscent: ascent, actualBoundingBoxDescent: descent};
}
