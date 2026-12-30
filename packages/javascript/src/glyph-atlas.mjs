import * as THREE from 'three';
import {textFont} from './default-font.mjs';

// A viewer owns one immutable page. New values only measure text and change quads.
// Keep both weights on the same texture so interleaved labels share draw runs.
const WEIGHTS = [400, 600];
const PAGE_SIZE = 512;
const PAGE_HEIGHT = PAGE_SIZE * WEIGHTS.length;
const PADDING = 8;
const CHARACTERS = '0123456789.+-% WkVAhm°C/';
const SUPPORTED = new Set(CHARACTERS);
const ADJACENT_PUNCTUATION = /[.+%/-]{2}/;

function useFont(context, weight) {
  context.font = textFont(weight);
  context.textAlign = 'left';
  context.textBaseline = 'alphabetic';
}

export function createGlyphAtlas() {
  let canvas = null;
  let context = null;
  let texture = null;
  const fonts = new Map();
  let closed = false;
  let unavailable = false;

  function prepare() {
    if (texture) return true;
    if (closed || unavailable) return false;
    canvas = document.createElement('canvas');
    canvas.width = PAGE_SIZE;
    canvas.height = PAGE_HEIGHT;
    context = canvas.getContext('2d');
    if (!context) {
      unavailable = true;
      canvas.width = canvas.height = 0;
      canvas = null;
      return false;
    }
    context.fillStyle = '#ffffff';
    for (const [index, weight] of WEIGHTS.entries()) {
      const glyphs = drawWeight(weight, index * PAGE_SIZE);
      if (!glyphs) {
        unavailable = true;
        release();
        return false;
      }
      fonts.set(weight, glyphs);
    }
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return true;
  }

  function drawWeight(weight, offset) {
    let x = 0;
    let y = offset;
    let rowHeight = 0;
    useFont(context, weight);
    const density = 1.5;
    const glyphs = new Map();
    // Leave a guard beyond the sampled quad for trilinear mip footprints.
    const guard = 8;
    const padding = PADDING + guard;
    for (const character of CHARACTERS) {
      const metrics = context.measureText(character);
      const left = Math.floor(-metrics.actualBoundingBoxLeft * density) - padding;
      const top = Math.floor(-metrics.actualBoundingBoxAscent * density) - padding;
      const width = Math.ceil(metrics.actualBoundingBoxRight * density) + padding - left;
      const height = Math.ceil(metrics.actualBoundingBoxDescent * density) + padding - top;
      if (x + width > PAGE_SIZE) {
        x = 0;
        y += rowHeight;
        rowHeight = 0;
      }
      if (y + height > offset + PAGE_SIZE || !Number.isFinite(width + height)) return null;
      const ink = character !== ' ';
      if (ink) {
        context.setTransform(density, 0, 0, density, 0, 0);
        context.fillText(character, (x - left) / density, (y - top) / density);
        context.resetTransform();
      }
      glyphs.set(character, {
        x: x + guard, y: y + guard, left: (left + guard) / density, top: (top + guard) / density,
        width: (width - 2 * guard) / density, height: (height - 2 * guard) / density,
        ink, advance: metrics.width,
      });
      x += width;
      rowHeight = Math.max(rowHeight, height);
    }
    return {glyphs, density, pairs: new Map()};
  }

  function release() {
    texture?.dispose();
    texture = null;
    fonts.clear();
    context = null;
    if (canvas) canvas.width = canvas.height = 0;
    canvas = null;
  }

  function layout(positioned, frameWidth, frameHeight, width, height, letterSpacing, weight) {
    if (closed || !WEIGHTS.includes(weight) || positioned.clipped || !positioned.lines.length ||
        !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return null;
    let characters = positioned.lines.length - 1;
    let numeric = false;
    for (const {text} of positioned.lines) {
      // Fira Code can join punctuation without changing its total advance.
      if (ADJACENT_PUNCTUATION.test(text)) return null;
      for (const character of text) {
        if (++characters > 32 || !SUPPORTED.has(character)) return null;
        numeric ||= character >= '0' && character <= '9';
      }
    }
    if (!numeric || !prepare()) return null;
    const font = fonts.get(weight);
    useFont(context, weight);
    context.textAlign = 'center';
    const spacing = letterSpacing ? letterSpacing / positioned.fontSize * 64 : 0;
    const scale = positioned.fontSize / 64 * width / frameWidth;
    const scaleY = positioned.fontSize / 64 * height / frameHeight;
    const result = [];
    for (const positionedLine of positioned.lines) {
      const line = positionedLine.text;
      const m = context.measureText(line);
      const spacedWidth = spacing ? m.width + Math.max(0, line.length - 1) * spacing : m.width;
      if (spacing && Math.abs(spacedWidth - positionedLine.spacedWidth) > 1 / 64) return null;
      const center = positionedLine.x * width / frameWidth;
      const origin = center - (positionedLine.advanceWidth ?? m.width) * scale / 2;
      const baseline = positionedLine.y * height / frameHeight;
      let pen = 0;
      let previous = '';
      for (const character of line) {
        const glyph = font.glyphs.get(character);
        if (previous) {
          const pair = previous + character;
          let adjustment = font.pairs.get(pair);
          if (adjustment === undefined) {
            adjustment = context.measureText(pair).width - font.glyphs.get(previous).advance - glyph.advance;
            font.pairs.set(pair, adjustment);
          }
          pen += adjustment + spacing;
        }
        if (glyph.ink) {
          const left = origin + (pen + glyph.left) * scale;
          const top = baseline + glyph.top * scaleY;
          const right = left + glyph.width * scale;
          const bottom = top + glyph.height * scaleY;
          const clippedLeft = Math.max(0, left);
          const clippedTop = Math.max(0, top);
          const clippedRight = Math.min(width, right);
          const clippedBottom = Math.min(height, bottom);
          if (clippedRight > clippedLeft && clippedBottom > clippedTop) {
            result.push({
              x: (clippedLeft + clippedRight) / (2 * width),
              y: (clippedTop + clippedBottom) / (2 * height),
              width: (clippedRight - clippedLeft) / width,
              height: (clippedBottom - clippedTop) / height,
              u: (glyph.x + (clippedLeft - left) / scale * font.density) / PAGE_SIZE,
              v: 1 - (glyph.y + (clippedBottom - top) / scaleY * font.density) / PAGE_HEIGHT,
              du: (clippedRight - clippedLeft) / scale * font.density / PAGE_SIZE,
              dv: (clippedBottom - clippedTop) / scaleY * font.density / PAGE_HEIGHT,
            });
          }
        }
        pen += glyph.advance;
        previous = character;
      }
      // Contextual shaping/ligatures beyond pair kerning use the full Canvas path.
      if (Math.abs(pen - spacedWidth) > 1 / 64) return null;
    }
    return {glyphs: result, rasterScale: Math.max(scale, scaleY)};
  }

  return {
    layout,
    get texture() { return texture; },
    dispose() {
      closed = true;
      release();
    },
  };
}
