import {autoFrameAxis, bindingFallback, frameAnchors, layout, resolve} from './element-geometry.mjs';

// Both text backends measure the same em at the same reference size.
const EM = 64;
const LINE_HEIGHT = 1.25;
let segmenter;

function graphemes(text) {
  if (/^[\x20-\x7e]*$/.test(text)) return [...text];
  segmenter ??= new Intl.Segmenter(undefined, {granularity: 'grapheme'});
  return Array.from(segmenter.segment(text), part => part.segment);
}

// NBSP, figure space and narrow NBSP keep their neighbours on the same line.
const wordPattern = /[^ \t\u1680\u2000-\u2006\u2008-\u200a\u200b\u205f\u3000]+/gu;

function breakSpans(text, wrap) {
  if (wrap === 'word') {
    return Array.from(text.matchAll(wordPattern), m => [m.index, m.index + m[0].length]);
  }
  let index = 0;
  return graphemes(text).map(cluster => {
    const start = index;
    index += cluster.length;
    return [start, index];
  });
}

export function resolveTextPolicy(definition, inputs, previous) {
  const {font, wrap: wrapSource, overflow: overflowSource} = definition;
  const override = resolve(font?.size, inputs);
  const size = Number.isFinite(override) && override > 0 ? override : bindingFallback(font?.size) ?? 14;
  const wrapValue = resolve(wrapSource, inputs);
  const wrap = wrapValue === 'none' || wrapValue === 'word' || wrapValue === 'char'
    ? wrapValue : bindingFallback(wrapSource) ?? 'none';
  const overflowValue = resolve(overflowSource, inputs);
  const overflow = overflowValue === 'clip' || overflowValue === 'ellipsis'
    ? overflowValue : bindingFallback(overflowSource) ?? 'clip';
  const fitAlign = definition.fitAlign ?? 'center';
  if (previous?.size === size && previous.wrap === wrap && previous.overflow === overflow) return previous;
  return {size, wrap, overflow, fitAlign,
    key: JSON.stringify([typeof size === 'object' ? [size.min, size.max] : size, wrap, overflow, fitAlign])};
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

export function layoutTextFrame(text, definition, object, inputs, measure, policy) {
  let positioned;
  const rect = layout(definition.frame, object, inputs, (width, height, fraction) => {
    positioned = textLayout(text, definition, width, height, measure, fraction, policy ?? resolveTextPolicy(definition, inputs));
    return positioned;
  });
  return {rect, positioned};
}

export function textLayout(text, definition, width, height, measure, heightFraction = 1, policy = resolveTextPolicy(definition, {})) {
  const {size, wrap, overflow, fitAlign} = policy;
  const align = frameAnchors[fitAlign];
  const hardLines = text.split(/\r\n|[\n\r\u2028\u2029]/u);
  const metrics = new Map();
  function metric(line) {
    let m = metrics.get(line);
    if (!m) {
      m = measure(line);
      metrics.set(line, m);
    }
    return m;
  }
  function lineWidth(line) {
    const m = metric(line);
    return Math.max(m.width, m.actualBoundingBoxLeft + m.actualBoundingBoxRight);
  }
  function blockMetrics(lines) {
    let ascent = 0, descent = 0, width = 0, inkWidth = 0;
    for (const line of lines) {
      const m = metric(line);
      ascent = Math.max(ascent, m.actualBoundingBoxAscent);
      descent = Math.max(descent, m.actualBoundingBoxDescent);
      inkWidth = Math.max(inkWidth, m.actualBoundingBoxLeft + m.actualBoundingBoxRight);
      width = Math.max(width, m.width);
    }
    const inkHeight = ascent + descent + (lines.length - 1) * LINE_HEIGHT * EM;
    return {ascent, inkWidth, inkHeight, width: Math.max(width, inkWidth),
      height: Math.max(inkHeight, lines.length * LINE_HEIGHT * EM)};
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
      if (wrap === 'none' || within(paragraph.width, limit)) {
        lines.push(paragraph.line);
        continue;
      }
      const spans = paragraph.spans ??= breakSpans(paragraph.line, wrap);
      if (!spans.length) lines.push('');
      for (let start = 0; start < spans.length;) {
        const slice = count => paragraph.line.slice(spans[start][0], spans[start + count - 1][1]);
        const length = Math.max(1, prefixLength(spans.length - start, n => within(lineWidth(slice(n)), limit)));
        lines.push(slice(length));
        start += length;
      }
    }
    return lines;
  }

  let fontSize;
  if (typeof size === 'number') {
    fontSize = size;
  } else {
    const min = size === 'contain' ? 0 : size.min;
    const max = size === 'contain' ? Infinity : size.max;
    const ceiling = Math.min(max, height / hardLines.length / LINE_HEIGHT);
    const unwrappedBlock = blockMetrics(hardLines);
    const unwrapped = Math.min(ceiling, height * EM / unwrappedBlock.height,
      unwrappedBlock.width ? width * EM / unwrappedBlock.width : Infinity);
    fontSize = Math.max(min, unwrapped);
    if (wrap !== 'none' && ceiling > fontSize && paragraphs.some(paragraph => {
      const spans = paragraph.spans ??= breakSpans(paragraph.line, wrap);
      return spans.length > 1 || (spans.length && paragraph.line.length !== spans[0][1] - spans[0][0]);
    })) {
      // A larger size can fit once a paragraph is split across multiple lines.
      function fits(size) {
        const block = blockMetrics(linesAt(size));
        return within(block.height * size, height * EM) && within(block.width * size, width * EM);
      }
      if (fits(ceiling)) fontSize = ceiling;
      else {
        let high = ceiling;
        for (let step = 0; step < 24 && high - fontSize > 1 / 256; step++) {
          const middle = fontSize + (high - fontSize) / 2;
          if (fits(middle)) fontSize = middle;
          else high = middle;
        }
      }
    }
  }
  let lines;
  let naturalBlock;
  if (height === undefined) {
    lines = linesAt(fontSize);
    naturalBlock = blockMetrics(lines);
    height = naturalBlock.height * fontSize / EM * heightFraction;
  }
  if (!(width > 0 && height > 0 && fontSize > 0)) {
    return {width, height, fontSize, lines: [], inkLeft: 0, inkTop: 0, inkWidth: 0, inkHeight: 0, clipped: true};
  }
  const scale = fontSize / EM;
  const limit = width / scale;
  const advance = fontSize * LINE_HEIGHT;
  lines ??= linesAt(fontSize);
  const rowLimit = Math.max(1, Math.floor(height / advance + 1e-10));
  const ellipsis = overflow === 'ellipsis';
  const truncated = ellipsis && lines.length > rowLimit;
  if (truncated) lines = lines.slice(0, rowLimit);
  if (ellipsis) {
    lines = lines.map((line, index) => {
      if (!(truncated && index === lines.length - 1) && within(lineWidth(line), limit)) return line;
      if (!within(lineWidth('…'), limit)) return '';
      const chars = graphemes(line);
      const length = prefixLength(chars.length, n => within(lineWidth(chars.slice(0, n).join('') + '…'), limit));
      return chars.slice(0, length).join('') + '…';
    });
  }
  const block = !ellipsis && naturalBlock ? naturalBlock : blockMetrics(lines);
  const inkWidth = block.inkWidth * scale, inkHeight = block.inkHeight * scale;
  const inkTop = (height - inkHeight) * align[1];
  const baseline = inkTop + block.ascent * scale;
  const positioned = lines.map((line, index) => {
    const m = metric(line);
    const lineInkWidth = (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) * scale;
    const x = (width - lineInkWidth) * align[0] + m.actualBoundingBoxLeft * scale;
    return {text: line, x, y: baseline + advance * index};
  });
  return {width, height, fontSize, lines: positioned, inkLeft: (width - inkWidth) * align[0], inkTop, inkWidth, inkHeight,
    clipped: !within(inkWidth, width) || !within(inkHeight, height)};
}
