import {createViewport} from './viewport.mjs';
import {createViewerSignal} from './viewer-signal.mjs';
import {intersectsLabelWindow, labelWindow} from './camera-geometry.mjs';
import {readObjectGeometry} from './geometry-reader.mjs';
import * as THREE from 'three';
import {createDocumentCore} from './core.mjs';
import {transformPoint} from './structure.mjs';
import {frameAnchors, layout, resolve, labelRectangle, projectElement} from './element-geometry.mjs';
import {createOrderedBatches, meshBounds} from './rect-batch.mjs';
import {createGlyphAtlas} from './glyph-atlas.mjs';
import {fittedTextLayout} from './fitted-text.mjs';
import {effectiveTextSize, textLayout, usesTextLayout, usesTextFrame} from './text-layout.mjs';
import {drawBackend, openBackend} from './three-backend.mjs';
import {createSelectionModel} from './selection-model.mjs';
import {createSelectionPicker} from './selection-picking.mjs';
import {createSelectionPointer, selectionInteraction} from './selection-pointer.mjs';
import {createViewHighlight} from './view-highlight.mjs';

const layer = {side: THREE.DoubleSide, transparent: true, depthTest: false, depthWrite: false};

function interpolate({from, to, start}, now, duration) {
  const fraction = Math.max(0, Math.min(1, (now - start) / duration));
  return fraction === 1 ? to : from + (to - from) * fraction;
}

function normalized(value) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

function animatedHeightInputs({elements, dependencies}) {
  const inputs = new Map();
  for (const [key, uses] of dependencies) {
    const indices = [...uses].filter(index => {
      const element = elements[index];
      return element.kind !== 'text' && element.frame?.heightFraction?.input === key;
    });
    if (!indices.length) continue;
    const gpu = indices.length === uses.size && indices.every(index => elements[index].kind === 'rect');
    inputs.set(key, {indices, gpu});
  }
  return inputs;
}

function rectMaterial(color = '#ffffff', radius = 0, opacity = 1, selectionStrokeCssPx = 0, border = {}) {
  const material = new THREE.MeshBasicMaterial(layer);
  material.userData.rectangle = {radius, color: new THREE.Color(color), opacity, selectionStrokeCssPx,
    borderColor: new THREE.Color(border.color ?? '#ffffff'), borderWidth: border.width ?? 0};
  return material;
}

function placeMesh(mesh, {x, y, width, height}) {
  mesh.position.set(x + width / 2, y + height / 2, 0);
  mesh.scale.set(width, -height, 1);
}

function placeLabel(mesh, rect, y, height, anchor, fit) {
  placeMesh(mesh, labelRectangle(rect, anchor, fit, y, height));
}

