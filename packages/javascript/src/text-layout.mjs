import {autoFrameAxis, frameAnchors, layout} from './element-geometry.mjs';
import {defaultTextWeight} from './default-font.mjs';

// Both text backends measure the same em at the same reference size.
const EM = 64;
const LINE_HEIGHT = 1.25;
let segmenter;

export function graphemes(text) {
  if (/^[\x20-\x7e]*$/.test(text)) return [...text];
  segmenter ??= new Intl.Segmenter(undefined, {granularity: 'grapheme'});
  return Array.from(segmenter.segment(text), part => part.segment);
}

// NBSP, figure space and narrow NBSP keep their neighbours on the same line.
const wordPattern = /[^ \t\u1680\u2000-\u2006\u2008-\u200a\u200b\u205f\u3000]+/gu;

function wordSpans(text) {
  return Array.from(text.matchAll(wordPattern), m => [m.index, m.index + m[0].length]);
}

export function resolveTextPolicy(definition, previous) {
  const size = definition.font?.size ?? 14;
  const weight = definition.font?.weight ?? defaultTextWeight;
  const wrap = definition.wrap ?? 'none';
  const overflow = definition.overflow ?? 'clip';
  const align = definition.align ?? 'center';
  const lineHeight = definition.lineHeight;
  const letterSpacing = definition.letterSpacing ?? 0;
  if (previous?.size === size && previous.weight === weight && previous.wrap === wrap &&
      previous.overflow === overflow && previous.align === align && previous.lineHeight === lineHeight &&
      previous.letterSpacing === letterSpacing) return previous;
  const key = [typeof size === 'object' ? [size.min, size.max] : size, weight, wrap, overflow, align];
  if (lineHeight !== undefined || letterSpacing) key.push(lineHeight, letterSpacing);
  return {size, weight, wrap, overflow, align, lineHeight, letterSpacing, key: JSON.stringify(key)};
}

// A width-fitted line can round one ulp past its frame when converted back to em.
function within(value, limit) {
  return value <= limit || value - limit <= Math.abs(limit) * Number.EPSILON * 8;
}

// Largest prefix that actually fits, including kerning. Probe short runs first
// so a narrow frame with a long paragraph never measures its whole tail per line.
function prefixLength(count, fits) {
  let low = 0, high = 1;
  while (high < count && fits(high)) {
    low = high;
    high = Math.min(count, high * 2);
  }
  if (high === count && fits(high)) return high;
  while (high - low > 1) {
    const mid = low + Math.floor((high - low) / 2);
    if (fits(mid)) low = mid;
    else high = mid;
  }
  return low;
}

export function usesAutoTextFrame(frame, object) {
  return autoFrameAxis(frame?.width, object.width) || autoFrameAxis(frame?.height, object.height);
}

export function layoutTextFrame(text, definition, object, measure, policy) {
  let positioned;
  const rect = layout(definition.frame, object, (width, height) => {
    positioned = textLayout(text, definition, width, height, measure, policy);
    return positioned;
  });
  return {rect, positioned};
}

