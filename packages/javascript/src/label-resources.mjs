import * as THREE from 'three';
import {createGlyphAtlas} from './glyph-atlas.mjs';
import {defaultTextWeight, textFont} from './default-font.mjs';
import {textLayout} from './text-layout.mjs';
import {trackedGlyphs} from './canvas-text-spacing.mjs';

const baseLabelTexels = 256;
const minTexelsPerEm = 32;
const detailLabelMinScreenEm = 128;
const detailLabelQuietMs = 100;
const detailLabelByteLimit = 24 * 1024 ** 2;
const detailLabelNewTexturesPerFrame = 8;
const detailLabelPreparationMs = 2;

function labelRaster(width, height, positioned, frameWidth, frameHeight) {
  // Width/height describe the sampling grid, not an allocation. Large frames
  // only need a texture for the ink intersecting them, plus a filtering gutter.
  let left = 0, top = 0, right = width, bottom = height;
  if (width > baseLabelTexels || height > baseLabelTexels) {
    left = Math.max(0, Math.floor(positioned.inkLeft / frameWidth * width) - 2);
    top = Math.max(0, Math.floor(positioned.inkTop / frameHeight * height) - 2);
    right = Math.min(width, Math.ceil((positioned.inkLeft + positioned.inkWidth) / frameWidth * width) + 2);
    bottom = Math.min(height, Math.ceil((positioned.inkTop + positioned.inkHeight) / frameHeight * height) + 2);
  }
  const spanX = right - left, spanY = bottom - top;
  // Bound genuinely long or multiline ink as well as empty padding.
  const cappedWidth = Math.min(4096, spanX), cappedHeight = Math.min(4096, spanY);
  const reduction = Math.min(1, Math.sqrt(1024 ** 2 / (cappedWidth * cappedHeight)));
  return {width, height, left, top, spanX, spanY,
    canvasWidth: Math.max(1, Math.floor(cappedWidth * reduction)),
    canvasHeight: Math.max(1, Math.floor(cappedHeight * reduction))};
}