function drawFittedText(context, lines, width, height, fitAlign) {
  context.font = '600 64px sans-serif';
  context.textBaseline = 'alphabetic';
  const metrics = lines.map(line => context.measureText(line));
  const {scale, ascent, advance, center, top} = fittedTextLayout(metrics, width, height, fitAlign);
  context.translate(center, top);
  context.scale(scale, scale);
  for (const [index, line] of lines.entries()) {
    const m = metrics[index];
    context.fillText(line, (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2, ascent + index * advance);
  }
}

function drawLabel(text, color, width, height, fitAlign, positioned, frameWidth, frameHeight) {
  const canvas = document.createElement('canvas');
  canvas.width = width ?? 256;
  canvas.height = height ?? 128;
  const context = canvas.getContext('2d');
  context.fillStyle = color;
  context.textAlign = 'center';
  const lines = positioned ? positioned.lines : text.split('\n');
  if (positioned) {
    const scale = positioned.fontSize / 64;
    context.font = '600 64px sans-serif';
    context.textBaseline = 'alphabetic';
    context.scale(width / frameWidth * scale, height / frameHeight * scale);
    for (const line of lines) context.fillText(line.text, line.x / scale, line.y / scale);
  } else if (width !== undefined) {
    drawFittedText(context, lines, width, height, fitAlign);
  } else {
    context.font = '600 28px sans-serif';
    context.textBaseline = 'middle';
    for (const [index, line] of lines.entries()) {
      context.fillText(line, 128, 64 + (index - (lines.length - 1) / 2) * 32, 248);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createViewer(container, options) {
  return mountViewer(container, options);
}

export function mountViewer(container, options = {}, diagnostics) {
  const {
    ariaLabel, animationMs = 0, selectionOutlineColor = '#ef6c00',
    pixelRatio = Math.min(devicePixelRatio, 2), backend = 'auto',
  } = options;
  const {capture = false, onFrame, initialCamera} = diagnostics ?? {};
  if ((ariaLabel !== undefined && typeof ariaLabel !== 'string') || !container?.appendChild || !Number.isFinite(animationMs) || animationMs < 0 ||
      !Number.isFinite(pixelRatio) || pixelRatio <= 0 || !['auto', 'webgpu', 'webgl2'].includes(backend)) {
    throw new Error('INVALID_VIEWER_OPTIONS');
  }
  // Three leaves the previous channels untouched for an unrecognized color string.
  const outlineColor = new THREE.Color(NaN, NaN, NaN);
  if (typeof selectionOutlineColor === 'string') outlineColor.setStyle(selectionOutlineColor.trim());
  if (!Number.isFinite(outlineColor.r)) throw new Error('INVALID_SELECTION_OUTLINE_COLOR');

  const interaction = selectionInteraction(options.interaction);
  const core = createDocumentCore(options.document, options.view ?? 'layoutView');
  let viewDirty = true;
  let viewport;
  try {
    viewport = createViewport({initialCamera, camera: options.camera}, {bounds: core.viewBounds,
      request() { viewDirty = true; request(); },
      alive() { if (stats.disposed) throw new Error('DISPOSED'); },
    });
  } catch (error) {
    core.dispose();
    throw error;
  }
  // The standalone core owns its lifetime. A mounted core closes with its viewer.
  const releaseCore = core.dispose;
  core.dispose = () => dispose();
  Object.freeze(core);
  const lifetime = new AbortController();
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, 1, 0, 1, -100, 100);
  const plane = new THREE.PlaneGeometry(1, 1);
  const batches = createOrderedBatches(plane);
  const assets = core.assets();
  const images = new Map();
  const labelTextures = new Map();
  const glyphAtlas = createGlyphAtlas();
  const glyphLayouts = new Map();
  let textMeasureContext;
  const labels = [];
  const nodes = new Map();
  const pickOrder = [];
  const dirty = new Set();
  const targetDirty = new Map();
  const elementDirty = new Set();
  const visibilityDirty = new Set();
  const geometryDirty = new Set();
  const animations = new Set();
  const stats = {frames: 0, objectRefreshes: 0, elementRefreshes: 0, textUploads: 0, glyphPages: 0, glyphLabels: 0, glyphInstances: 0, orderBuilds: 1, assetErrors: 0, backend: null, disposed: false};
  const pendingView = viewport.pending;
  let published;
  let publishedAt = 0;
  let renderer;
  let releaseBackend;
  let captured;
  let observer;
  let unsubscribe;
  let raf = null;
  let pendingSelectionOutlines;
  const aliases = new Map();
  function setSelectionOutline(id, selected) {
    const node = nodes.get(id);
    if (node?.selectable && node.selectionId === id) batches.setSelectionOutlineVisible(node.selectionOutline, selected);
    const others = aliases.get(id);
    if (others) for (const alias of others) {
      if (alias.selectable) batches.setSelectionOutlineVisible(alias.selectionOutline, selected);
    }
  }
  function applyPendingSelectionOutlines() {
    if (!pendingSelectionOutlines) return;
    const {added, removed} = pendingSelectionOutlines;
    pendingSelectionOutlines = undefined;
    for (const id of added) setSelectionOutline(id, true);
    for (const id of removed) setSelectionOutline(id, false);
  }
  const selection = createSelectionModel({
    isSelectableId(id) {
      const node = nodes.get(id);
      return (node?.selectable && node.selectionId === id) || aliases.get(id)?.some(alias => alias.selectable);
    },
    invalidate(added, removed) {
      // Keep one delta until the draw. If callers edit selection again before
      // then, fold the previous delta into the CPU instance buffer first.
      applyPendingSelectionOutlines();
      pendingSelectionOutlines = {added, removed};
      request();
    },
  });
  function setNodeHighlight(node, highlighted) {
    for (const element of node.elements) batches.setHighlightTarget(element.mesh, highlighted);
  }
  const highlight = createViewHighlight({request, setDimMultiplier: batches.setDimMultiplier,
    setTarget(id, highlighted) {
      const node = nodes.get(id);
      if (node?.selectionId === id && !node.decoration) setNodeHighlight(node, highlighted);
      const others = aliases.get(id);
      if (others) for (const alias of others) setNodeHighlight(alias, highlighted);
    },
  });
  const picker = createSelectionPicker(pickOrder, () => publishedAt, animationMs);
  const clicks = createViewerSignal();
  const errors = createViewerSignal();
  const pointer = createSelectionPointer({interaction, selection, view: () => published, picker,
    onClick(event) { if (clicks.observed) clicks.emit(Object.freeze(event)); },
    pan(dx, dy) { viewport.dragPanBy([dx, dy]); },
  });
  let order = 0;
  let labelViewport;
  let labelProbe;
  const logicalChanges = onFrame ? new Map() : null;
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  // Callers may use the synchronous handle before observing readiness.
  ready.catch(() => {});

  function request() {
    if (!stats.disposed && renderer && raf === null) raf = requestAnimationFrame(frame);
  }

  function dispose(error) {
    if (stats.disposed) return;
    rejectReady(error ?? new Error('DISPOSED'));
    viewport.dispose(error ? 'failed' : 'cancelled');
    stats.disposed = true;
    published = undefined;
    pointer.dispose();
    picker.dispose();
    selection.dispose();
    highlight.dispose();
    aliases.clear();
    pendingSelectionOutlines = undefined;
    if (raf !== null) cancelAnimationFrame(raf);
    raf = null;
    unsubscribe?.();
    unsubscribe = undefined;
    observer?.disconnect();
    observer = undefined;
    const canvas = renderer?.domElement;
    for (const [name, listener] of Object.entries(listeners)) canvas?.removeEventListener(name, listener);
    scene.traverse(node => node.material?.dispose());
    for (const image of images.values()) image.texture.dispose();
    for (const label of labelTextures.values()) label.texture.dispose();
    labelTextures.clear();
    labels.length = 0;
    batches.dispose();
    glyphAtlas.dispose();
    glyphLayouts.clear();
    if (textMeasureContext) textMeasureContext.canvas.width = textMeasureContext.canvas.height = 0;
    textMeasureContext = undefined;
    stats.glyphPages = stats.glyphLabels = stats.glyphInstances = 0;
    plane.dispose();
    lifetime.abort();
    releaseBackend?.().catch(() => {});
    releaseBackend = undefined;
    renderer = undefined;
    canvas?.remove();
    container = null;
    if (captured) captured.width = captured.height = 0;
    captured = undefined;
    releaseCore();
    scene.clear();
    images.clear();
    nodes.clear();
    pickOrder.length = 0;
    animations.clear();
    targetDirty.clear();
    elementDirty.clear();
    visibilityDirty.clear();
    geometryDirty.clear();
    logicalChanges?.clear();
    dirty.clear();
    clicks.clear();
    try {
      if (error && stats.frames > 0) errors.emit(error);
    } finally {
      errors.clear();
    }
  }

  function meshFor(material, group, kind = 'rect', dimsWithBackground = false) {
    const mesh = new THREE.Mesh(plane, material);
    mesh.renderOrder = order++;
    mesh.frustumCulled = false;
    group.add(mesh);
    batches.track(mesh, kind, dimsWithBackground);
    return mesh;
  }

  function loadImage(key, objectId) {
    if (!images.has(key)) {
      const image = {owners: new Set(), ready: false, failed: false, texture: null};
      function complete(failed) {
        if (stats.disposed) {
          if (!failed) image.texture.dispose();
          return;
        }
        image.ready = !failed;
        image.failed = failed;
        if (failed) stats.assetErrors++;
        for (const id of image.owners) dirty.add(id);
        request();
      }
      image.texture = new THREE.TextureLoader().load(assets[key].source, () => complete(false), undefined, () => complete(true));
      image.texture.colorSpace = THREE.SRGBColorSpace;
      images.set(key, image);
    }
    const image = images.get(key);
    image.owners.add(objectId);
    return image;
  }

  function buildScene() {
    const {sequence, bindings} = core.paintPlan();
    const heightsByDefinition = new Map();
    for (const entry of sequence) {
      const group = new THREE.Group();
      scene.add(group);
      if (entry.type === 'object') {
        const binding = bindings.get(entry.id);
        const elements = binding.elements.map(definition => {
          const material = definition.kind === 'rect'
            ? rectMaterial(typeof definition.fill === 'string' ? definition.fill : '#ffffff', definition.radius, definition.opacity, 0, definition.border)
            : new THREE.MeshBasicMaterial({...layer, color: definition.tint ?? '#ffffff'});
          const mesh = meshFor(material, group, definition.kind, !binding.decoration);
          const image = definition.kind === 'image' ? loadImage(definition.asset, entry.id) : null;
          if (image) mesh.material.map = image.texture;
          return {definition, mesh, image, textFrame: definition.kind === 'text' && usesTextFrame(definition),
            textPolicy: definition.kind === 'text' && usesTextLayout(definition)
              ? JSON.stringify([effectiveTextSize(definition),
                definition.wrap ?? 'none', definition.overflow ?? 'clip', definition.fitAlign ?? 'center']) : null,
            alignY: frameAnchors[definition.frame?.anchor ?? 'center'][1], tint: definition.kind === 'rect' && definition.tint
            ? new THREE.Color(definition.tint) : null, text: undefined, textColor: undefined};
        });
        const selectionOutline = meshFor(rectMaterial(outlineColor, 0, 1, 3), group);
        selectionOutline.visible = false;
        let heightInputs = heightsByDefinition.get(binding.elements);
        if (!heightInputs) {
          heightInputs = animatedHeightInputs(binding);
          heightsByDefinition.set(binding.elements, heightInputs);
        }
        const node = {...entry, group, elements, selectionOutline, decoration: binding.decoration, selectable: binding.selectable !== false,
          selectionId: core.selectionId?.(entry.id) ?? entry.id,
          dependencies: binding.dependencies, heightInputs, visible: false, placement: null,
          display: Object.create(null), target: {}, tweens: new Map(), dirtyElements: new Set()};
        nodes.set(entry.id, node);
        if (node.selectionId !== node.id) {
          if (!aliases.has(node.selectionId)) aliases.set(node.selectionId, []);
          aliases.get(node.selectionId).push(node);
        }
        pickOrder.push(node);
        for (const [index, element] of elements.entries()) {
          if (element.definition.extendHitArea) (node.hitElements ??= []).push(element);
          if (element.definition.kind === 'text') labels.push({node, element, index});
        }
      } else {
        const lines = entry.type === 'relation'
          ? core.structure.get(entry.id).links
          : entry.style.points.slice(1).map((point, i) => ({a: entry.style.points[i], b: point}));
        const radius = entry.style.cap === 'round' ? (entry.style.width ?? 1) / 2 : 0;
        const meshes = lines.map(() => meshFor(rectMaterial(entry.style.color, radius, entry.style.opacity ?? 1), group));
        nodes.set(entry.id, {...entry, group, lines, meshes});
      }
      dirty.add(entry.id);
    }
  }

  function markElements(node, key) {
    const indices = node.dependencies.get(key);
    if (!indices) return;
    for (const index of indices) markElement(node, index);
  }

  function markElement(node, index) {
    if (!node.dirtyElements.size) elementDirty.add(node);
    node.dirtyElements.add(index);
  }

  function acceptTarget(node, now, visible, keys, revision) {
    const next = core.values(node.id);
    if (!visible || !node.visible) {
      node.tweens.clear();
      node.display = Object.assign(Object.create(null), next);
    } else {
      for (const key of keys) {
        if (!Object.hasOwn(next, key)) {
          node.tweens.delete(key);
          delete node.display[key];
          markElements(node, key);
          continue;
        }
        const value = next[key];
        if (Object.is(value, node.target[key]) && Object.hasOwn(node.target, key)) continue;
        const previous = node.tweens.get(key);
        const from = previous?.gpu ? interpolate(previous, publishedAt, animationMs) : node.display[key];
        const height = node.heightInputs.get(key);
        if (height && animationMs > 0 && typeof value === 'number' && typeof from === 'number' && from !== value) {
          node.display[key] = from;
          const gpu = height.gpu && from >= 0 && from <= 1 && value >= 0 && value <= 1;
          node.tweens.set(key, {from, to: value, start: now, revision, started: false, gpu, indices: height.indices});
        } else {
          node.display[key] = value;
          node.tweens.delete(key);
        }
        markElements(node, key);
      }
    }
    node.target = next;
    if (node.tweens.size) animations.add(node);
    else animations.delete(node);
  }

  function sampleAnimations(now, effects) {
    for (const node of animations) {
      for (const [key, tween] of node.tweens) {
        const {to, start} = tween;
        const complete = now - start >= animationMs;
        if (tween.gpu) {
          if (effects && !tween.started && now > start) {
            effects.push([node.id, tween.revision, key]);
            tween.started = true;
          }
          if (complete) {
            node.display[key] = to;
            node.tweens.delete(key);
          }
          continue;
        }
        const value = interpolate(tween, now, animationMs);
        if (!Object.is(value, node.display[key])) {
          node.display[key] = value;
          for (const index of tween.indices) markElement(node, index);
          if (effects && !tween.started) {
            effects.push([node.id, tween.revision, key]);
            tween.started = true;
          }
        }
        if (complete) node.tweens.delete(key);
      }
      if (!node.tweens.size) animations.delete(node);
    }
  }

  function labelInView(box) {
    return intersectsLabelWindow(box, labelViewport);
  }

  function nextLabelInView(node, element) {
    // If the submitted geometry would enter the viewport, also apply a queued
    // shrink or deletion now so the former label cannot flash for one frame.
    const submittedInView = labelInView(element.labelBounds);
    if (submittedInView) return true;
    const frame = element.definition.frame;
    const key = frame?.heightFraction?.input;
    if (!labelViewport || element.inView || !key || !targetDirty.get(node.id)?.keys.includes(key)) return false;
    // A queued height change can bring a formerly clipped label into view.
    const rect = layout(frame, node.placement, core.values(node.id));
    labelProbe ??= new THREE.Object3D();
    placeLabel(labelProbe, rect, rect.y, rect.height, frame.anchor, element.textFrame);
    orientMesh(labelProbe, node.placement, element.definition);
    labelProbe.parent = node.group;
    const bounds = meshBounds(labelProbe);
    labelProbe.parent = null;
    return labelInView(bounds);
  }

  function releaseLabel(element) {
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
        label.texture.dispose();
        label.texture.image = null;
        labelTextures.delete(element.labelKey);
      }
    }
    element.mesh.material.map = null;
    element.mesh.material.needsUpdate = true;
    element.labelKey = null;
  }

  function glyphLayout(key, text, color, width, height, fitAlign, positioned, frameWidth, frameHeight) {
    let layout = glyphLayouts.get(key);
    if (layout) return layout;
    // Other CSS color syntaxes use the browser's existing Canvas color parser.
    if (typeof color !== 'string' || !/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) return null;
    layout = positioned ? glyphAtlas.layoutPositioned(positioned, frameWidth, frameHeight, width, height)
      : glyphAtlas.layout(text, width !== undefined, width, height, fitAlign);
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
    if (positioned) layout.textLayout = positioned;
    return layout;
  }

  function glyphScaleOK(element, zoom) {
    return zoom >= element.glyphMinZoom && zoom <= element.glyphMaxZoom;
  }

  function measureText(text) {
    if (!textMeasureContext) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      textMeasureContext = canvas.getContext('2d');
      textMeasureContext.font = '600 64px sans-serif';
      textMeasureContext.textAlign = 'center';
      textMeasureContext.textBaseline = 'alphabetic';
    }
    return textMeasureContext.measureText(text);
  }

  function assignLabel(element, text, color, frameWidth, frameHeight) {
    let width, height;
    if (element.textFrame) {
      const box = element.mesh.scale;
      const longest = Math.max(Math.abs(box.x), Math.abs(box.y));
      width = Math.max(1, Math.round(Math.abs(box.x) / longest * 256));
      height = Math.max(1, Math.round(Math.abs(box.y) / longest * 256));
    }
    const fitAlign = element.definition.fitAlign ?? 'center';
    const keyParts = width === undefined ? [color, text] : [color, text, width, height];
    if (element.textPolicy !== null) keyParts.push(frameWidth, frameHeight, element.textPolicy);
    else if (width !== undefined && fitAlign !== 'center') keyParts.push(fitAlign);
    const key = JSON.stringify(keyParts);
    // Both the camera and the element's current size affect glyph magnification.
    // Use the whole-string Canvas when an atlas texel would exceed one device pixel.
    const sx = pixelRatio * Math.abs(element.mesh.scale.x) / (width ?? 256);
    const sy = pixelRatio * Math.abs(element.mesh.scale.y) / (height ?? 128);
    const small = Math.min(sx, sy);
    const large = Math.max(sx, sy);
    if (element.labelKey === key) {
      element.glyphMaxZoom = 1 / (large * element.glyphRasterScale);
      element.glyphMinZoom = 1 / (32 * small * element.glyphRasterScale);
      if (element.glyphScaleOK === glyphScaleOK(element, pendingView.zoom)) return;
    }
    let positioned;
    if (element.textPolicy !== null) {
      positioned = (glyphLayouts.get(key) ?? labelTextures.get(key))?.textLayout
        ?? textLayout(text, element.definition, frameWidth, frameHeight, measureText);
    }
    releaseLabel(element);
    const glyph = glyphLayout(key, text, color, width, height, fitAlign, positioned, frameWidth, frameHeight);
    element.glyphRasterScale = glyph?.rasterScale ?? Infinity;
    element.glyphMaxZoom = 1 / (large * element.glyphRasterScale);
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
    if (!labelTextures.has(key)) {
      labelTextures.set(key, {texture: drawLabel(text, color, width, height, fitAlign, positioned, frameWidth, frameHeight),
        textLayout: positioned, references: 0});
      stats.textUploads++;
    }
    const label = labelTextures.get(key);
    label.references++;
    element.labelKey = key;
    element.mesh.material.map = label.texture;
    element.mesh.material.needsUpdate = true;
  }

  function orientMesh(mesh, object, definition) {
    if ((object.scaleX ?? 1) === 1 && (object.scaleY ?? 1) === 1 &&
        (definition.orientation !== 'readable' || (object.angle ?? 0) === 0)) {
      mesh.rotation.z = 0;
      return;
    }
    const rectangle = {x: mesh.position.x - mesh.scale.x / 2, y: mesh.position.y + mesh.scale.y / 2,
      width: mesh.scale.x, height: -mesh.scale.y};
    const projected = projectElement(object, definition, rectangle);
    mesh.position.set(projected.x, projected.y, 0);
    mesh.rotation.z = projected.angle;
    mesh.scale.set(projected.width, -projected.height, 1);
  }

  function refreshElement(node, element) {
    stats.elementRefreshes++;
    const {definition, mesh, image, tint} = element;
    const isText = definition.kind === 'text';
    const inputs = isText ? node.target : node.display;
    const fractionSource = definition.frame?.heightFraction;
    const rect = element.rect ??= layout(fractionSource === undefined ? definition.frame :
      {...definition.frame, heightFraction: 1}, node.placement);
    const motion = node.tweens.get(fractionSource?.input);
    const gpuMotion = motion?.gpu ? motion : null;
    const fraction = gpuMotion?.from ?? resolve(fractionSource, inputs);
    const height = fractionSource === undefined ? rect.height
      : rect.height * normalized(fraction);
    const difference = rect.height - height;
    const y = rect.y + element.alignY * difference;
    const targetHeight = gpuMotion ? rect.height * normalized(gpuMotion.to) : height;
    mesh.visible = resolve(definition.visible, inputs) !== false && rect.width > 0 && (height > 0 || targetHeight > 0);
    if (isText) {
      const value = resolve(definition.text, inputs);
      const text = value == null ? '' : String(value);
      let rasterText = text;
      if (definition.font?.size === 'contain' && element.textPolicy === null) {
        if (element.text !== text) element.rasterText = text.replace(/\r\n|[\r\u2028\u2029]/gu, '\n');
        rasterText = element.rasterText;
      }
      const color = resolve(definition.fill, inputs) ?? '#10243b';
      placeLabel(mesh, rect, y, height, definition.frame?.anchor, element.textFrame);
      orientMesh(mesh, node.placement, definition);
      element.labelBounds = meshBounds(mesh);
      element.inView = Boolean(labelInView(element.labelBounds));
      mesh.visible &&= element.inView && text.length > 0;
      if (mesh.visible) assignLabel(element, rasterText, color, rect.width, height);
      else releaseLabel(element);
      element.text = text;
    } else {
      mesh.position.set(rect.x + rect.width / 2, y + height / 2, 0);
      mesh.scale.set(rect.width, -height, 1);
      orientMesh(mesh, node.placement, definition);
      const alignment = .5 - element.alignY;
      const yScale = definition.orientation === 'readable' ? Math.abs(node.placement.scaleY ?? 1) : node.placement.scaleY ?? 1;
      mesh.userData.heightMotion = gpuMotion ? {height: targetHeight * yScale, shiftY: (targetHeight - height) * alignment * yScale,
        start: gpuMotion.start, end: gpuMotion.start + animationMs} : null;
      if (image) mesh.visible &&= image.ready;
      if (definition.kind === 'rect') {
        const value = resolve(definition.fill, inputs);
        const color = typeof value === 'string' ? value : '#ffffff';
        if (color !== element.color) {
          element.color = color;
          const uniform = mesh.material.userData.rectangle.color;
          uniform.set(color);
          if (tint) uniform.multiply(tint);
        }
      }
    }
    batches.invalidate(mesh);
  }

  function applyPlacement(node) {
    const object = readObjectGeometry(core, node.id);
    node.placement = object;
    picker.invalidate(node);
    node.group.position.set(object.x ?? 0, object.y ?? 0, 0);
    node.group.rotation.z = (object.angle ?? 0) * Math.PI / 180;
  }

  function refreshObject(node, partial = false) {
    stats.objectRefreshes++;
    if (partial) {
      if (node.visible) {
        for (const index of node.dirtyElements) refreshElement(node, node.elements[index]);
      }
      return;
    }
    if (!node.placement) applyPlacement(node);
    const object = node.placement;
    node.visible = object.placement !== null && core.visible(node.id);
    node.group.visible = node.visible;
    if (!node.visible) {
      node.tweens.clear();
      animations.delete(node);
      for (const element of node.elements) {
        releaseLabel(element);
        batches.invalidate(element.mesh);
      }
    } else {
      for (const element of node.elements) refreshElement(node, element);
    }
    placeMesh(node.selectionOutline, {x: 0, y: 0, width: object.width, height: object.height});
    orientMesh(node.selectionOutline, object, {});
    node.selectionOutline.visible = node.selectable && selection.has(node.selectionId);
    batches.invalidate(node.selectionOutline);
  }

  function updateOffscreenLabels(node, keys, revision) {
    if (!published || targetDirty.has(node.id)) return false;
    let hasLabels = false;
    for (const key of keys) {
      const indices = node.dependencies.get(key);
      if (!indices) continue;
      for (const index of indices) {
        const element = node.elements[index];
        if (element.definition.kind !== 'text' || element.definition.frame?.heightFraction?.input === key ||
            (node.visible && element.inView)) return false;
        hasLabels = true;
      }
    }
    if (!hasLabels) return false;
    const next = core.values(node.id);
    for (const key of keys) {
      if (Object.hasOwn(next, key)) node.display[key] = next[key];
      else delete node.display[key];
    }
    node.target = next;
    logicalChanges?.set(node.id, revision);
    return true;
  }

  function center(id) {
    const object = readObjectGeometry(core, id);
    if (object.placement === null) return null;
    return transformPoint(object, object.width / 2, object.height / 2);
  }

  function refreshLines(node) {
    node.group.visible = node.style.visible !== false;
    for (const [index, line] of node.lines.entries()) {
      const a = line.source ? center(line.source) : {x: line.a[0], y: line.a[1]};
      const b = line.target ? center(line.target) : {x: line.b[0], y: line.b[1]};
      const mesh = node.meshes[index];
      mesh.visible = Boolean(a && b);
      if (!mesh.visible) {
        batches.invalidate(mesh);
        continue;
      }
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      const width = node.style.width ?? 1;
      const renderedLength = node.style.cap === 'round' || node.style.cap === 'square' ? length + width : length;
      mesh.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, 0);
      mesh.rotation.z = Math.atan2(dy, dx);
      mesh.scale.set(renderedLength, -width, 1);
      batches.invalidate(mesh);
    }
  }

  function applyCamera() {
    const {x, y, zoom, width, height} = pendingView;
    if (published?.width !== width || published?.height !== height) renderer.setSize(width, height, false);
    camera.left = -x / zoom;
    camera.right = (width - x) / zoom;
    camera.top = -y / zoom;
    camera.bottom = (height - y) / zoom;
    camera.rotation.z = -Math.atan2(pendingView.sin, pendingView.cos);
    camera.updateProjectionMatrix();
    labelViewport = zoom >= .4 ? labelWindow(pendingView) : null;
    if (published && (zoom >= .4 || published.zoom >= .4)) {
      for (const {node, element, index} of labels) {
        if (!node.visible) continue;
        const inView = Boolean(nextLabelInView(node, element));
        if (inView !== element.inView || (inView && element.labelKey &&
            element.glyphScaleOK !== glyphScaleOK(element, zoom))) {
          markElement(node, index);
          if (inView && targetDirty.has(node.id)) visibilityDirty.add(node.id);
        }
      }
    }
    viewDirty = false;
  }

  function frame(now) {
    raf = null;
    if (stats.disposed) return;
    const start = onFrame ? performance.now() : 0;
    const applied = onFrame ? [] : null;
    const effects = onFrame ? [] : null;
    function accept(node, change, visible) {
      acceptTarget(node, now, visible, change?.keys ?? [], change?.revision);
      if (applied && change) {
        const deferred = change.keys.filter(key => node.tweens.get(key)?.revision === change.revision);
        applied.push([node.id, change.revision, deferred]);
      }
    }
    try {
      if (viewport.animating && viewport.advance(now)) viewDirty = true;
      const cameraChanged = viewDirty;
      for (const node of geometryDirty) {
        const previous = node.placement;
        applyPlacement(node);
        if (previous && (previous.width !== node.placement.width || previous.height !== node.placement.height)) {
          for (const element of node.elements) element.rect = undefined;
          // Resizing can bring a pending label into view even with a stationary camera.
          if (node.visible && targetDirty.has(node.id)) visibilityDirty.add(node.id);
          continue;
        }
        if (!node.visible || !targetDirty.has(node.id)) continue;
        for (const element of node.elements) {
          if (element.definition.kind !== 'text' || element.inView) continue;
          element.labelBounds = meshBounds(element.mesh);
          // A simultaneous camera change checks these bounds against the new viewport below.
          if (!viewDirty && nextLabelInView(node, element)) {
            visibilityDirty.add(node.id);
            break;
          }
        }
      }
      geometryDirty.clear();
      if (viewDirty) applyCamera();
      const cameraEnd = onFrame ? performance.now() : 0;
      for (const id of visibilityDirty) {
        const node = nodes.get(id);
        const change = targetDirty.get(id);
        accept(node, change, core.visible(id));
        targetDirty.delete(id);
      }
      visibilityDirty.clear();
      const preparationStart = targetDirty.size ? performance.now() : 0;
      // A stationary view can drain a bulk input change faster. Leave camera
      // frames and ordinary partial updates their shorter preparation slice.
      const valueBudget = !cameraChanged && targetDirty.size > 1024 ? 5 : 2;
      let processed = 0;
      for (const [id, change] of targetDirty) {
        if (published && processed && performance.now() - preparationStart >= valueBudget) break;
        const node = nodes.get(id);
        accept(node, change, node.visible);
        if (node.dirtyElements.size && !dirty.has(id)) {
          refreshObject(node, true);
          node.dirtyElements.clear();
          elementDirty.delete(node);
        }
        targetDirty.delete(id);
        processed++;
      }
      sampleAnimations(now, effects);
      const valuesEnd = onFrame ? performance.now() : 0;
      for (const id of dirty) {
        const node = nodes.get(id);
        if (node.type === 'object') refreshObject(node);
        else refreshLines(node);
      }
      for (const node of elementDirty) {
        if (!dirty.has(node.id)) refreshObject(node, true);
        node.dirtyElements.clear();
      }
      elementDirty.clear();
      applyPendingSelectionOutlines();
      highlight.apply();
      dirty.clear();
      const refreshEnd = onFrame ? performance.now() : 0;
      batches.prepare(now, pendingView.zoom);
      const drawStart = onFrame ? performance.now() : 0;
      const draws = drawBackend(renderer, batches.scene, camera);
      if (stats.disposed) return;
      if (captured) {
        const canvas = renderer.domElement;
        if (captured.width !== canvas.width || captured.height !== canvas.height) {
          captured.width = canvas.width;
          captured.height = canvas.height;
        }
        captured.getContext('2d').drawImage(canvas, 0, 0);
      }
      published = {...pendingView};
      publishedAt = now;
      if (cameraChanged || viewport.animating) viewport.published(published);
      stats.frames++;
      if (stats.frames === 1) resolveReady();
      if (animations.size || targetDirty.size || viewport.animating) request();
      if (onFrame) {
        const submitted = performance.now();
        const logical = Array.from(logicalChanges);
        logicalChanges.clear();
        onFrame({timestamp: now, submitted, prepareMs: drawStart - start, drawMs: submitted - drawStart,
          cameraMs: cameraEnd - start, valuesMs: valuesEnd - cameraEnd, refreshMs: refreshEnd - valuesEnd,
          batchMs: drawStart - refreshEnd,
          applied, effects, logical, pending: targetDirty.size, draws, view: {...published}});
      }
    } catch (error) {
      const unhandled = stats.frames > 0 && !errors.observed;
      dispose(error);
      if (unhandled) throw error;
    }
  }

  function resize() {
    if (stats.disposed) return;
    viewport.resize(container.clientWidth, container.clientHeight);
    if (!published) request();
  }

  function point(event, view) {
    const box = renderer.domElement.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    if (x < 0 || y < 0 || x >= box.width || y >= box.height) return null;
    return {x: x * view.width / box.width, y: y * view.height / box.height};
  }

  const listeners = {
    wheel(event) {
      if (!pointer.wheelEnabled() || (viewport.wheelActivationModifier === 'control' && !event.ctrlKey && !event.metaKey)) return;
      const p = point(event, pendingView);
      if (!p || !Number.isFinite(event.deltaY)) return;
      const factor = Math.exp(Math.max(-700, Math.min(700, -event.deltaY * .001)));
      if (viewport.wheelZoomBy(factor, [p.x, p.y])) event.preventDefault();
    },
  };

  try {
    buildScene();
    unsubscribe = core.subscribe(change => {
      for (const id of change.ids) {
        const node = nodes.get(id);
        if (!node) continue;
        const geometryChanged = change.reason === 'objects' ? change.geometryIds?.has(id)
          : change.reason === 'geometry' || change.reason === 'placement';
        const visibilityChanged = change.reason === 'objects' ? change.visibilityIds?.has(id)
          : change.reason === 'visibility';
        if (geometryChanged || visibilityChanged) dirty.add(id);
        if (node.type !== 'object') continue;
        if (geometryChanged) geometryDirty.add(node);
        if (visibilityChanged) visibilityDirty.add(id);

        const keys = change.keys?.get(id);
        if (keys) {
          if (!geometryChanged && !visibilityChanged && updateOffscreenLabels(node, keys, change.revision)) continue;
          let pending = targetDirty.get(id);
          for (const key of keys) {
            if (!node.dependencies.has(key)) continue;
            if (!pending) {
              pending = {keys: [], revision: change.revision};
              targetDirty.set(id, pending);
            }
            pending.revision = change.revision;
            if (!pending.keys.includes(key)) pending.keys.push(key);
          }
          // A compound move and input update must reach this owner together,
          // even when other objects exhaust the frame's value budget.
          if (geometryChanged && pending) visibilityDirty.add(id);
        }
      }
      if (dirty.size || targetDirty.size) request();
    });
  } catch (error) {
    dispose(error);
    throw error;
  }

  openBackend(backend, capture, pixelRatio, dispose, lifetime.signal).then(({renderer: candidate, actual, release}) => {
    if (stats.disposed) {
      release().catch(() => {});
      return;
    }
    renderer = candidate;
    releaseBackend = release;
    stats.backend = actual;
    if (capture && (actual === 'webgpu' || !renderer.getContext().getContextAttributes().preserveDrawingBuffer)) {
      captured = document.createElement('canvas');
    }
    renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;touch-action:none';
    if (ariaLabel !== undefined) renderer.domElement.setAttribute('aria-label', ariaLabel);
    container.appendChild(renderer.domElement);
    observer = new ResizeObserver(resize);
    observer.observe(container);
    pointer.mount(renderer.domElement);
    for (const [name, listener] of Object.entries(listeners)) {
      renderer.domElement.addEventListener(name, listener, {passive: name !== 'wheel'});
    }
    resize();
  }).catch(dispose);

  const subscriptions = {
    click: clicks.subscribe,
    selectionchange: selection.subscribe,
    objectschange: core.onObjectsChange,
    gesture: pointer.api.onGesture,
    hover: pointer.api.onHover,
    tooltip: pointer.api.onTooltip,
    camerasettled: viewport.onSettled,
    error: errors.subscribe,
  };
  const handle = {
    objects: core.objects,
    structure: core.structure,
    camera: viewport.camera,
    selection: selection.api,
    interaction: Object.freeze({configure: pointer.setInteraction, cancelGesture: pointer.cancel}),
    highlight: highlight.api,
    /**
     * @template {keyof import('./viewer-signal.mjs').ViewerEvents} E
     * @param {E} type
     * @param {(event: import('./viewer-signal.mjs').ViewerEvents[E]) => void} listener
     * @returns {() => void}
     */
    on(type, listener) {
      if (stats.disposed) throw new Error('DISPOSED');
      if (typeof type !== 'string' || !Object.hasOwn(subscriptions, type) || typeof listener !== 'function') throw new TypeError('INVALID_VIEWER_SUBSCRIPTION');
      return subscriptions[type](listener);
    },
    ready,
    dispose() { dispose(); },
  };
  if (!diagnostics) return Object.freeze(handle);

  const publicStats = {};
  for (const key of Object.keys(stats)) {
    Object.defineProperty(publicStats, key, {enumerable: true, get: () => stats[key]});
  }
  Object.freeze(publicStats);
  const inspection = Object.freeze({
    core, stats: publicStats, setCamera: viewport.setCamera,
    get canvas() { return renderer?.domElement ?? null; },
    get frameCanvas() { return captured ?? renderer?.domElement ?? null; },
    snapshot() {
      const view = published ?? pendingView;
      return {
        stats: {...stats}, selected: stats.disposed ? null : selection.primary(),
        selectedIds: stats.disposed ? [] : selection.api.get(),
        camera: {zoom: view.zoom, pan: {x: view.x, y: view.y}},
        renderer: {...renderer?.info.memory},
        assets: [...images].map(([id, image]) => ({id, ready: image.ready, failed: image.failed})),
        objects: pickOrder.map(node => {
          const display = {...node.display};
          for (const [key, tween] of node.tweens) {
            if (tween.gpu) display[key] = interpolate(tween, publishedAt, animationMs);
          }
          return {id: node.id, display, visible: node.visible, elements: node.elements.map(({definition, mesh, text}) => {
            const motion = mesh.userData.heightMotion;
            const from = Math.abs(mesh.scale.y);
            const height = motion ? interpolate({from, to: Math.abs(motion.height), start: motion.start}, publishedAt, animationMs) : from;
            const visible = node.visible && mesh.visible && height > 0;
            const value = !visible && definition.kind === 'text' ? resolve(definition.text, node.target) : text;
            return {id: definition.id, visible, width: mesh.scale.x, height, text: value == null ? value : String(value)};
          })};
        }),
      };
    },
  });
  return Object.freeze({...handle, diagnostics: inspection});
}
