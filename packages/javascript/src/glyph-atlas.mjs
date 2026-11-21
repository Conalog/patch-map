import * as THREE from 'three';
import {fittedTextLayout} from './fitted-text.mjs';

// A viewer owns one immutable page. New values only measure text and change quads.
const PAGE_SIZE = 512;
const PADDING = 8;
const CHARACTERS = '0123456789.+-% WkVAhm°C/';
const FITTED_CHARACTERS = '0123456789.+-% Wk';
const SUPPORTED = [new Set(CHARACTERS), new Set(FITTED_CHARACTERS)];

function useFont(context, fitted) {
  context.font = `600 ${fitted ? 64 : 28}px sans-serif`;
  context.textAlign = 'left';
  context.textBaseline = fitted ? 'alphabetic' : 'middle';
}

export function createGlyphAtlas() {
  let canvas = null;
  let context = null;
  let texture = null;
  let fonts = null;
  let closed = false;
  let unavailable = false;

  function prepare() {
    if (texture) return true;
    if (closed || unavailable) return false;
    canvas = document.createElement('canvas');
    canvas.width = canvas.height = PAGE_SIZE;
    context = canvas.getContext('2d');
    if (!context) {
      unavailable = true;
      canvas.width = canvas.height = 0;
      canvas = null;
      return false;
    }
    context.fillStyle = '#ffffff';
    fonts = [];
    let x = 0;
    let y = 0;
    let rowHeight = 0;
    for (const fitted of [false, true]) {
      useFont(context, fitted);
      const density = fitted ? 1.5 : 1;
      const glyphs = new Map();
      // Leave a guard beyond the sampled quad for trilinear mip footprints.
      const guard = fitted ? 8 : 4;
      const padding = PADDING + guard;
      for (const character of fitted ? FITTED_CHARACTERS : CHARACTERS) {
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
        if (y + height > PAGE_SIZE || !Number.isFinite(width + height)) {
          unavailable = true;
          release();
          return false;
        }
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
      fonts.push({glyphs, density, pairs: new Map()});
    }
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return true;
  }

  function release() {
    texture?.dispose();
    texture = null;
    fonts = null;
    context = null;
    if (canvas) canvas.width = canvas.height = 0;
    canvas = null;
  }

  function layout(text, fit, width = 256, height = 128, fitAlign = 'center', positioned) {
    if (closed || typeof text !== 'string' || text.length > 32 ||
        !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return null;
    const fitted = Boolean(fit);
    const supported = SUPPORTED[fitted ? 1 : 0];
    let newlineCount = 0;
    for (const character of text) {
      if (character === '\n') newlineCount++;
      else if (!supported.has(character)) return null;
    }
    if ((!positioned && newlineCount > 1) || !/[0-9]/.test(text) || !prepare()) return null;
    const font = fonts[fitted ? 1 : 0];
    useFont(context, fitted);
    context.textAlign = 'center';
    const lines = text.split('\n');
    const metrics = lines.map(line => context.measureText(line));
    let scale = 1;
    let ascent = 0;
    let advance = 32;
    let firstBaseline = 64 - (lines.length - 1) * 16;
    let blockCenter = 128;
    let scaleY;
    if (positioned) {
      scale = positioned.layout.fontSize / 64 * width / positioned.width;
      scaleY = positioned.layout.fontSize / 64 * height / positioned.height;
    } else if (fitted) {
      const fittedLayout = fittedTextLayout(metrics, width, height, fitAlign);
      ({scale, ascent, advance} = fittedLayout);
      blockCenter = fittedLayout.center;
      firstBaseline = fittedLayout.top + ascent * scale;
    } else if (metrics.some(m => m.width > 248)) {
      // Canvas fillText(maxWidth) may choose a condensed face or compress glyphs.
      return null;
    }
    scaleY ??= scale;
    const result = [];
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const line = lines[lineIndex];
      const m = metrics[lineIndex];
      const center = positioned ? positioned.layout.lines[lineIndex].x * width / positioned.width
        : fitted ? blockCenter + (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) * scale / 2 : 128;
      const origin = center - m.width * scale / 2;
      const baseline = positioned ? positioned.layout.lines[lineIndex].y * height / positioned.height
        : firstBaseline + lineIndex * advance * scale;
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
          pen += adjustment;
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
              v: 1 - (glyph.y + (clippedBottom - top) / scaleY * font.density) / PAGE_SIZE,
              du: (clippedRight - clippedLeft) / scale * font.density / PAGE_SIZE,
              dv: (clippedBottom - clippedTop) / scaleY * font.density / PAGE_SIZE,
            });
          }
        }
        pen += glyph.advance;
        previous = character;
      }
      // Contextual shaping/ligatures beyond pair kerning use the full Canvas path.
      if (Math.abs(pen - m.width) > 1 / 64) return null;
    }
    return {glyphs: result, rasterScale: Math.max(scale, scaleY)};
  }

  return {
    layout,
    layoutPositioned(positioned, width, height, rasterWidth, rasterHeight) {
      if (positioned.clipped) return null;
      return layout(positioned.lines.map(line => line.text).join('\n'), true, rasterWidth, rasterHeight, 'center',
        {layout: positioned, width, height});
    },
    get texture() { return texture; },
    dispose() {
      closed = true;
      release();
    },
  };
}
