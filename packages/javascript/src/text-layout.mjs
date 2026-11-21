import {frameAnchors} from './element-geometry.mjs';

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

export function effectiveTextSize(element) {
  return element.font?.size ?? (element.fit === 'contain' ? 'contain' : 14);
}

export function usesTextLayout(element) {
  const size = element.font?.size;
  return (size !== undefined && size !== 'contain') ||
    (element.wrap !== undefined && element.wrap !== 'none') || element.overflow === 'ellipsis';
}

export function usesTextFrame(element) {
  return element.font !== undefined || element.fit === 'contain' || usesTextLayout(element);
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

export function textLayout(text, definition, width, height, measure) {
  const size = effectiveTextSize(definition);
  const align = frameAnchors[definition.fitAlign ?? 'center'];
  const wrap = definition.wrap ?? 'none';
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
  const paragraphs = hardLines.map(line => ({line, width: lineWidth(line)}));
  function linesAt(fontSize) {
    const limit = width / fontSize * EM;
    const lines = [];
    for (const paragraph of paragraphs) {
      if (wrap === 'none' || paragraph.width <= limit) {
        lines.push(paragraph.line);
        continue;
      }
      const spans = paragraph.spans ??= breakSpans(paragraph.line, wrap);
      if (!spans.length) lines.push('');
      for (let start = 0; start < spans.length;) {
        const slice = count => paragraph.line.slice(spans[start][0], spans[start + count - 1][1]);
        const length = Math.max(1, prefixLength(spans.length - start, n => lineWidth(slice(n)) <= limit));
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
    let widest = 0;
    for (const paragraph of paragraphs) widest = Math.max(widest, paragraph.width);
    const unwrapped = widest ? Math.min(ceiling, width / widest * EM) : ceiling;
    fontSize = Math.max(min, unwrapped);
    if (wrap !== 'none' && ceiling > fontSize && paragraphs.some(paragraph => {
      const spans = paragraph.spans ??= breakSpans(paragraph.line, wrap);
      return spans.length > 1 || (spans.length && paragraph.line.length !== spans[0][1] - spans[0][0]);
    })) {
      // A larger size can fit once a paragraph is split across multiple lines.
      function fits(size) {
        const lines = linesAt(size);
        return lines.length * LINE_HEIGHT * size <= height &&
          lines.every(line => lineWidth(line) * size / EM <= width);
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
  if (!(width > 0 && height > 0 && fontSize > 0)) return {fontSize, lines: [], clipped: true};
  const scale = fontSize / EM;
  const limit = width / scale;
  const advance = fontSize * LINE_HEIGHT;
  let lines = linesAt(fontSize);
  const rowLimit = Math.max(1, Math.floor(height / advance + 1e-10));
  const ellipsis = definition.overflow === 'ellipsis';
  const truncated = ellipsis && lines.length > rowLimit;
  if (truncated) lines = lines.slice(0, rowLimit);
  if (ellipsis) {
    lines = lines.map((line, index) => {
      if (!(truncated && index === lines.length - 1) && lineWidth(line) <= limit) return line;
      if (lineWidth('…') > limit) return '';
      const chars = graphemes(line);
      const length = prefixLength(chars.length, n => lineWidth(chars.slice(0, n).join('') + '…') <= limit);
      return chars.slice(0, length).join('') + '…';
    });
  }
  let ascent = 0, descent = 0, inkWidth = 0;
  for (const line of lines) {
    const m = metric(line);
    ascent = Math.max(ascent, m.actualBoundingBoxAscent * scale);
    descent = Math.max(descent, m.actualBoundingBoxDescent * scale);
    inkWidth = Math.max(inkWidth, (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) * scale);
  }
  const inkHeight = ascent + descent + advance * (lines.length - 1);
  const center = (width - inkWidth) * align[0] + inkWidth / 2;
  const baseline = Math.max(0, height - inkHeight) * align[1] + ascent;
  const positioned = lines.map((line, index) => {
    const m = metric(line);
    return {text: line, x: center + (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) * scale / 2,
      y: baseline + advance * index};
  });
  return {fontSize, lines: positioned, clipped: inkWidth > width || inkHeight > height};
}