function drawLabel(label, raster) {
  const {color, textLayout: positioned, frameWidth, frameHeight, weight, letterSpacing} = label;
  const {width, height, left, top, spanX, spanY, canvasWidth, canvasHeight} = raster;
  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const context = canvas.getContext('2d');
  const scale = positioned.fontSize / 64;
  context.fillStyle = color;
  context.textAlign = 'center';
  context.font = textFont(weight);
  context.textBaseline = 'alphabetic';
  const originX = left / width * frameWidth, originY = top / height * frameHeight;
  context.scale(canvas.width / spanX * (width / frameWidth) * scale,
    canvas.height / spanY * (height / frameHeight) * scale);
  const spacing = letterSpacing / scale;
  if (spacing && !('letterSpacing' in context)) {
    for (const line of positioned.lines) {
      const {glyphs, width} = trackedGlyphs(context, line.text, spacing);
      const left = (line.x - originX) / scale - width / 2;
      const y = (line.y - originY) / scale;
      for (const {glyph, x} of glyphs) context.fillText(glyph, left + x, y);
    }
  } else {
    if (spacing) context.letterSpacing = `${spacing}px`;
    for (const line of positioned.lines) context.fillText(line.text, (line.x - originX) / scale, (line.y - originY) / scale);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.userData.rasterLabel = true;
  if (spanX !== width || spanY !== height) {
    texture.userData.labelRegion = {x: (left + spanX / 2) / width, y: (top + spanY / 2) / height,
      width: spanX / width, height: spanY / height};
  }
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function disposeLabelTexture(texture) {
  texture.dispose();
  texture.image = null;
}

export function createLabelResources({batches, pixelRatio, pendingView, measureText, request, stats}) {
  const labelTextures = new Map();
  let unclaimedLabelTextures = false;
  const pendingLabelDetails = new Set();
  let labelDetailTimer;
  let labelDetailAfter = 0;
  const glyphAtlas = createGlyphAtlas();
  const glyphLayouts = new Map();

  function disposeRasterLabel(label) {
    for (const texture of label.details?.values() ?? []) {
      stats.labelDetailBytes -= texture.image.width * texture.image.height * 4;
      disposeLabelTexture(texture);
    }
    disposeLabelTexture(label.texture);
  }

  function releaseLabel(element, preserveDetail = false) {
    if (element.detailLabel) {
      pendingLabelDetails.delete(element);
      element.detailLabel = undefined;
      element.labelDetailLevel = 1;
    }
    if (!element.labelKey) return;
    const glyph = element.mesh.userData.glyphLabel;
    if (glyph) {
      stats.glyphLabels--;
      stats.glyphInstances -= glyph.glyphs.length;
      batches.reserveGlyphs(element.mesh, 0);
      if (!--glyph.references) glyphLayouts.delete(element.labelKey);
      element.mesh.userData.glyphLabel = null;
    } else {
      const label = labelTextures.get(element.labelKey);
      if (!--label.references) {
        if (preserveDetail && label.details?.size) unclaimedLabelTextures = true;
        else {
          disposeRasterLabel(label);
          labelTextures.delete(element.labelKey);
        }
      }
    }
    element.mesh.material.map = null;
    element.mesh.material.needsUpdate = true;
    element.labelKey = null;
  }

  function glyphLayout(key, color, width, height, positioned, frameWidth, frameHeight, letterSpacing) {
    let layout = glyphLayouts.get(key);
    if (layout) return layout;
    // Other CSS color syntaxes use the browser's existing Canvas color parser.
    if (typeof color !== 'string' || !/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) return null;
    layout = glyphAtlas.layout(positioned, frameWidth, frameHeight, width, height, letterSpacing);
    if (glyphAtlas.texture && !stats.glyphPages) {
      glyphAtlas.texture.userData.glyphAtlas = true;
      stats.glyphPages = 1;
      stats.textUploads++;
    }
    if (!layout?.glyphs.length) return null;
    let hex = color.slice(1);
    if (hex.length < 5) hex = Array.from(hex, digit => digit + digit).join('');
    layout.color = new THREE.Color(Number.parseInt(hex.slice(0, 6), 16));
    layout.opacity = hex.length === 8 ? Number.parseInt(hex.slice(6), 16) / 255 : 1;
    layout.references = 0;
    layout.textLayout = positioned;
    return layout;
  }

  function glyphScaleOK(element, zoom) {
    return zoom >= element.glyphMinZoom && zoom <= element.glyphMaxZoom;
  }

  function labelDetailLevel(element, zoom) {
    // The current detail belongs to the visible label. Releasing the label
    // clears it, so zooming out alone never switches back to a smaller texture.
    const currentLevel = element.labelDetailLevel;
    if (currentLevel === 4) return currentLevel;
    const {texture, textLayout, frameWidth, frameHeight} = element.detailLabel;
    const {x, y} = element.mesh.scale;
    const screenWidth = pixelRatio * zoom * Math.abs(x);
    const screenHeight = pixelRatio * zoom * Math.abs(y);
    if (textLayout.fontSize * Math.max(screenWidth / frameWidth, screenHeight / frameHeight) < detailLabelMinScreenEm) {
      return currentLevel;
    }
    const region = texture.userData.labelRegion;
    const magnification = Math.max(screenWidth * (region?.width ?? 1) / texture.image.width,
      screenHeight * (region?.height ?? 1) / texture.image.height);
    if (magnification <= 1.25) return currentLevel;
    return magnification <= 2.5 ? 2 : 4;
  }

  function queueLabelDetail(element, zoom) {
    if (labelDetailLevel(element, zoom) === element.labelDetailLevel) pendingLabelDetails.delete(element);
    else pendingLabelDetails.add(element);
  }

  function bindLabelDetail(element, label) {
    const {owner, mesh} = element;
    if (element.glyphRasterScale === Infinity && owner.placement.group === undefined && owner.elements.length === 1) {
      const replaced = element.detailLabel !== label;
      element.detailLabel = label;
      element.labelDetailLevel ??= 1;
      if (replaced && label.details?.size) {
        const level = label.details.has(4) ? 4 : 2;
        mesh.material.map = label.details.get(level);
        mesh.material.needsUpdate = true;
        element.labelDetailLevel = level;
      }
      queueLabelDetail(element, pendingView.zoom);
      if (replaced && pendingLabelDetails.has(element)) deferLabelDetails();
    } else if (element.detailLabel) {
      element.detailLabel = undefined;
      element.labelDetailLevel = 1;
      pendingLabelDetails.delete(element);
      mesh.material.map = label.texture;
      mesh.material.needsUpdate = true;
    }
  }

  function deferLabelDetails() {
    labelDetailAfter = performance.now() + detailLabelQuietMs;
  }

  function prepareLabelDetails() {
    if (unclaimedLabelTextures) {
      // The first frame has attached the visible labels of the new projection.
      for (const [key, label] of labelTextures) {
        if (label.references) continue;
        disposeRasterLabel(label);
        labelTextures.delete(key);
      }
      unclaimedLabelTextures = false;
    }
    if (!pendingLabelDetails.size) return false;
    const start = performance.now();
    if (start < labelDetailAfter) {
      // Retain the current texture during camera input. Wake the normal frame
      // scheduler once the camera has settled, without rendering while idle.
      labelDetailTimer ??= setTimeout(() => {
        labelDetailTimer = undefined;
        if (pendingLabelDetails.size) request();
      }, labelDetailAfter - start);
      return false;
    }
    clearTimeout(labelDetailTimer);
    labelDetailTimer = undefined;
    const deadline = start + detailLabelPreparationMs;
    let created = 0;
    for (const element of pendingLabelDetails) {
      pendingLabelDetails.delete(element);
      const label = element.detailLabel;
      const level = labelDetailLevel(element, pendingView.zoom);
      let texture = level === 1 ? label.texture : label.details?.get(level);
      if (!texture && stats.labelDetailBytes < detailLabelByteLimit) {
        const raster = labelRaster(label.width * level, label.height * level,
          label.textLayout, label.frameWidth, label.frameHeight);
        const bytes = raster.canvasWidth * raster.canvasHeight * 4;
        // Capped rasters can already fill their sampling budget at the base size.
        if (stats.labelDetailBytes + bytes <= detailLabelByteLimit &&
            bytes > label.texture.image.width * label.texture.image.height * 4) {
          texture = drawLabel(label, raster);
          (label.details ??= new Map()).set(level, texture);
          stats.labelDetailBytes += bytes;
          stats.textUploads++;
          created++;
        }
      }
      if (texture && texture !== element.mesh.material.map) {
        element.mesh.material.map = texture;
        element.mesh.material.needsUpdate = true;
        element.labelDetailLevel = level;
        batches.invalidate(element.mesh);
      }
      if (created >= detailLabelNewTexturesPerFrame || performance.now() >= deadline) break;
    }
    return pendingLabelDetails.size > 0;
  }

  function assignLabel(element, text, color, frameWidth, frameHeight, measured) {
    const policy = element.textPolicy;
    const box = element.mesh.scale;
    const longest = Math.max(Math.abs(box.x), Math.abs(box.y));
    const baseWidth = Math.max(1, Math.round(Math.abs(box.x) / longest * baseLabelTexels));
    const baseHeight = Math.max(1, Math.round(Math.abs(box.y) / longest * baseLabelTexels));
    const key = JSON.stringify([color, text, baseWidth, baseHeight, frameWidth, frameHeight, policy.key]);
    const positioned = (glyphLayouts.get(key) ?? labelTextures.get(key))?.textLayout
      ?? measured ?? textLayout(text, element.definition, frameWidth, frameHeight, measureText, policy);
    // The base density follows the fitted font and frame, independent of zoom.
    const width = Math.max(baseWidth, Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(frameWidth / positioned.fontSize * minTexelsPerEm)));
    const height = Math.max(baseHeight, Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(frameHeight / positioned.fontSize * minTexelsPerEm)));
    // Both the camera and the element's current size affect glyph magnification.
    // Use Canvas when glyph texels or its whole-frame raster would be magnified.
    // Small fixed fonts must not stretch the atlas beyond that raster's resolution.
    const sx = pixelRatio * Math.abs(element.mesh.scale.x) / width;
    const sy = pixelRatio * Math.abs(element.mesh.scale.y) / height;
    const small = Math.min(sx, sy);
    const large = Math.max(sx, sy);
    if (element.labelKey === key) {
      element.glyphMaxZoom = 1 / (large * Math.max(1, element.glyphRasterScale));
      element.glyphMinZoom = 1 / (32 * small * element.glyphRasterScale);
      if (element.glyphScaleOK === glyphScaleOK(element, pendingView.zoom)) {
        if (!element.mesh.userData.glyphLabel) bindLabelDetail(element, labelTextures.get(key));
        return;
      }
    }
    releaseLabel(element);
    const glyph = policy.weight === defaultTextWeight
      ? glyphLayout(key, color, width, height, positioned, frameWidth, frameHeight, policy.letterSpacing) : null;
    element.glyphRasterScale = glyph?.rasterScale ?? Infinity;
    element.glyphMaxZoom = 1 / (large * Math.max(1, element.glyphRasterScale));
    element.glyphMinZoom = 1 / (32 * small * element.glyphRasterScale);
    element.glyphScaleOK = glyphScaleOK(element, pendingView.zoom);
    if (glyph && element.glyphScaleOK && batches.reserveGlyphs(element.mesh, glyph.glyphs.length)) {
      if (!glyph.references) glyphLayouts.set(key, glyph);
      glyph.references++;
      element.mesh.userData.glyphLabel = glyph;
      element.mesh.material.map = glyphAtlas.texture;
      element.labelKey = key;
      stats.glyphLabels++;
      stats.glyphInstances += glyph.glyphs.length;
      return;
    }
    let label = labelTextures.get(key);
    if (!label) {
      label = {color, width, height, frameWidth, frameHeight, weight: policy.weight, letterSpacing: policy.letterSpacing,
        textLayout: positioned, references: 0};
      label.texture = drawLabel(label, labelRaster(width, height, positioned, frameWidth, frameHeight));
      labelTextures.set(key, label);
      stats.textUploads++;
    }
    label.references++;
    element.labelKey = key;
    element.mesh.material.map = label.texture;
    element.mesh.material.needsUpdate = true;
    bindLabelDetail(element, label);
  }

  function dispose() {
    clearTimeout(labelDetailTimer);
    labelDetailTimer = undefined;
    pendingLabelDetails.clear();
    unclaimedLabelTextures = false;
    for (const label of labelTextures.values()) disposeRasterLabel(label);
    labelTextures.clear();
    glyphAtlas.dispose();
    glyphLayouts.clear();
    stats.glyphPages = stats.glyphLabels = stats.glyphInstances = 0;
  }

  return {assignLabel, releaseLabel, glyphScaleOK, queueLabelDetail, deferLabelDetails, prepareLabelDetails, dispose};
}
