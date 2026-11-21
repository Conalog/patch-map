import {frameAnchors} from './element-geometry.mjs';

// Both raster paths fit the visible block, retaining centered individual lines.
export function fittedTextLayout(metrics, width, height, fitAlign = 'center') {
  let inkWidth = 1;
  let ascent = 0;
  let descent = 0;
  for (const m of metrics) {
    inkWidth = Math.max(inkWidth, m.actualBoundingBoxLeft + m.actualBoundingBoxRight);
    ascent = Math.max(ascent, m.actualBoundingBoxAscent);
    descent = Math.max(descent, m.actualBoundingBoxDescent);
  }
  const advance = ascent + descent + 10;
  const inkHeight = Math.max(1, ascent + descent + (metrics.length - 1) * advance);
  const scale = Math.min(width * .96 / inkWidth, height * .96 / inkHeight);
  const [alignX, alignY] = frameAnchors[fitAlign];
  return {scale, ascent, advance,
    // Keep the legacy center arithmetic exactly, including whole-string pixels.
    center: width / 2 + (alignX - .5) * (width - inkWidth * scale),
    top: (height - inkHeight * scale) * alignY};
}