export function textLayout(text, definition, width, height, measure, policy = resolveTextPolicy(definition)) {
  const {size, weight, wrap, overflow, align, lineHeight, letterSpacing} = policy;
  const [horizontal, vertical] = frameAnchors[align];
  const hardLines = text.split(/\r\n|[\n\r\u2028\u2029]/u);
  const metrics = new Map();
  const referenceSize = typeof size === 'number' ? size : size.max;
  let measuredSize = referenceSize;
  function metric(line, fontSize = referenceSize) {
    if (letterSpacing && measuredSize !== fontSize) {
      // Absolute tracking changes the em-normalized measurement at each fit probe.
      metrics.clear();
      measuredSize = fontSize;
    }
    let m = metrics.get(line);
    if (!m) {
      m = measure(line, weight, letterSpacing ? letterSpacing / fontSize * EM : 0);
      metrics.set(line, m);
    }
    return m;
  }
  function lineWidth(line, fontSize) {
    const m = metric(line, fontSize);
    return Math.max(m.width, m.actualBoundingBoxLeft + m.actualBoundingBoxRight);
  }
  function blockMetrics(lines, fontSize = referenceSize) {
    const advance = lineHeight === undefined ? LINE_HEIGHT * EM : lineHeight / fontSize * EM;
    let ascent = 0, descent = 0, width = 0, inkWidth = 0;
    for (const line of lines) {
      const m = metric(line, fontSize);
      ascent = Math.max(ascent, m.actualBoundingBoxAscent);
      descent = Math.max(descent, m.actualBoundingBoxDescent);
      inkWidth = Math.max(inkWidth, m.actualBoundingBoxLeft + m.actualBoundingBoxRight);
      width = Math.max(width, m.width);
    }
    const inkHeight = ascent + descent + (lines.length - 1) * advance;
    return {ascent, inkWidth, inkHeight, width: Math.max(width, inkWidth),
      height: Math.max(inkHeight, lines.length * advance)};
  }
  const paragraphs = hardLines.map(line => ({line, width: lineWidth(line)}));
  const autoWidth = width === undefined;
  if (autoWidth) {
    let widest = 0;
    for (const paragraph of paragraphs) widest = Math.max(widest, paragraph.width);
    width = widest * size / EM;
  }
  function linesAt(fontSize) {
    if (autoWidth) return hardLines;
    const limit = width / fontSize * EM;
    const lines = [];
    for (const paragraph of paragraphs) {
      if (wrap === 'none' || within(letterSpacing ? lineWidth(paragraph.line, fontSize) : paragraph.width, limit)) {
        lines.push(paragraph.line);
        continue;
      }
      const spans = paragraph.spans ??= wordSpans(paragraph.line);
      if (!spans.length) lines.push('');
      for (let start = 0; start < spans.length;) {
        const slice = count => paragraph.line.slice(spans[start][0], spans[start + count - 1][1]);
        const length = Math.max(1, prefixLength(spans.length - start, n => within(lineWidth(slice(n), fontSize), limit)));
        lines.push(slice(length));
        start += length;
      }
    }
    return lines;
  }

  function fits(fontSize) {
    const block = blockMetrics(linesAt(fontSize), fontSize);
    return within(block.height * fontSize, height * EM) && within(block.width * fontSize, width * EM);
  }

  function largestFit(low, high) {
    if (fits(high)) return high;
    for (let step = 0; step < 24 && high - low > 1 / 256; step++) {
      const middle = (low + high) / 2;
      if (fits(middle)) low = middle;
      else high = middle;
    }
    return low;
  }

  let fontSize;
  if (typeof size === 'number') {
    fontSize = size;
  } else if (lineHeight !== undefined || letterSpacing) {
    // Absolute spacing is independent of font size, so probe the configured range.
    fontSize = largestFit(size.min, size.max);
  } else {
    const {min, max} = size;
    const ceiling = Math.min(max, height / hardLines.length / LINE_HEIGHT);
    const unwrappedBlock = blockMetrics(hardLines);
    const unwrapped = Math.min(ceiling, height * EM / unwrappedBlock.height,
      unwrappedBlock.width ? width * EM / unwrappedBlock.width : Infinity);
    fontSize = Math.max(min, unwrapped);
    if (wrap !== 'none' && ceiling > fontSize && paragraphs.some(paragraph => {
      const spans = paragraph.spans ??= wordSpans(paragraph.line);
      return spans.length > 1 || (spans.length && paragraph.line.length !== spans[0][1] - spans[0][0]);
    })) {
      // A larger size can fit once a paragraph is split across multiple lines.
      fontSize = largestFit(fontSize, ceiling);
    }
  }
  let lines;
  let naturalBlock;
  if (height === undefined) {
    lines = linesAt(fontSize);
    naturalBlock = blockMetrics(lines, fontSize);
    height = naturalBlock.height * fontSize / EM;
  }
  if (!(width > 0 && height > 0 && fontSize > 0)) {
    return {width, height, fontSize, lines: [], inkLeft: 0, inkTop: 0, inkWidth: 0, inkHeight: 0, clipped: true};
  }
  const scale = fontSize / EM;
  const limit = width / scale;
  const advance = lineHeight ?? fontSize * LINE_HEIGHT;
  lines ??= linesAt(fontSize);
  const rowLimit = Math.max(1, Math.floor(height / advance + 1e-10));
  const ellipsis = overflow === 'ellipsis';
  const truncated = ellipsis && lines.length > rowLimit;
  if (truncated) lines = lines.slice(0, rowLimit);
  if (ellipsis) {
    lines = lines.map((line, index) => {
      if (!(truncated && index === lines.length - 1) && within(lineWidth(line, fontSize), limit)) return line;
      if (!within(lineWidth('…', fontSize), limit)) return '';
      const chars = graphemes(line);
      const length = prefixLength(chars.length, n => within(lineWidth(chars.slice(0, n).join('') + '…', fontSize), limit));
      return chars.slice(0, length).join('') + '…';
    });
  }
  const block = !ellipsis && naturalBlock ? naturalBlock : blockMetrics(lines, fontSize);
  const inkWidth = block.inkWidth * scale, inkHeight = block.inkHeight * scale;
  const inkTop = (height - inkHeight) * vertical;
  const baseline = inkTop + block.ascent * scale;
  const positioned = lines.map((line, index) => {
    const m = metric(line, fontSize);
    const lineInkWidth = (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) * scale;
    const x = (width - lineInkWidth) * horizontal + m.actualBoundingBoxLeft * scale;
    const positioned = {text: line, x, y: baseline + advance * index};
    if (letterSpacing) {
      positioned.advanceWidth = m.advanceWidth ?? m.width;
      positioned.spacedWidth = m.width;
    }
    return positioned;
  });
  return {width, height, fontSize, lines: positioned, inkLeft: (width - inkWidth) * horizontal, inkTop, inkWidth, inkHeight,
    clipped: !within(inkWidth, width) || !within(inkHeight, height)};
}
