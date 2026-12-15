import {createViewport} from './viewport.mjs';
import {createViewerListenerBoundary, createViewerSignal} from './viewer-signal.mjs';
import {intersectsLabelWindow, labelWindow} from './camera-geometry.mjs';
import {readElementMembership, readElementValues, readObjectBinding, readObjectGeometry, readPaintEntries} from './geometry-reader.mjs';
import * as THREE from 'three';
import {createDocumentCore} from './core.mjs';
import {createEditorSession, projectGridVacancies} from './editor.mjs';
import {boundsInFrame, frameCorners} from './editor-transform.mjs';
import {createEditorTransformControls} from './editor-transform-controls.mjs';
import {transformPoint} from './structure.mjs';
import {autoFrameAxis, frameAnchors, gridBackgroundBorderOutset, layout, needsReadableHalfTurn, projectElement} from './element-geometry.mjs';
import {createOrderedBatches, meshBounds} from './rect-batch.mjs';
import {createGlyphAtlas} from './glyph-atlas.mjs';
import {createImageAtlas} from './image-atlas.mjs';
import {defaultTextWeight, loadDefaultFont, textFont} from './default-font.mjs';
import {layoutTextFrame, resolveTextPolicy, textLayout, usesAutoTextFrame} from './text-layout.mjs';
import {trackedGlyphs} from './canvas-text-spacing.mjs';
import {isSvgSource} from './image-source.mjs';
import {drawBackend, openBackend, uploadAtlasTexture} from './three-backend.mjs';
import {createSelectionModel} from './selection-model.mjs';
import {connectionFootprints, pickConnectionBox, pickConnectionPoint} from './connection-picking.mjs';
import {createSelectionPicker} from './selection-picking.mjs';
import {createSelectionPointer, selectionInteraction} from './selection-pointer.mjs';
import {createViewHighlight} from './view-highlight.mjs';
import {appendLineStroke, connectionStrokePaths} from './line-stroke.mjs';
import {normalizeStoredLine, sameStoredAppearance} from './stored-appearance.mjs';
import {canInterpolateHeightOnGpu, gpuHeightProgress, heightAnimationMs, heightProgress} from './height-motion.mjs';
import {liveStyleFields} from './element-patch.mjs';
import {compileZoomRules, resolveZoomStyle} from './zoom-rules.mjs';
import {applyRectangleFill} from './rectangle-style.mjs';

const layer = {side: THREE.DoubleSide, transparent: true, depthTest: false, depthWrite: false};
const baseLabelTexels = 256;
const minTexelsPerEm = 32;
const detailLabelMinScreenEm = 128;
const detailLabelQuietMs = 100;
const detailLabelByteLimit = 24 * 1024 ** 2;
const detailLabelNewTexturesPerFrame = 8;
const detailLabelPreparationMs = 2;
const bulkValueUpdateCount = 1024;
const opaqueHex = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function samePlacement(before, after) {
  return before.x === after.x && before.y === after.y && before.angle === after.angle &&
    before.width === after.width && before.height === after.height &&
    (before.placement === null) === (after.placement === null);
}

function changedStructureIds(previous, next) {
  const changed = new Set();
  const commonLength = Math.min(previous.length, next.length);
  let index = 0;
  // Common case: placement edits and append/remove preserve the row order up
  // to the first insertion or deletion. Only index the remaining rows.
  for (; index < commonLength; index++) {
    if (previous[index].id !== next[index].id) break;
    if (!sameStoredAppearance(previous[index], next[index])) changed.add(next[index].id);
  }
  if (index === commonLength) {
    const longer = previous.length > next.length ? previous : next;
    for (; index < longer.length; index++) changed.add(longer[index].id);
  } else {
    const remaining = new Map();
    for (let i = index; i < previous.length; i++) remaining.set(previous[i].id, previous[i]);
    for (; index < next.length; index++) {
      const row = next[index];
      if (!sameStoredAppearance(remaining.get(row.id), row)) changed.add(row.id);
      remaining.delete(row.id);
    }
    for (const id of remaining.keys()) changed.add(id);
  }
  return changed;
}

function intersectsUpdateWindow(node, window) {
  if (!node.visible) return false;
  const {x, y, width, height, angle} = node.placement;
  if (width === undefined || height === undefined) return true;
  if (!angle) return x <= window.right && x + width >= window.left &&
    y <= window.bottom && y + height >= window.top;
  let bounds = node.updateBounds;
  if (!bounds) {
    const radians = node.group.rotation.z;
    const c = Math.cos(radians), s = Math.sin(radians);
    const dx = width * c, dy = width * s, ex = -height * s, ey = height * c;
    bounds = node.updateBounds = {
      left: x + Math.min(0, dx) + Math.min(0, ex), right: x + Math.max(0, dx) + Math.max(0, ex),
      top: y + Math.min(0, dy) + Math.min(0, ey), bottom: y + Math.max(0, dy) + Math.max(0, ey),
    };
  }
  return intersectsLabelWindow(bounds, window);
}

function changesAutoTextFrame({definition, autoFrame}, key) {
  return autoFrame && definition.id === key;
}

function interpolate({from, to, start, gpu}, now, duration) {
  const fraction = gpu ? gpuHeightProgress(now, start, duration) : heightProgress(now, start, duration);
  return fraction === 1 ? to : from + (to - from) * fraction;
}

function normalized(value) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

function rectMaterial(color = '#ffffff', radius = 0, opacity = 1, selectionStrokeCssPx = 0, border = {}) {
  const material = new THREE.MeshBasicMaterial(layer);
  material.opacity = opacity;
  const style = {radius, color: new THREE.Color(), fillOpacity: 1, selectionStrokeCssPx,
    borderColor: new THREE.Color(border.color ?? '#ffffff'), borderWidth: border.width ?? 0};
  applyRectangleFill(style, color);
  material.userData.rectangle = style;
  return material;
}

function placeMesh(mesh, {x, y, width, height}) {
  mesh.position.set(x + width / 2, y + height / 2, 0);
  mesh.scale.set(width, -height, 1);
}

function readableTextTurn(angle, view) {
  if (!angle) return needsReadableHalfTurn(view.cos, view.sin) ? Math.PI : 0;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return needsReadableHalfTurn(cos * view.cos - sin * view.sin, sin * view.cos + cos * view.sin) ? Math.PI : 0;
}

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

export function createViewer(container, options) {
  return mountViewer(container, options);
}

export function createEditor(container, mapData, options) {
  return mountViewer(container, options, undefined, createEditorSession(mapData));
}

export function mountViewer(container, options = {}, diagnostics, editor) {
  const {
    structure, appearance, metadata,
  } = editor?.document ?? options;
  const transformOptions = editor ? options.transformControls : undefined;
  const canSelectNonInteractive = editor ? options.canSelectNonInteractive : undefined;
  const {
    ariaLabel, selectionOutlineColor = transformOptions ? '#1099ff' : '#ef6c00',
    pixelRatio = Math.min(devicePixelRatio, 2), backend = 'auto',
  } = options;
  const {capture = false, onFrame, initialCamera, imageAtlas: useImageAtlas = true, depthOcclusion = true} = diagnostics ?? {};
  if ((ariaLabel !== undefined && typeof ariaLabel !== 'string') || !container?.appendChild ||
      !Number.isFinite(pixelRatio) || pixelRatio <= 0 || !['auto', 'webgpu', 'webgl2'].includes(backend)) {
    throw new Error('INVALID_VIEWER_OPTIONS');
  }
  const edgePan = editor ? options.edgePan : undefined;
  if (edgePan !== undefined && ![edgePan?.distance, edgePan?.speed].every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('INVALID_EDITOR_EDGE_PAN');
  }
  if (canSelectNonInteractive !== undefined && typeof canSelectNonInteractive !== 'function') {
    throw new Error('INVALID_EDITOR_SELECTION_POLICY');
  }
  if (transformOptions !== undefined && typeof transformOptions !== 'boolean' &&
      (!transformOptions || typeof transformOptions !== 'object' || Array.isArray(transformOptions) ||
        Object.keys(transformOptions).some(key => !['keepAspectRatio', 'canResize', 'canRotate'].includes(key) ||
          typeof transformOptions[key] !== 'function'))) throw new Error('INVALID_EDITOR_TRANSFORM_CONTROLS');
  const interaction = selectionInteraction(transformOptions ? {
    resolveSelectionTarget: id => core.structure.get(id)?.gridId ?? id,
    isSelectable: id => !core.structure.get(id)?.attributes?.editorLocked,
    resolveGesture: ({objectId, modifiers, drag, operation}) => {
      if (drag !== 'pan') return;
      return modifiers.shift ? {drag: 'box', operation: 'add', clearOnBlankClick: 'never'} :
        {drag: objectId ? 'pan' : 'box', operation};
    },
    resolvePointSelection: ({objectId, selected, modifiers}) => modifiers.shift
      ? selected.includes(objectId) ? selected.filter(id => id !== objectId) : [...selected, objectId]
      : undefined,
    ...options.interaction,
  } : options.interaction);
  const viewName = editor ? 'layoutView' : options.view ?? 'layoutView';
  function readZoomPolicy(rules) {
    if (viewName !== 'layoutView') throw new Error('ZOOM_RULES_LAYOUT_REQUIRED');
    return compileZoomRules(rules);
  }
  let zoomPolicy = options.zoomRules === undefined ? undefined : readZoomPolicy(options.zoomRules);
  let zoomBand;
  let zoomGestureChanges;
  let core = createDocumentCore({
    structure, appearance,
    ...(metadata === undefined ? {} : {metadata}),
  }, viewName, measureText, options.palette);
  let gridVacancyPreview;
  const stringPreviews = new Set();
  let renderedDocument = editor?.document;
  let viewDirty = true;
  let viewport, outlineColor;
  try {
    const color = selectionOutlineColor && typeof selectionOutlineColor === 'object'
      ? core.resolveColorToken(selectionOutlineColor, 'options.selectionOutlineColor')
      : selectionOutlineColor;
    // Three leaves the previous channels untouched for an unrecognized color string.
    outlineColor = new THREE.Color(NaN, NaN, NaN);
    if (typeof color === 'string') outlineColor.setStyle(color.trim());
    if (!Number.isFinite(outlineColor.r)) throw new Error('INVALID_SELECTION_OUTLINE_COLOR');
    viewport = createViewport({initialCamera, camera: options.camera}, {
      bounds: (...args) => core.viewBounds(...args), geometryPending: true,
      request() { viewDirty = true; request(); },
      alive() { if (stats.disposed) throw new Error('DISPOSED'); },
    });
  } catch (error) {
    core.dispose();
    throw error;
  }
  // The standalone core owns its lifetime. A mounted core closes with its viewer.
  let releaseCore = core.dispose;
  core.dispose = () => dispose();
  Object.freeze(core);
  const lifetime = new AbortController();
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, 1, 0, 1, -100, 100);
  const plane = new THREE.PlaneGeometry(1, 1);
  const imageAtlas = useImageAtlas
    ? createImageAtlas(texture => uploadAtlasTexture(renderer, texture), request, pixelRatio, viewport.zoomRange)
    : undefined;
  const batches = createOrderedBatches(plane, imageAtlas, pixelRatio);
  let assets = core.assets();
  const images = new Map();
  let lineColorContext;
  const unusedImages = new Set();
  const labelTextures = new Map();
  let unclaimedLabelTextures = false;
  const pendingLabelDetails = new Set();
  let labelDetailTimer;
  let labelDetailAfter = 0;
  const glyphAtlas = createGlyphAtlas();
  const glyphLayouts = new Map();
  let textMeasureContext;
  let textMeasureWeight;
  let textMeasureSpacing = 0;
  const labels = new Set();
  const nodes = new Map();
  const pickOrder = [];
  const selectableConnections = [];
  const dirty = new Set();
  const targetDirty = new Map();
  const immediateHeights = new Map();
  const elementDirty = new Set();
  const visibilityDirty = new Set();
  const geometryDirty = new Set();
  const membershipDirty = new Set();
  const animations = new Set();
  const stats = {frames: 0, objectRefreshes: 0, elementRefreshes: 0, textUploads: 0, labelDetailBytes: 0,
    glyphPages: 0, glyphLabels: 0, glyphInstances: 0, orderBuilds: 1, assetErrors: 0, backend: null, disposed: false};
  const pendingView = viewport.pending;
  let published;
  let retainedCameraView;
  let publishedAt = 0;
  let renderer;
  let releaseBackend;
  let captured;
  let observer;
  let unsubscribe;
  let unsubscribeObjects;
  let editorObjectRevision = 0;
  let raf = null;
  let fontReady;
  let fontPending = false;
  let pendingSelectionOutlines;
  const aliases = new Map();
  const gridNodes = new Map();
  let boxSelection;
  const transformControls = transformOptions ? createEditorTransformControls({
    document: container.ownerDocument,
    color: () => '#' + outlineColor.getHexString(),
    getSelection: () => boxSelection ? [...boxSelection] : selection.api.get(),
    getTarget: transformTarget,
    keepAspectRatio: transformOptions.keepAspectRatio,
    preview: operations => core.previewEditorGeometry(editor.geometryRows(operations)),
    reset: ids => core.previewEditorGeometry(editor.geometryRows(ids, true)),
    commit: operations => editor.transaction(operations),
    request,
    edgePan,
    pan: (x, y) => viewport.dragPanBy([x, y]),
    canTransform: () => editorMoveEnabled,
    canvasPressed: () => pointer.pressed,
    cancelCanvasGesture: () => pointer.cancel(),
  }) : undefined;
  let editorMoveEnabled = interaction.moveObjects;

  function visibleObjectFrame(node) {
    if (!node?.visible) return null;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const {definition, mesh, text, autoFrame, autoLabel, zoomStyle} of node.elements) {
      if (zoomStyle?.visible === false) continue;
      if (definition.kind === 'text' ? definition.visible === false || !text : !mesh.visible) continue;
      const halfWidth = Math.abs(mesh.scale.x) / 2, halfHeight = Math.abs(mesh.scale.y) / 2;
      if (!halfWidth || !halfHeight) continue;
      let {x, y} = mesh.position;
      if (node.hitByAppearance && node.elements.length === 1 && autoFrame && autoLabel) {
        const {inkLeft, inkTop, inkWidth, inkHeight} = autoLabel.positioned;
        const facing = definition.orientation === 'readable' && readableTextTurn(node.group.rotation.z, pendingView) ? -1 : 1;
        // Retain the line box size for picking, with equal room around the visible text.
        if (inkWidth > 0 && autoFrameAxis(definition.frame?.width, node.placement.width))
          x += facing * (inkLeft + inkWidth / 2 - halfWidth);
        if (inkHeight > 0 && autoFrameAxis(definition.frame?.height, node.placement.height))
          y += facing * (inkTop + inkHeight / 2 - halfHeight);
      }
      left = Math.min(left, x - halfWidth);
      top = Math.min(top, y - halfHeight);
      right = Math.max(right, x + halfWidth);
      bottom = Math.max(bottom, y + halfHeight);
    }
    if (left === Infinity) return null;
    return {...transformPoint(node.placement, left, top), width: right - left, height: bottom - top,
      angle: node.placement.angle ?? 0};
  }

  function objectTransformFrame(node) {
    const frame = visibleObjectFrame(node);
    if (frame || !node?.visible || !node.placement.width || !node.placement.height) return frame;
    // A placed object's structural hit remains usable when its decoration is hidden.
    return node.elements.some(element => element.zoomStyle?.visible === false) ? node.placement : null;
  }

  function transformFrame(row, node, cells) {
    if (row?.kind === 'connection' && row.attributes?.display === 'string') {
      const vertices = node?.stroke?.userData.strokeQuads;
      if (!node?.group.visible || !vertices?.length) return null;
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      for (let i = 0; i < vertices.length; i += 2) {
        const x = vertices[i], y = vertices[i + 1];
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
      return {x: left, y: top, angle: 0, width: right - left, height: bottom - top};
    }
    if (!row?.placement || !['object', 'grid', 'cell'].includes(row.kind)) return null;
    return cells ? boundsInFrame(cells.flatMap(cell => {
      const frame = objectTransformFrame(cell);
      return frame ? frameCorners(frame) : [];
    }), row.placement) : node?.hitByAppearance ? node.hitFrame : objectTransformFrame(node);
  }

  function transformTarget(id) {
    const row = core.structure.get(id), node = nodes.get(id), cells = gridNodes.get(id);
    const frame = transformFrame(row, node, cells);
    if (!frame) return null;
    if (row.kind === 'connection') return {id, kind: row.kind, frame, move: false, resize: false, rotate: false};
    const display = row.attributes?.display;
    const elements = node?.elements;
    const defaultResize = display === 'rect' || display === 'image' ||
      (display === undefined && elements?.length === 1 &&
        ['rect', 'image'].includes(elements[0].definition.kind));
    const eligible = (node?.interactive || cells?.some(cell => cell.interactive && cell.visible)) &&
      !row.attributes?.editorLocked;
    return {id, kind: row.kind, frame, placement: row.placement, bounds: row.bounds ?? frame,
      move: eligible && row.kind !== 'cell',
      resize: eligible && row.kind === 'object' && (transformOptions.canResize?.(row) ?? defaultResize),
      rotate: eligible && row.kind !== 'cell' && (transformOptions.canRotate?.(row) ?? true)};
  }

  function getTransformBounds(id) {
    const frame = transformFrame(core.structure.get(id), nodes.get(id), gridNodes.get(id));
    if (!frame) return undefined;
    const {x, y, width, height} = frame.angle ? boundsInFrame(frameCorners(frame), {x: 0, y: 0}) : frame;
    return {x, y, width, height};
  }

  function isNodeSelected(node) {
    return !transformControls && node.interactive && (selection.has(node.selectionId) ||
      (node.gridId !== undefined && selection.has(node.gridId)));
  }
  function setSelectionOutline(id) {
    const node = nodes.get(id);
    if (node?.pickFootprints) dirty.add(id);
    if (node?.interactive && node.selectionId === id) {
      batches.setSelectionOutlineVisible(node.selectionOutline, isNodeSelected(node));
    }
    const others = aliases.get(id);
    if (others) for (const alias of others) {
      if (alias.interactive) batches.setSelectionOutlineVisible(alias.selectionOutline, isNodeSelected(alias));
    }
    const cells = gridNodes.get(id);
    if (cells) for (const cell of cells) {
      if (cell.interactive) batches.setSelectionOutlineVisible(cell.selectionOutline, isNodeSelected(cell));
    }
  }
  function applyPendingSelectionOutlines() {
    if (!pendingSelectionOutlines) return;
    const {added, removed} = pendingSelectionOutlines;
    pendingSelectionOutlines = undefined;
    for (const id of added) setSelectionOutline(id);
    for (const id of removed) setSelectionOutline(id);
  }
  function isInteractiveSelection(id) {
    const node = nodes.get(id);
    return Boolean(node?.pickFootprints) || (node?.interactive && node.selectionId === id) ||
      aliases.get(id)?.some(alias => alias.interactive) || gridNodes.get(id)?.some(cell => cell.interactive);
  }
  const selection = createSelectionModel({
    isSelectableId(id) {
      if (isInteractiveSelection(id)) return true;
      if (!canSelectNonInteractive) return false;
      const row = core.structure.get(id);
      return Boolean(row?.placement && canSelectNonInteractive(row) === true);
    },
    invalidate(added, removed) {
      transformControls?.cancel();
      transformControls?.invalidate();
      // Keep one delta until the draw. If callers edit selection again before
      // then, fold the previous delta into the CPU instance buffer first.
      applyPendingSelectionOutlines();
      pendingSelectionOutlines = {added, removed};
      request();
    },
  });
  function setNodeHighlight(node, highlighted) {
    node.highlighted = highlighted;
    for (const element of node.elements) batches.setHighlightTarget(element.mesh, highlighted);
  }
  const highlight = createViewHighlight({request, setDimMultiplier: value => batches.setDimMultiplier(value),
    setTarget(id, highlighted) {
      const node = nodes.get(id);
      if (node?.selectionId === id) setNodeHighlight(node, highlighted);
      const others = aliases.get(id);
      if (others) for (const alias of others) setNodeHighlight(alias, highlighted);
    },
  });
  const picker = createSelectionPicker(pickOrder, () => publishedAt, heightAnimationMs);
  const clicks = createViewerSignal();
  const errors = createViewerSignal();
  const editorObjects = editor && createViewerSignal();
  const publicListeners = createViewerListenerBoundary();
  function beginMove(id) {
    const ids = selection.has(id) ? selection.api.get() : [id];
    const origins = [];
    for (const objectId of ids) {
      const target = core.structure.get(objectId);
      if (!target || !['object', 'grid'].includes(target.kind) || !target.placement ||
          target.attributes?.editorLocked || (canSelectNonInteractive && !isInteractiveSelection(objectId))) return null;
      origins.push(target);
    }
    const singlePlacement = origins.length === 1 ? origins[0].placement : undefined;
    const origin = singlePlacement && options.resolveMoveOrigin?.({x: singlePlacement.x, y: singlePlacement.y});
    if (origin !== undefined && (!Number.isFinite(origin?.x) || !Number.isFinite(origin?.y))) {
      throw new Error('EDITOR_INVALID_MOVE_ORIGIN');
    }
    let positions = origins;
    return {
      targets: ids,
      preview(dx, dy, modifiers) {
        const delta = options.resolveMoveDelta?.({x: dx, y: dy, modifiers});
        if (delta !== undefined) {
          if (!Number.isFinite(delta?.x) || !Number.isFinite(delta?.y)) throw new Error('EDITOR_INVALID_MOVE_DELTA');
          dx = delta.x;
          dy = delta.y;
        } else if (!options.resolveMoveDelta && transformControls && modifiers.shift) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        positions = origins.map(row => {
          const {x, y} = origin ?? row.placement;
          return {...row, placement: {...row.placement, x: x + dx, y: y + dy}};
        });
        core.previewEditorGeometry(positions);
      },
      cancel() {
        if (!stats.disposed) core.previewEditorGeometry(origins);
      },
      commit() {
        try {
          editor.transaction(positions.map(({id, kind, placement: {x, y}}) =>
            ({type: kind === 'grid' ? 'transform-grid' : 'transform-object', id, placement: {x, y}})));
        } catch (error) {
          core.previewEditorGeometry(origins);
          throw error;
        }
      },
    };
  }
  const pointerPicker = {
    point(point, pickConnections, view, filter, purpose) {
      const hit = picker.point(point, filter, purpose);
      return hit ?? (editor && pickConnections
        ? pickConnectionPoint(selectableConnections, point, view.zoom, filter, purpose) : null);
    },
    box(a, b, partial, filter, view, pickConnections) {
      const ids = picker.box(a, b, partial, filter, view);
      if (editor && pickConnections) ids.push(...pickConnectionBox(selectableConnections, a, b, partial, filter, view));
      return ids;
    },
    stroke: picker.stroke,
  };
  const pointer = createSelectionPointer({interaction, selection, view: () => published,
    picker: pointerPicker,
    ...(editor ? {beginMove, edgePan} : {}),
    ...(transformControls && {
      selectionFrameTarget: transformControls.selectionAt,
      canStart: () => !transformControls.active,
    }),
    onClick(event) { if (clicks.observed) clicks.emit(Object.freeze(event)); },
    pan(dx, dy) { viewport.dragPanBy([dx, dy]); },
  });
  if (transformControls) {
    pointer.api.onGesture(({gesture, phase, selected}) => {
      if (gesture !== 'box') return;
      boxSelection = phase === 'update' ? new Set(selected) : undefined;
      transformControls.invalidate();
      request();
    });
  }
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
    if (!stats.disposed && renderer && !fontPending && raf === null) raf = requestAnimationFrame(frame);
  }

  function prepareFont() {
    if (fontReady) return;
    fontPending = true;
    fontReady = loadDefaultFont(document).then(() => {
      fontPending = false;
      request();
    });
    fontReady.catch(dispose);
  }

  function releaseImage(image) {
    image.cancel?.();
    imageAtlas?.release(image.texture);
    image.texture.dispose();
    images.delete(image.key);
  }

  function releaseProjection() {
    retainedCameraView = undefined;
    stringPreviews.clear();
    picker.dispose();
    aliases.clear();
    gridNodes.clear();
    pendingSelectionOutlines = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
    unsubscribeObjects?.();
    unsubscribeObjects = undefined;
    scene.traverse(node => node.material?.dispose());
    clearTimeout(labelDetailTimer);
    labelDetailTimer = undefined;
    pendingLabelDetails.clear();
    unclaimedLabelTextures = false;
    for (const label of labelTextures.values()) disposeRasterLabel(label);
    labelTextures.clear();
    labels.clear();
    batches.dispose();
    imageAtlas?.dispose();
    for (const image of images.values()) releaseImage(image);
    glyphAtlas.dispose();
    glyphLayouts.clear();
    if (textMeasureContext) textMeasureContext.canvas.width = textMeasureContext.canvas.height = 0;
    textMeasureContext = undefined;
    textMeasureWeight = undefined;
    stats.glyphPages = stats.glyphLabels = stats.glyphInstances = 0;
    releaseCore();
    scene.clear();
    unusedImages.clear();
    nodes.clear();
    pickOrder.length = 0;
    selectableConnections.length = 0;
    animations.clear();
    targetDirty.clear();
    immediateHeights.clear();
    elementDirty.clear();
    visibilityDirty.clear();
    geometryDirty.clear();
    membershipDirty.clear();
    logicalChanges?.clear();
    dirty.clear();
  }

  function dispose(error) {
    if (stats.disposed) return;
    rejectReady(error ?? new Error('DISPOSED'));
    viewport.dispose(error ? 'failed' : 'cancelled');
    stats.disposed = true;
    published = undefined;
    zoomPolicy = zoomBand = zoomGestureChanges = undefined;
    transformControls?.dispose();
    pointer.dispose();
    selection.dispose();
    highlight.dispose();
    if (raf !== null) cancelAnimationFrame(raf);
    raf = null;
    editor?.close();
    observer?.disconnect();
    observer = undefined;
    const canvas = renderer?.domElement;
    releaseProjection();
    lineColorContext = undefined;
    plane.dispose();
    lifetime.abort();
    releaseBackend?.().catch(() => {});
    releaseBackend = undefined;
    renderer = undefined;
    canvas?.remove();
    container = null;
    if (captured) captured.width = captured.height = 0;
    captured = undefined;
    clicks.clear();
    editorObjects?.clear();
    try {
      if (error && stats.frames > 0) errors.emit(error);
    } finally {
      errors.clear();
      publicListeners.clear();
    }
  }

  function meshFor(material, group, kind = 'rect', dimsWithBackground = false, before) {
    const mesh = new THREE.Mesh(plane, material);
    mesh.renderOrder = before ? before.renderOrder : order++;
    mesh.frustumCulled = false;
    group.add(mesh);
    batches.track(mesh, kind, dimsWithBackground, before);
    return mesh;
  }

  function requestImage(image) {
    const source = new Image();
    if (!/^data:/i.test(image.source)) source.crossOrigin = 'anonymous';
    function detach() {
      source.onload = source.onerror = null;
      image.cancel = null;
    }
    function complete(failed) {
      detach();
      image.ready = !failed;
      image.failed = failed;
      if (failed) stats.assetErrors++;
      else {
        image.texture.image = source;
        image.texture.needsUpdate = true;
      }
      for (const id of image.owners.keys()) dirty.add(id);
      request();
    }
    image.cancel = () => {
      detach();
      source.removeAttribute('src');
    };
    source.onload = () => complete(false);
    source.onerror = () => complete(true);
    source.src = image.source;
  }

  function loadImage(key, objectId, authored = false) {
    let image = images.get(key);
    if (!image) {
      const asset = Object.hasOwn(assets, key) ? assets[key] : undefined;
      const source = asset?.source ?? key;
      const texture = new THREE.Texture();
      texture.colorSpace = THREE.SRGBColorSpace;
      if (imageAtlas && isSvgSource(source)) imageAtlas.markSvg(texture);
      image = {key, source, named: Boolean(asset), initialElements: 0, temporary: !authored && !asset,
        owners: new Map(), ready: false, failed: false, texture, cancel: null};
      images.set(key, image);
    }
    if (authored && !image.named) {
      image.initialElements++;
      image.temporary = false;
    }
    image.owners.set(objectId, (image.owners.get(objectId) ?? 0) + 1);
    unusedImages.delete(image);
    if (!image.ready && !image.failed && !image.cancel) requestImage(image);
    return image;
  }

  function setImage(node, element, key) {
    const previous = element.image;
    if (key === previous?.key) return;
    if (previous) {
      const count = previous.owners.get(node.id) - 1;
      if (count) previous.owners.set(node.id, count);
      else previous.owners.delete(node.id);
      if (!previous.owners.size) unusedImages.add(previous);
    }
    element.image = key ? loadImage(key, node.id) : null;
    element.mesh.material.map = element.image?.texture ?? null;
  }

  function refreshImage(node, element) {
    const {definition, mesh} = element;
    if (!mesh.visible) {
      if (element.image?.temporary) setImage(node, element, undefined);
      return;
    }
    setImage(node, element, definition.asset);
    mesh.visible &&= element.image?.ready === true;
  }

  function createElement(node, authored, definition, object, index, before, initial = false) {
    const {kind} = definition;
    const opacity = definition.alpha ?? 1;
    const material = kind === 'rect'
      ? rectMaterial(typeof definition.fill === 'string' ? definition.fill : '#ffffff', definition.radius, opacity, 0, definition.border)
      : new THREE.MeshBasicMaterial({...layer, opacity});
    const mesh = meshFor(material, node.group, kind, !node.highlighted, before);
    const image = initial && kind === 'image' && definition.asset ? loadImage(definition.asset, node.id, true) : null;
    if (image) material.map = image.texture;
    const element = {authored, definition, mesh, image,
      autoFrame: kind === 'text' && usesAutoTextFrame(definition.frame, object),
      textPolicy: kind === 'text' ? resolveTextPolicy(definition) : null,
      alignY: frameAnchors[definition.frame?.anchor ?? 'center'][1],
      text: undefined, textColor: undefined};
    if (zoomBand) {
      element.zoomStyle = resolveZoomStyle(zoomBand, kind, node.id, definition.id);
      if (element.zoomStyle) element.zoomLive = core.styleOverrides(node.id, definition.id);
    }
    if (image?.named === false) element.initialImage = image;
    if (kind === 'text') {
      element.owner = node;
      element.index = index;
      labels.add(element);
    }
    return element;
  }

  function removeElement(node, element, preserveDetail = false) {
    releaseLabel(element, preserveDetail);
    labels.delete(element);
    setImage(node, element, undefined);
    // A direct source is kept for its original elements' reset/visibility
    // paths. After the last one is deleted, only active image users retain it.
    const {initialImage} = element;
    if (initialImage && --initialImage.initialElements === 0) {
      initialImage.temporary = true;
      if (!initialImage.owners.size) unusedImages.add(initialImage);
    }
    batches.untrack(element.mesh);
    element.mesh.removeFromParent();
    element.mesh.material.dispose();
    const key = element.authored.id;
    node.tweens.delete(key);
    immediateHeights.get(node.id)?.delete(key);
  }

  function reconcileElements(node) {
    const authored = readElementMembership(core, node.id);
    const values = readElementValues(core, node.id);
    const surviving = new Set(authored);
    const previous = new Map();
    for (const element of node.elements) {
      if (surviving.has(element.authored)) previous.set(element.authored, element);
      else removeElement(node, element);
    }
    const object = readObjectGeometry(core, node.id);
    const display = Object.create(null);
    const target = Object.create(null);
    const elementIndex = new Map();
    const hitElements = [];
    const sources = [];
    node.elements = authored.map((definition, index) => {
      const key = definition.id;
      const old = previous.get(definition);
      const value = values[key];
      const element = old ?? createElement(node, definition, value, object, index, node.selectionOutline);
      display[key] = old ? node.display[key] : value;
      target[key] = old ? node.target[key] : value;
      elementIndex.set(key, index);
      if (element.definition.kind === 'text') element.index = index;
      if (element.definition.extendHitArea) hitElements.push(element);
      sources.push(element.mesh);
      return element;
    });
    batches.orderBefore(sources, node.selectionOutline);
    node.elementIndex = elementIndex;
    node.hitElements = hitElements.length ? hitElements : undefined;
    node.display = display;
    node.target = target;
    node.dirtyElements.clear();
    elementDirty.delete(node);
    if (!node.tweens.size) animations.delete(node);
    picker.invalidate(node);
    const change = targetDirty.get(node.id);
    change.keys = change.keys.filter(key => elementIndex.has(key));
    visibilityDirty.add(node.id);
  }

  function usesAppearanceForHit(object) {
    const display = object.attributes?.display;
    return Boolean(transformControls && (display === 'rect' || display === 'image' || display === 'text'));
  }

  function isObjectInteractive(runtime, id, object, binding, standalone) {
    return binding.interactive !== false || Boolean(editor && (options.canSelectDecoration
      ? options.canSelectDecoration(runtime.structure.get(id)) === true
      : standalone && !object.attributes.editorLocked));
  }

  function buildNode(entry, before) {
    const group = new THREE.Group();
    scene.add(group);
    let node;
    if (entry.type === 'object') {
      const binding = readObjectBinding(core, entry.id);
      const object = readObjectGeometry(core, entry.id);
      const standalone = usesAppearanceForHit(object);
      const interactive = isObjectInteractive(core, entry.id, object, binding, standalone);
      const selectionId = core.selectionId(entry.id);
      const values = binding.values;
      node = {...entry, group, interactive, selectionId, hitByAppearance: standalone,
        highlighted: highlight.hasSubmitted(selectionId),
        gridId: editor ? object.group : undefined,
        elementIndex: binding.elementIndex, visible: false, placement: null, updateBounds: undefined,
        display: {...values}, target: values, tweens: new Map(), dirtyElements: new Set()};
      node.elements = binding.authored.map((authored, index) =>
        createElement(node, authored, values[authored.id], object, index, before, true));
      node.selectionOutline = meshFor(rectMaterial(outlineColor, 0, 1, 3), group, 'rect', false, before);
      node.selectionOutline.visible = false;
      for (const element of node.elements) {
        if (element.definition.extendHitArea) (node.hitElements ??= []).push(element);
      }
    } else {
      const relation = entry.type === 'relation' ? core.structure.get(entry.id) : null;
      const links = relation?.links;
      const points = entry.style.points;
      node = {...entry, style: structuredClone(entry.style), group, lineGeometryDirty: true, lineColor: undefined};
      if (zoomBand) node.zoomStyle = resolveZoomStyle(zoomBand, 'line', node.id);
      if (editor && relation) node.pickFootprints = [];
      const editableString = editor && relation?.attributes?.display === 'string';
      if (links ? editableString || links.length > 1 : points.length > 2) {
        const material = new THREE.MeshBasicMaterial({...layer, opacity: entry.style.alpha ?? 1});
        const stroke = meshFor(material, group, 'stroke', false, before);
        stroke.userData.strokeQuads = [];
        node.stroke = stroke;
        node.paths = links ? connectionStrokePaths(links) : null;
      } else {
        node.line = links ? links[0] : {a: points[0], b: points[1]};
        const radius = entry.style.cap === 'round' ? (entry.style.width ?? 1) / 2 : 0;
        node.mesh = meshFor(rectMaterial(undefined, radius, entry.style.alpha ?? 1), group, 'rect', false, before);
      }
    }
    nodes.set(entry.id, node);
    dirty.add(entry.id);
  }

  function indexScene(sequence) {
    aliases.clear();
    gridNodes.clear();
    pickOrder.length = selectableConnections.length = 0;
    for (let index = 0; index < sequence.length; index++) {
      const {id} = sequence[index];
      const node = nodes.get(id);
      node.paintIndex = index;
      if (node.type !== 'object') {
        if (node.pickFootprints) selectableConnections.push(node);
        continue;
      }
      pickOrder.push(node);
      if (node.selectionId !== id) {
        if (!aliases.has(node.selectionId)) aliases.set(node.selectionId, []);
        aliases.get(node.selectionId).push(node);
      }
      if (node.gridId !== undefined) {
        if (!gridNodes.has(node.gridId)) gridNodes.set(node.gridId, []);
        gridNodes.get(node.gridId).push(node);
      }
    }
    picker.orderChanged();
  }

  function buildScene() {
    const sequence = readPaintEntries(core);
    for (const entry of sequence) buildNode(entry);
    indexScene(sequence);
  }

  function markElements(node, key) {
    const index = node.elementIndex.get(key);
    if (index !== undefined) markElement(node, index);
  }

  function markElement(node, index) {
    if (!node.dirtyElements.size) elementDirty.add(node);
    node.dirtyElements.add(index);
  }

  function updateElementZoom(node, element, index) {
    const {definition, zoomStyle: previous} = element;
    const next = resolveZoomStyle(zoomBand, definition.kind, node.id, definition.id);
    if (next === previous) return;
    element.zoomStyle = next;
    if (next) element.zoomLive = core.styleOverrides(node.id, definition.id);
    const visibilityChanged = (previous?.visible === false) !== (next?.visible === false);
    if (visibilityChanged) {
      zoomGestureChanges?.add(node.gridId ?? node.id);
      zoomGestureChanges?.add(node.id);
    }
    if (!node.visible) return;
    // The camera already visits labels once for visibility. Appearance-only targets
    // still need to publish their bounds even when the label is outside the viewport.
    if (definition.kind === 'text' && !node.hitByAppearance && viewDirty &&
        previous?.fill === next?.fill && previous?.alpha === next?.alpha) return;
    markElement(node, index);
    // A newly exposed element must use the latest accepted values in this frame.
    if (targetDirty.has(node.id)) visibilityDirty.add(node.id);
  }

  function updateLineZoom(node) {
    const style = resolveZoomStyle(zoomBand, 'line', node.id);
    if (style === node.zoomStyle) return;
    node.zoomStyle = style;
    dirty.add(node.id);
  }

  function updateZoomBand() {
    const next = zoomPolicy.at(pendingView.zoom);
    if (next === zoomBand) return;
    if (editor && (pointer.pressed || transformControls?.active)) zoomGestureChanges = new Set();
    const previous = zoomBand;
    zoomBand = next;
    const owners = new Set();
    const broad = new Map();
    function record({target: {kind, objectId, elementId}}) {
      if (objectId !== undefined) owners.add(objectId);
      else {
        let keys = broad.get(kind);
        if (!keys) broad.set(kind, keys = new Set());
        keys.add(elementId);
      }
    }
    for (const rule of next.rules) if (!previous?.rules.has(rule)) record(rule);
    if (previous) for (const rule of previous.rules) if (!next.rules.has(rule)) record(rule);
    for (const id of owners) {
      const node = nodes.get(id);
      if (node?.type === 'object') {
        for (const [index, element] of node.elements.entries()) updateElementZoom(node, element, index);
      } else if (node) updateLineZoom(node);
    }
    const text = broad.get('text');
    if (text) for (const element of labels) {
      if (!owners.has(element.owner.id) && (text.has(undefined) || text.has(element.definition.id))) {
        updateElementZoom(element.owner, element, element.index);
      }
    }
    if (broad.has('rect') || broad.has('image')) for (const node of pickOrder) {
      if (owners.has(node.id)) continue;
      for (let index = 0; index < node.elements.length; index++) {
        const element = node.elements[index];
        if (element.definition.kind === 'text') continue;
        const keys = broad.get(element.definition.kind);
        if (keys && (keys.has(undefined) || keys.has(element.definition.id))) updateElementZoom(node, element, index);
      }
    }
    if (broad.has('line')) for (const node of nodes.values()) {
      if (node.type !== 'object' && !owners.has(node.id)) updateLineZoom(node);
    }
  }

  function acceptTarget(node, now, visible, keys, revision, immediate, gpuTiming) {
    const next = readElementValues(core, node.id);
    for (const key of keys) {
      const value = next[key];
      const old = node.display[key];
      node.display[key] = value;
      if (value.kind === 'rect') {
        const previous = node.tweens.get(key);
        const animate = visible && node.visible && !immediate?.has(key);
        const height = value.frame?.heightFraction ?? 1;
        const from = animate && previous?.gpu ? interpolate(previous, publishedAt, heightAnimationMs) : old.frame?.heightFraction ?? 1;
        const heightChanged = height !== (node.target[key].frame?.heightFraction ?? 1);
        if (animate && previous && !heightChanged) {
          node.display[key] = {...value, frame: {...value.frame, heightFraction: old.frame.heightFraction}};
        } else if (animate && from !== height) {
          node.display[key] = {...value, frame: {...value.frame, heightFraction: from}};
          node.tweens.set(key, {from, to: height, start: now, revision, started: false,
            gpu: gpuTiming && from >= 0 && from <= 1 && height >= 0 && height <= 1});
        } else node.tweens.delete(key);
      }
      const index = node.elementIndex.get(key);
      if (index !== undefined) {
        const element = node.elements[index];
        if (element.zoomStyle) element.zoomLive = core.styleOverrides(node.id, key);
        markElement(node, index);
      }
    }
    if (!visible || !node.visible) {
      node.tweens.clear();
      node.display = {...next};
    }
    node.target = next;
    if (node.tweens.size) animations.add(node);
    else animations.delete(node);
  }

  function sampleAnimations(now, effects) {
    for (const node of animations) {
      for (const [key, tween] of node.tweens) {
        const {start} = tween;
        const target = node.target[key];
        const complete = now - start >= heightAnimationMs;
        if (tween.gpu) {
          if (effects && !tween.started && gpuHeightProgress(now, start, heightAnimationMs) > 0) {
            effects.push([node.id, tween.revision, key]);
            tween.started = true;
          }
          if (complete) {
            node.display[key] = target;
            node.tweens.delete(key);
            if (target.frame?.heightFraction === undefined) markElements(node, key);
          }
          continue;
        }
        const value = interpolate(tween, now, heightAnimationMs);
        if (complete || !Object.is(value, node.display[key].frame.heightFraction)) {
          node.display[key] = complete ? target : {...target, frame: {...target.frame, heightFraction: value}};
          markElements(node, key);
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

  function prepareAutoLabel(element, object, text) {
    const policy = resolveTextPolicy(element.definition, element.textPolicy);
    const cached = element.autoLabel;
    if (cached && cached.text === text && cached.policy === policy &&
        cached.width === object.width && cached.height === object.height) return cached;
    return element.autoLabel = {text, policy, width: object.width, height: object.height,
      ...layoutTextFrame(text, element.definition, object, measureText, policy)};
  }

  function nextLabelInView(node, element) {
    if (element.zoomStyle?.visible === false) return false;
    // If the submitted geometry would enter the viewport, also apply a queued
    // shrink or deletion now so the former label cannot flash for one frame.
    const submittedInView = labelInView(element.labelBounds);
    if (submittedInView) return true;
    const key = element.definition.id;
    if (!labelViewport || (!element.geometryPending && !element.autoFrame)) return false;
    const keys = targetDirty.get(node.id)?.keys;
    if (!keys?.includes(key)) return false;
    // A queued size change can bring an offscreen label into view.
    const values = readElementValues(core, node.id);
    const definition = values[key] ?? element.definition;
    const rect = usesAutoTextFrame(definition.frame, node.placement)
      ? layoutTextFrame(String(definition.text ?? ''), definition, node.placement, measureText).rect
      : layout(definition.frame, node.placement);
    labelProbe ??= new THREE.Object3D();
    placeMesh(labelProbe, rect);
    labelProbe.parent = node.group;
    const bounds = meshBounds(labelProbe);
    labelProbe.parent = null;
    return labelInView(bounds);
  }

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
      if (replaced && pendingLabelDetails.has(element)) labelDetailAfter = performance.now() + detailLabelQuietMs;
    } else if (element.detailLabel) {
      element.detailLabel = undefined;
      element.labelDetailLevel = 1;
      pendingLabelDetails.delete(element);
      mesh.material.map = label.texture;
      mesh.material.needsUpdate = true;
    }
  }

  function prepareLabelDetails() {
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

  function measureText(text, weight, spacing = 0) {
    if (!textMeasureContext) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      textMeasureContext = canvas.getContext('2d');
      textMeasureContext.textAlign = 'center';
      textMeasureContext.textBaseline = 'alphabetic';
    }
    if (textMeasureWeight !== weight) {
      textMeasureContext.font = textFont(weight);
      textMeasureWeight = weight;
    }
    if (spacing !== textMeasureSpacing) {
      if (!('letterSpacing' in textMeasureContext)) return trackedGlyphs(textMeasureContext, text, spacing);
      textMeasureContext.letterSpacing = `${spacing}px`;
      textMeasureSpacing = spacing;
    }
    const metrics = textMeasureContext.measureText(text);
    if (!spacing || !text) return metrics;
    // Canvas includes tracking after the last glyph in advance, but its ink
    // bounds and centered drawing position still use the Canvas origin.
    return {width: Math.max(0, metrics.width - spacing), advanceWidth: metrics.width, actualBoundingBoxLeft: metrics.actualBoundingBoxLeft,
      actualBoundingBoxRight: metrics.actualBoundingBoxRight, actualBoundingBoxAscent: metrics.actualBoundingBoxAscent,
      actualBoundingBoxDescent: metrics.actualBoundingBoxDescent};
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

  function orientMesh(mesh, object, definition) {
    if (definition.orientation !== 'readable' || (object.angle ?? 0) === 0) {
      mesh.rotation.z = 0;
      return;
    }
    const rectangle = {x: mesh.position.x - mesh.scale.x / 2, y: mesh.position.y + mesh.scale.y / 2,
      width: mesh.scale.x, height: -mesh.scale.y};
    const projected = projectElement(object, definition, rectangle);
    mesh.position.set(projected.x, projected.y, 0);
    mesh.rotation.z = projected.angle;
  }

  function refreshElement(node, element) {
    stats.elementRefreshes++;
    const definition = node.display[element.definition.id] ?? element.definition;
    const {mesh} = element;
    element.geometryPending = false;
    if (definition !== element.definition) {
      const previous = element.definition;
      if (definition.frame !== previous.frame || definition.align !== previous.align) {
        element.rect = undefined;
        element.autoLabel = undefined;
      }
      element.definition = definition;
      if (definition.extendHitArea !== previous.extendHitArea) {
        const candidates = node.elements.filter(candidate => candidate.definition.extendHitArea);
        node.hitElements = candidates.length ? candidates : undefined;
      }
      element.autoFrame = definition.kind === 'text' && usesAutoTextFrame(definition.frame, node.placement);
      element.alignY = frameAnchors[definition.frame?.anchor ?? 'center'][1];
      if (definition.frame !== previous.frame || definition.orientation !== previous.orientation ||
          definition.visible !== previous.visible || definition.extendHitArea !== previous.extendHitArea ||
          (element.autoFrame && (definition.text !== previous.text || definition.font !== previous.font ||
            definition.wrap !== previous.wrap))) picker.invalidate(node);
    }
    const isText = definition.kind === 'text';
    const zoom = element.zoomStyle;
    const live = zoom && element.zoomLive;
    const visible = definition.visible !== false && zoom?.visible !== false;
    const fill = (live & liveStyleFields.fill ? undefined : zoom?.fill) ?? definition.fill;
    const alpha = (live & liveStyleFields.alpha ? undefined : zoom?.alpha) ?? definition.alpha;
    mesh.material.opacity = alpha ?? 1;
    if (definition.kind === 'rect') {
      const style = mesh.material.userData.rectangle;
      style.radius = definition.radius ?? 0;
      style.borderWidth = definition.border?.width ?? 0;
      style.borderOutset = gridBackgroundBorderOutset(viewName, node.placement, definition);
      const borderColor = (live & liveStyleFields.borderColor ? undefined : zoom?.borderColor) ?? definition.border?.color;
      style.borderColor.set(borderColor ?? '#ffffff');
    }
    if (isText) {
      const text = String(definition.text ?? '');
      const autoLabel = element.autoFrame ? prepareAutoLabel(element, node.placement, text) : undefined;
      element.textPolicy = autoLabel?.policy ?? resolveTextPolicy(definition, element.textPolicy);
      const rect = autoLabel?.rect ?? (element.rect ??= layout(definition.frame, node.placement));
      const color = fill ?? '#10243b';
      placeMesh(mesh, rect);
      // A half-turn about the frame center preserves its world extent and hit area.
      mesh.rotation.z = definition.orientation === 'readable' ? readableTextTurn(node.group.rotation.z, pendingView) : 0;
      element.labelBounds = meshBounds(mesh);
      element.inView = zoom?.visible !== false && Boolean(labelInView(element.labelBounds));
      mesh.visible = visible && rect.width > 0 && rect.height > 0 && element.inView && text.length > 0;
      if (mesh.visible) assignLabel(element, text, color, rect.width, rect.height, autoLabel?.positioned);
      else releaseLabel(element);
      element.text = text;
    } else if (definition.kind === 'image') {
      const rect = element.rect ??= layout(definition.frame, node.placement);
      placeMesh(mesh, rect);
      orientMesh(mesh, node.placement, definition);
      mesh.visible = visible && rect.width > 0 && rect.height > 0;
      const tint = (live & liveStyleFields.tint ? undefined : zoom?.tint) ?? definition.tint;
      if (tint !== element.tintValue) {
        element.tintValue = tint;
        mesh.material.color.set(tint ?? 0xffffff);
      }
      if (definition.visible === false || zoom?.visible !== false) refreshImage(node, element);
    } else {
      const fractionSource = definition.frame?.heightFraction;
      const rect = element.rect ??= layout(fractionSource === undefined ? definition.frame :
        {...definition.frame, heightFraction: 1}, node.placement);
      const motion = node.tweens.get(definition.id);
      const gpuMotion = motion?.gpu ? motion : null;
      const fraction = gpuMotion?.from ?? fractionSource;
      const height = fractionSource === undefined ? rect.height : rect.height * normalized(fraction);
      const y = rect.y + element.alignY * (rect.height - height);
      const targetHeight = gpuMotion ? rect.height * normalized(gpuMotion.to) : height;
      mesh.visible = visible && rect.width > 0 && (height > 0 || targetHeight > 0);
      mesh.position.set(rect.x + rect.width / 2, y + height / 2, 0);
      mesh.scale.set(rect.width, -height, 1);
      orientMesh(mesh, node.placement, definition);
      const alignment = .5 - element.alignY;
      mesh.userData.heightMotion = gpuMotion ? {height: targetHeight, shiftY: (targetHeight - height) * alignment,
        start: gpuMotion.start, end: gpuMotion.start + heightAnimationMs} : null;
      const value = fill;
      const color = typeof value === 'string' ? value : '#ffffff';
      if (color !== element.color) {
        element.color = color;
        applyRectangleFill(mesh.material.userData.rectangle, color);
      }
    }
    batches.invalidate(mesh);
  }

  function applyPlacement(node) {
    const object = readObjectGeometry(core, node.id);
    node.placement = object;
    node.updateBounds = undefined;
    picker.invalidate(node);
    node.group.position.set(object.x ?? 0, object.y ?? 0, 0);
    node.group.rotation.z = (object.angle ?? 0) * Math.PI / 180;
  }

  function refreshObject(node, partial = false) {
    stats.objectRefreshes++;
    if (transformControls && (selection.has(node.selectionId) ||
        (node.gridId !== undefined && selection.has(node.gridId)) ||
        boxSelection?.has(node.gridId ?? node.selectionId))) {
      transformControls.invalidate();
    }
    if (partial) {
      if (node.visible) {
        for (const index of node.dirtyElements) refreshElement(node, node.elements[index]);
        if (node.hitByAppearance) refreshHitFrame(node);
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
        if (element.image?.temporary) setImage(node, element, undefined);
        batches.invalidate(element.mesh);
      }
    } else {
      for (const element of node.elements) refreshElement(node, element);
    }
    if (node.hitByAppearance) refreshHitFrame(node);
    placeMesh(node.selectionOutline, {x: 0, y: 0, width: object.width ?? 0, height: object.height ?? 0});
    orientMesh(node.selectionOutline, object, {});
    node.selectionOutline.visible = isNodeSelected(node);
    batches.invalidate(node.selectionOutline);
  }

  function refreshHitFrame(node) {
    const frame = visibleObjectFrame(node);
    node.hitFrame = frame ? {...frame, placement: frame} : null;
    picker.invalidate(node);
  }

  function updateOffscreenLabels(node, keys, revision, next) {
    if (!published || targetDirty.has(node.id)) return false;
    let hasLabels = false;
    for (const key of keys) {
      const index = node.elementIndex.get(key);
      if (index === undefined) continue;
      const element = node.elements[index];
      if (element.geometryPending || element.definition.kind !== 'text' ||
          (node.visible && changesAutoTextFrame(element, key)) ||
          (node.visible && element.inView)) return false;
      hasLabels = true;
    }
    if (!hasLabels) return false;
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
    return transformPoint(object, (object.width ?? 0) / 2, (object.height ?? 0) / 2);
  }

  function refreshLineGeometry(node) {
    if (node.pickFootprints) node.pickFootprints.length = 0;
    if (node.stroke) {
      const quads = node.stroke.userData.strokeQuads;
      quads.length = 0;
      if (node.style.visible !== false) {
        if (node.paths) {
          for (const {ids, closed} of node.paths) {
            const points = ids.map(id => {
              const point = center(id);
              return point ? [point.x, point.y] : null;
            });
            appendLineStroke(quads, points, node.style, closed);
            if (node.pickFootprints) {
              if (closed && points.length) points.push(points[0]);
              connectionFootprints(points, node.style.width ?? 1, node.pickFootprints);
            }
          }
        } else {
          appendLineStroke(quads, node.style.points, node.style);
        }
      }
      return;
    }
    const {line, mesh} = node;
    const a = line.source ? center(line.source) : {x: line.a[0], y: line.a[1]};
    const b = line.target ? center(line.target) : {x: line.b[0], y: line.b[1]};
    mesh.visible = Boolean(a && b);
    if (mesh.visible) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      const width = node.style.width ?? 1;
      if (node.pickFootprints) connectionFootprints([[a.x, a.y], [b.x, b.y]], width, node.pickFootprints);
      const renderedLength = node.style.cap === 'round' || node.style.cap === 'square' ? length + width : length;
      mesh.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, 0);
      mesh.rotation.z = Math.atan2(dy, dx);
      mesh.scale.set(renderedLength, -width, 1);
    }
  }

  function applyLineColor(output, color = '#ffffff') {
    if (opaqueHex.test(color)) {
      output.setStyle(color);
      return;
    }
    if (!lineColorContext) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      lineColorContext = canvas.getContext('2d', {willReadFrequently: true});
    }
    const context = lineColorContext;
    context.fillStyle = '#010203';
    context.fillStyle = color;
    if (context.fillStyle === '#010203') {
      context.fillStyle = '#040506';
      context.fillStyle = color;
      if (context.fillStyle === '#040506') return;
    }
    const normalized = context.fillStyle;
    if (opaqueHex.test(normalized)) {
      output.setStyle(normalized);
      return;
    }
    // Line opacity belongs to style.alpha. Resolve browser color syntax to
    // opaque sRGB before it enters Three's shared rectangle/stroke materials.
    context.fillStyle = `color(from ${normalized} srgb r g b / 1)`;
    context.clearRect(0, 0, 1, 1);
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    output.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
  }

  function refreshLines(node) {
    const mesh = node.stroke ?? node.mesh;
    const zoom = node.zoomStyle;
    const visible = node.style.visible !== false && zoom?.visible !== false;
    const visibilityChanged = node.group.visible !== visible;
    node.group.visible = visible;
    const zoomColor = zoom?.color !== undefined && !(core.styleOverrides(node.id) & liveStyleFields.color)
      ? zoom.color : undefined;
    const color = node.pickFootprints && selection.has(node.id) ? '#' + outlineColor.getHexString()
      : zoomColor ?? node.style.color;
    if (color !== node.lineColor) {
      const materialColor = mesh.material.userData.rectangle?.color ?? mesh.material.color;
      applyLineColor(materialColor, color);
      node.lineColor = color;
    }
    mesh.material.opacity = zoom?.alpha ?? node.style.alpha ?? 1;
    if ((node.lineGeometryDirty || visibilityChanged) && node.pickFootprints &&
        (selection.has(node.id) || boxSelection?.has(node.id))) transformControls?.invalidate();
    if (node.lineGeometryDirty) {
      refreshLineGeometry(node);
      node.lineGeometryDirty = false;
    }
    batches.invalidate(mesh);
  }

  function applyCamera() {
    const {x, y, zoom, width, height, cos, sin} = pendingView;
    const previousView = published ?? retainedCameraView;
    if (previousView?.width !== width || previousView?.height !== height) renderer.setSize(width, height, false);
    camera.left = -x / zoom;
    camera.right = (width - x) / zoom;
    camera.top = -y / zoom;
    camera.bottom = (height - y) / zoom;
    camera.rotation.z = -Math.atan2(sin, cos);
    camera.updateProjectionMatrix();
    const previousWindow = labelViewport;
    labelViewport = zoomPolicy || zoom >= .4 ? labelWindow(pendingView) : null;
    if (previousView && (labelViewport || previousWindow)) {
      const turned = cos !== previousView.cos || sin !== previousView.sin;
      for (const element of labels) {
        const node = element.owner;
        if (!node.visible) continue;
        const inView = Boolean(nextLabelInView(node, element));
        if (inView && element.detailLabel) queueLabelDetail(element, zoom);
        if (inView !== element.inView || (inView && element.labelKey &&
            element.glyphScaleOK !== glyphScaleOK(element, zoom))) {
          markElement(node, element.index);
          if (inView && targetDirty.has(node.id)) visibilityDirty.add(node.id);
        } else if (turned && element.definition.orientation === 'readable') {
          const turn = readableTextTurn(node.group.rotation.z, pendingView);
          if (turn !== element.mesh.rotation.z && (element.mesh.visible || (node.hitByAppearance && element.autoFrame))) {
            element.mesh.rotation.z = turn;
            if (element.mesh.visible) batches.invalidate(element.mesh);
            if (node.hitByAppearance && element.autoFrame) {
              refreshHitFrame(node);
              if (selection.has(node.selectionId) || boxSelection?.has(node.selectionId)) transformControls.invalidate();
            }
          }
        }
      }
    }
    viewDirty = false;
  }

  function applyPendingGeometry() {
    for (const node of geometryDirty) {
      const previous = node.placement;
      applyPlacement(node);
      if (previous && (previous.width !== node.placement.width || previous.height !== node.placement.height)) {
        for (const element of node.elements) {
          element.rect = undefined;
          if (element.definition.kind === 'text') {
            element.autoFrame = usesAutoTextFrame(element.definition.frame, node.placement);
            element.autoLabel = undefined;
          }
        }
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
  }

  function refreshDirty() {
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
    dirty.clear();
  }

  function lostZoomTarget(id) {
    return zoomGestureChanges.has(id) && !transformFrame(core.structure.get(id), nodes.get(id), gridNodes.get(id));
  }

  function frame(now) {
    raf = null;
    if (stats.disposed || fontPending) return;
    const start = onFrame ? performance.now() : 0;
    const applied = onFrame ? [] : null;
    const effects = onFrame ? [] : null;
    const gpuTiming = canInterpolateHeightOnGpu(now, heightAnimationMs);
    function accept(node, change, visible, refreshValues = false) {
      const immediate = immediateHeights.size ? immediateHeights.get(node.id) : undefined;
      acceptTarget(node, now, visible, change?.keys ?? [], change?.revision, immediate, gpuTiming);
      if (immediate) immediateHeights.delete(node.id);
      if (applied && change) {
        const deferred = change.keys.filter(key => node.tweens.get(key)?.revision === change.revision);
        applied.push([node.id, change.revision, deferred]);
      }
      if (refreshValues && node.dirtyElements.size && !dirty.has(node.id)) {
        refreshObject(node, true);
        node.dirtyElements.clear();
        elementDirty.delete(node);
      }
      targetDirty.delete(node.id);
    }
    try {
      if (viewport.animating && viewport.advance(now)) viewDirty = true;
      const cameraChanged = viewDirty;
      if (cameraChanged) labelDetailAfter = performance.now() + detailLabelQuietMs;
      for (const node of membershipDirty) reconcileElements(node);
      membershipDirty.clear();
      if (zoomPolicy) updateZoomBand();
      applyPendingGeometry();
      if (viewDirty) applyCamera();
      const cameraEnd = onFrame ? performance.now() : 0;
      for (const id of visibilityDirty) {
        const node = nodes.get(id);
        accept(node, targetDirty.get(id), core.visible(id));
      }
      visibilityDirty.clear();
      const preparationStart = targetDirty.size ? performance.now() : 0;
      // A stationary view can drain a bulk input change faster. Leave camera
      // frames and ordinary partial updates their shorter preparation slice.
      const bulk = targetDirty.size > bulkValueUpdateCount;
      const valueDeadline = preparationStart + (!cameraChanged && bulk ? 5 : 2);
      let processed = 0;
      if (published && bulk) {
        const window = labelViewport ?? labelWindow(pendingView);
        for (const [id, change] of targetDirty) {
          const node = nodes.get(id);
          // The oldest update always advances, even during a steady stream
          // of visible updates. Other offscreen owners keep their queue order.
          if (processed && !intersectsUpdateWindow(node, window)) continue;
          if (processed && performance.now() >= valueDeadline) break;
          accept(node, change, node.visible, true);
          processed++;
        }
      }
      for (const [id, change] of targetDirty) {
        if (published && processed && performance.now() >= valueDeadline) break;
        const node = nodes.get(id);
        accept(node, change, node.visible, true);
        processed++;
      }
      sampleAnimations(now, effects);
      const valuesEnd = onFrame ? performance.now() : 0;
      applyPendingSelectionOutlines();
      refreshDirty();
      if (zoomGestureChanges?.size) {
        const cancelled = pointer.cancelMoveIf(lostZoomTarget) || transformControls?.cancelIfTarget(lostZoomTarget);
        if (stats.disposed) return;
        if (cancelled) {
          // Roll back all participants before submitting, including visible members of a mixed selection.
          applyPendingGeometry();
          refreshDirty();
        }
      }
      zoomGestureChanges = undefined;
      highlight.apply();
      if (unclaimedLabelTextures) {
        // The first frame has attached the visible labels of the new projection.
        for (const [key, label] of labelTextures) {
          if (label.references) continue;
          disposeRasterLabel(label);
          labelTextures.delete(key);
        }
        unclaimedLabelTextures = false;
      }
      const labelDetailsPending = prepareLabelDetails();
      const refreshEnd = onFrame ? performance.now() : 0;
      batches.prepare(now, pendingView.zoom);
      for (const image of unusedImages) {
        image.cancel?.();
        if (image.temporary) {
          images.delete(image.key);
          image.texture.dispose();
        }
      }
      unusedImages.clear();
      const drawStart = onFrame ? performance.now() : 0;
      const draws = drawBackend(renderer, batches.scene, camera, depthOcclusion ? pendingView : null);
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
      retainedCameraView = undefined;
      publishedAt = now;
      if (cameraChanged || viewport.animating) viewport.published(published);
      transformControls?.publish(published, now);
      if (stats.disposed) return;
      stats.frames++;
      if (stats.frames === 1) resolveReady();
      if (labelDetailsPending || animations.size || targetDirty.size || visibilityDirty.size || viewport.animating || imageAtlas?.pending) request();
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
      if (!pointer.wheelEnabled()) return;
      const {activationModifier, sensitivity, lineHeight} = viewport.wheelSettings;
      if (activationModifier === 'control' && !event.ctrlKey && !event.metaKey) return;
      const p = point(event, pendingView);
      if (!p || !Number.isFinite(event.deltaY)) return;
      const delta = event.deltaY * (event.deltaMode ? lineHeight : 1);
      const factor = Math.exp(Math.max(-700, Math.min(700, -delta * sensitivity)));
      if (viewport.wheelZoomBy(factor, [p.x, p.y])) event.preventDefault();
    },
  };

  function publishEditorObjects(ids) {
    const event = Object.freeze({revision: ++editorObjectRevision, ids: Object.freeze([...ids])});
    editorObjects.emit(event);
  }

  function subscribeProjection() {
    unsubscribe = core.subscribe(change => {
      // A repeated animated height write can supersede an immediate write even
      // when the accepted target is already the same and no value changed.
      if (change.heightActions && immediateHeights.size) {
        const smaller = change.heightActions.size < immediateHeights.size ? change.heightActions : immediateHeights;
        for (const id of smaller.keys()) {
          const immediate = immediateHeights.get(id);
          if (!immediate) continue;
          const actions = change.heightActions.get(id);
          if (typeof actions === 'string') immediate.delete(actions);
          else if (actions) for (const key of immediate) if (actions.get(key) === true) immediate.delete(key);
          if (!immediate.size) immediateHeights.delete(id);
        }
      }
      for (const id of change.ids) {
        const node = nodes.get(id);
        if (!node) continue;
        const geometryChanged = change.reason === 'objects' ? change.geometryIds?.has(id)
          : change.reason === 'geometry' || change.reason === 'placement';
        const visibilityChanged = change.reason === 'objects' ? change.visibilityIds?.has(id)
          : change.reason === 'visibility';
        if (geometryChanged || visibilityChanged) dirty.add(id);
        if (node.type !== 'object') {
          if (change.relationIds?.has(id)) node.paths = connectionStrokePaths(core.structure.get(id)?.links ?? []);
          if (geometryChanged) node.lineGeometryDirty = true;
          if (change.lineColors?.has(id)) {
            node.style.color = change.lineColors.get(id);
            dirty.add(id);
          }
          continue;
        }
        if (geometryChanged) geometryDirty.add(node);
        if (visibilityChanged) visibilityDirty.add(id);

        const membershipChanged = change.membershipIds?.has(id);
        if (membershipChanged) {
          membershipDirty.add(node);
          dirty.add(id);
          if (!fontReady && readElementMembership(core, id).some(element => element.kind === 'text')) prepareFont();
        }
        const pendingMembership = membershipChanged || (membershipDirty.size !== 0 && membershipDirty.has(node));
        const keys = change.keys?.get(id);
        if (keys) {
          if (!pendingMembership) {
            const next = readElementValues(core, id);
            let textOnly = true;
            for (const key of keys) {
              const index = node.elementIndex.get(key);
              if (index === undefined) continue;
              const element = node.elements[index];
              const definition = next[key];
              if (element.definition.kind !== 'text') textOnly = false;
              if (element.definition.kind === 'text' && definition &&
                  (definition.frame !== element.definition.frame || definition.orientation !== element.definition.orientation))
                element.geometryPending = true;
            }
            if (!geometryChanged && !visibilityChanged && textOnly && updateOffscreenLabels(node, keys, change.revision, next)) continue;
          }
          const actions = change.heightActions?.get(id);
          let pending = targetDirty.get(id);
          if (membershipChanged && !pending) {
            pending = {keys: [], revision: change.revision};
            targetDirty.set(id, pending);
          }
          if (membershipChanged) pending.revision = change.revision;
          for (const key of keys) {
            if (!pendingMembership && !node.elementIndex.has(key)) continue;
            if (!pending) {
              pending = {keys: [], revision: change.revision};
              targetDirty.set(id, pending);
            }
            pending.revision = change.revision;
            if (!pending.keys.includes(key)) pending.keys.push(key);
            if (typeof actions !== 'string' && actions?.get(key) === false) {
              let immediate = immediateHeights.get(id);
              if (!immediate) immediateHeights.set(id, immediate = new Set());
              immediate.add(key);
            }
          }
          // A compound move and input update must reach this owner together,
          // even when other objects exhaust the frame's value budget.
          if (geometryChanged && pending) visibilityDirty.add(id);
        }
      }
      if (zoomBand && change.styleOverrides) {
        for (const [id, keys] of change.styleOverrides) {
          const node = nodes.get(id);
          if (!node) continue;
          if (node.type !== 'object') {
            if (node.zoomStyle?.color !== undefined) dirty.add(id);
            continue;
          }
          const pending = targetDirty.get(id)?.keys;
          for (const key of keys) {
            const index = node.elementIndex.get(key);
            if (index === undefined || pending?.includes(key)) continue;
            const element = node.elements[index];
            if (!element.zoomStyle) continue;
            element.zoomLive = core.styleOverrides(id, key);
            if (node.visible) markElement(node, index);
          }
        }
      }
      if (dirty.size || elementDirty.size || targetDirty.size) request();
    });
    if (editorObjects) {
      unsubscribeObjects = core.onObjectsChange(({ids}) => publishEditorObjects(ids));
    }
  }

  function removeNode(node) {
    if (node.type === 'object') {
      for (const element of node.elements) removeElement(node, element, true);
      animations.delete(node);
      elementDirty.delete(node);
      geometryDirty.delete(node);
      membershipDirty.delete(node);
      visibilityDirty.delete(node.id);
      targetDirty.delete(node.id);
      immediateHeights.delete(node.id);
    }
    const mesh = node.selectionOutline ?? node.stroke ?? node.mesh;
    batches.untrack(mesh);
    mesh.material.dispose();
    node.group.removeFromParent();
    nodes.delete(node.id);
    dirty.delete(node.id);
    logicalChanges?.delete(node.id);
  }

  function retainObject(node, replacement, changedImages, comparisons, changedIds, overrides) {
    const {id} = node;
    const before = readObjectBinding(core, id);
    const after = readObjectBinding(replacement, id);
    const object = readObjectGeometry(replacement, id);
    const standalone = usesAppearanceForHit(object);
    const interactive = isObjectInteractive(replacement, id, object, after, standalone);
    if (node.hitByAppearance !== standalone || node.interactive !== interactive ||
        node.selectionId !== replacement.selectionId(id) || node.gridId !== object.group ||
        membershipDirty.has(node) || targetDirty.has(id) || node.tweens.size ||
        ((overrides || changedImages.size) && node.elements.some(element => element.zoomLive ||
          (changedImages.size && [element.definition.asset, element.image?.key, element.initialImage?.key]
            .some(key => changedImages.has(key)))))) return false;
    // Most objects in a large drawing share an admitted definition.
    let comparison = comparisons.get(before.elements);
    if (comparison?.elements !== after.elements) {
      comparison = {elements: after.elements, equal: sameStoredAppearance(before.elements, after.elements)};
      comparisons.set(before.elements, comparison);
    }
    if (!comparison.equal) return false;

    const moved = !samePlacement(readObjectGeometry(core, id), object);
    if (moved || core.visible(id) !== replacement.visible(id)) {
      if (moved) geometryDirty.add(node);
      dirty.add(id);
      changedIds.add(id);
    }
    for (let i = 0; i < node.elements.length; i++) node.elements[i].authored = after.authored[i];
    node.elementIndex = after.elementIndex;
    node.target = after.values;
    return true;
  }

  function retainLine(node, entry, replacement, changedIds) {
    if (stringPreviews.has(node.id) || !sameStoredAppearance(node.style, entry.style) ||
        (node.zoomStyle?.color !== undefined && core.styleOverrides(node.id))) return false;
    if (node.type !== 'relation') return true;

    const before = core.structure.get(node.id);
    const after = replacement.structure.get(node.id);
    if ((before.attributes?.display === 'string') !== (after.attributes?.display === 'string') ||
        !sameStoredAppearance(before.links, after.links)) return false;
    const moved = id => !samePlacement(readObjectGeometry(core, id), readObjectGeometry(replacement, id));
    if (after.links.some(({source, target}) => moved(source) || moved(target))) {
      node.lineGeometryDirty = true;
      dirty.add(node.id);
      changedIds.add(node.id);
    }
    return true;
  }

  function firstMesh(node) {
    return node.elements?.[0]?.mesh ?? node.selectionOutline ?? node.stroke ?? node.mesh;
  }

  function reconcileScene(replacement, changedIds) {
    const previousView = published ?? retainedCameraView;
    const sequence = readPaintEntries(replacement);
    const nextAssets = replacement.assets();
    const changedImages = new Set();
    for (const image of images.values()) {
      const asset = Object.hasOwn(nextAssets, image.key) ? nextAssets[image.key] : undefined;
      if (image.failed || image.named !== Boolean(asset) || image.source !== (asset?.source ?? image.key)) {
        changedImages.add(image.key);
      }
    }
    const retained = new Set();
    const comparisons = new WeakMap();
    const overrides = core.revision !== 0;
    let firstNew = sequence.length;
    let last = -1;
    let reordered = false;
    for (let index = 0; index < sequence.length; index++) {
      const entry = sequence[index];
      const node = nodes.get(entry.id);
      const keep = node?.type === entry.type && !node.draftString && (node.type === 'object'
        ? retainObject(node, replacement, changedImages, comparisons, changedIds, overrides)
        : retainLine(node, entry, replacement, changedIds));
      if (!keep) {
        firstNew = Math.min(firstNew, index);
        changedIds.add(entry.id);
        continue;
      }
      retained.add(node);
      reordered ||= node.paintIndex < last;
      last = node.paintIndex;
    }

    applyPendingSelectionOutlines();
    const membershipChanged = nodes.size !== retained.size || sequence.length !== retained.size;
    if (nodes.size !== retained.size) {
      for (const node of nodes.values()) {
        if (!retained.has(node)) {
          changedIds.add(node.id);
          removeNode(node);
        }
      }
    }
    for (const key of changedImages) {
      const image = images.get(key);
      releaseImage(image);
      unusedImages.delete(image);
    }
    stringPreviews.clear();
    unsubscribe?.();
    unsubscribeObjects?.();
    releaseCore();
    core = replacement;
    releaseCore = core.dispose;
    core.dispose = () => dispose();
    Object.freeze(core);
    assets = nextAssets;

    if (typeof selectionOutlineColor === 'object') {
      const nextColor = outlineColor.clone().setStyle(core.resolveColorToken(selectionOutlineColor, 'options.selectionOutlineColor'));
      if (!outlineColor.equals(nextColor)) {
        outlineColor.copy(nextColor);
        for (const node of retained) {
          const outline = node.selectionOutline;
          if (outline) {
            outline.material.userData.rectangle.color.copy(outlineColor);
            batches.invalidate(outline);
          } else if (node.pickFootprints && selection.has(node.id)) dirty.add(node.id);
        }
      }
    }

    if (reordered) {
      const sources = [];
      for (const entry of sequence) {
        if (!nodes.has(entry.id)) buildNode(entry);
        const node = nodes.get(entry.id);
        if (node.type === 'object') {
          for (const element of node.elements) sources.push(element.mesh);
          sources.push(node.selectionOutline);
        } else sources.push(firstMesh(node));
      }
      order = batches.updateOrder(sources);
    } else if (membershipChanged) {
      let start = firstNew;
      let inserted = false;
      for (let index = firstNew; index < sequence.length; index++) {
        const node = nodes.get(sequence[index].id);
        if (!node) continue;
        const before = firstMesh(node);
        for (let i = start; i < index; i++) buildNode(sequence[i], before);
        inserted ||= start < index;
        start = index + 1;
      }
      for (let i = start; i < sequence.length; i++) buildNode(sequence[i]);
      if (inserted) order = batches.updateOrder();
    }
    for (const image of unusedImages) releaseImage(image);
    unusedImages.clear();
    if (membershipChanged || reordered) indexScene(sequence);
    // Selection uses the newly submitted order. Camera culling still needs
    // the previous view if the camera moves before this frame is published.
    retainedCameraView = previousView;
    published = undefined;
  }

  function replaceProjection(previous, next) {
    const replacement = createDocumentCore(next, 'layoutView', measureText, options.palette);
    const selected = selection.api.get();
    const changedIds = changedStructureIds(previous.structure, next.structure);
    reconcileScene(replacement, changedIds);
    transformControls?.invalidate();
    if (labels.size) prepareFont();
    subscribeProjection();
    selection.api.set(selected.filter(selection.api.canSelect));
    publishEditorObjects(changedIds);
    request();
  }

  try {
    buildScene();
    if (labels.size) prepareFont();
    subscribeProjection();
    editor?.projectWith((previous, next, replace) => {
      try {
        pointer.cancel();
        transformControls?.cancel();
        const projected = gridVacancyPreview === undefined ? next : projectGridVacancies(next, gridVacancyPreview);
        if (replace || renderedDocument !== previous || projected !== next) replaceProjection(renderedDocument, projected);
        else core.applyEditorDocument(previous, next);
        renderedDocument = projected;
      } catch (error) {
        dispose(error);
      }
    });
  } catch (error) {
    dispose(error);
    throw error;
  }

  // Initial text prepares the font alongside the backend. The first text added
  // to a text-free view uses the same loader before its first frame.
  openBackend(backend, capture, pixelRatio, dispose, lifetime.signal).then(async ({renderer: candidate, actual, release}) => {
    if (stats.disposed) {
      release().catch(() => {});
      return;
    }
    releaseBackend = release;
    await fontReady;
    if (stats.disposed) return;
    viewport.geometryReady();
    renderer = candidate;
    stats.backend = actual;
    if (capture && (actual === 'webgpu' || !renderer.getContext().getContextAttributes().preserveDrawingBuffer)) {
      captured = document.createElement('canvas');
    }
    renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;touch-action:none';
    if (ariaLabel !== undefined) renderer.domElement.setAttribute('aria-label', ariaLabel);
    const inputSurface = transformControls ? transformControls.mount(container, renderer.domElement) :
      container.appendChild(renderer.domElement);
    observer = new ResizeObserver(resize);
    observer.observe(container);
    pointer.mount(renderer.domElement);
    for (const [name, listener] of Object.entries(listeners)) {
      inputSurface.addEventListener(name, listener, {passive: name !== 'wheel', signal: lifetime.signal});
    }
    resize();
  }).catch(dispose);

  const subscriptions = {
    click: clicks.subscribe,
    selectionchange: selection.subscribe,
    objectschange: editorObjects?.subscribe ?? core.onObjectsChange,
    gesture: pointer.api.onGesture,
    hover: pointer.api.onHover,
    tooltip: pointer.api.onTooltip,
    camerasettled: viewport.onSettled,
    error: errors.subscribe,
    listenererror: publicListeners.subscribe,
  };
  const handle = {
    structure: editor ? Object.freeze(Object.fromEntries(Object.keys(core.structure).map(method =>
      [method, (...args) => core.structure[method](...args)]))) : core.structure,
    camera: viewport.camera,
    setZoomRules(rules) {
      if (stats.disposed) throw new Error('DISPOSED');
      const replacement = readZoomPolicy(rules);
      if (!zoomPolicy && pendingView.zoom < .4) viewDirty = true;
      zoomPolicy = replacement;
      request();
    },
    selection: selection.api,
    interaction: Object.freeze({
      ...(editor && {getTargetAt: pointer.getTargetAt}),
      configure(patch) {
        pointer.setInteraction(patch);
        if (transformControls && patch?.moveObjects !== undefined) {
          editorMoveEnabled = patch.moveObjects;
          if (!editorMoveEnabled) transformControls.cancel();
          transformControls.invalidate();
          request();
        }
      },
      cancelGesture() {
        const pointerCancelled = pointer.cancel();
        return transformControls?.cancel() || pointerCancelled;
      },
    }),
    highlight: highlight.api,
    /**
     * @template {keyof import('../types/index.mjs').ViewerEvents} E
     * @param {E} type
     * @param {(event: import('../types/index.mjs').ViewerEvents[E]) => void} listener
     * @returns {() => void}
     */
    on(type, listener) {
      if (stats.disposed) throw new Error('DISPOSED');
      if (typeof type !== 'string' || !Object.hasOwn(subscriptions, type) || typeof listener !== 'function') throw new TypeError('INVALID_VIEWER_SUBSCRIPTION');
      return subscriptions[type](publicListeners.wrap(type, listener));
    },
    ready,
    dispose() {
      dispose();
      editor?.dispose();
    },
  };
  if (editor) {
    return Object.freeze({
      ...handle,
      transaction: editor.transaction,
      replace: editor.replace,
      undo: editor.undo,
      redo: editor.redo,
      export: editor.export,
      onChange: editor.onChange,
      ...(transformControls && {transformControls: Object.freeze({
        getBounds: getTransformBounds,
        setEnabled: transformControls.setEnabled,
        setBoundsMode: transformControls.setBoundsMode,
      })}),
      preview: Object.freeze({
        get: id => core.objects.get(id),
        setGridVacancies(id) {
          if (stats.disposed) throw new Error('DISPOSED');
          if (id === gridVacancyPreview) return;
          const document = editor.document;
          const projected = id === undefined ? document : projectGridVacancies(document, id);
          if (projected !== renderedDocument) {
            pointer.cancel();
            transformControls?.cancel();
            replaceProjection(renderedDocument, projected);
            renderedDocument = projected;
          }
          gridVacancyPreview = id;
        },
        transform(operations) { core.previewEditorGeometry(editor.geometryRows(operations)); },
        resetTransforms(ids) { core.previewEditorGeometry(editor.geometryRows(ids, true)); },
        setStringLinks(id, links, draftStyle) {
          const relation = core.structure.get(id);
          const unplaced = relation?.kind === 'object' && relation.placement === null;
          if ((!unplaced && relation?.kind !== 'connection') || relation.attributes?.display !== 'string') {
            throw new Error('EDITOR_STRING_REQUIRED');
          }
          let node = nodes.get(id);
          if (links === undefined && node?.draftString) {
            batches.untrack(node.stroke);
            node.stroke.material.dispose();
            node.group.removeFromParent();
            nodes.delete(id);
            dirty.delete(id);
            request();
            return;
          }
          const next = links ?? relation.links ?? [];
          if (!Array.isArray(next) || next.some(link => [link?.source, link?.target].some(endpoint =>
            typeof endpoint !== 'string' || !core.objects.get(endpoint)))) {
            throw new Error('EDITOR_INVALID_STRING_LINKS');
          }
          if (unplaced && next.length && (!node || (node.draftString && draftStyle !== undefined))) {
            const style = {...draftStyle, kind: 'line'};
            normalizeStoredLine(style, color => core.resolveColorToken(color, 'preview.setStringLinks.color'));
            if (!node) {
              const group = new THREE.Group();
              scene.add(group);
              const stroke = meshFor(new THREE.MeshBasicMaterial(layer), group, 'stroke');
              stroke.userData.strokeQuads = [];
              node = {id, type: 'relation', draftString: true, group, stroke};
              if (zoomBand) node.zoomStyle = resolveZoomStyle(zoomBand, 'line', id);
              nodes.set(id, node);
            }
            node.style = style;
            node.stroke.material.opacity = style.alpha ?? 1;
          }
          if (!node?.stroke) return;
          stringPreviews.add(id);
          node.paths = connectionStrokePaths(next);
          node.lineGeometryDirty = true;
          dirty.add(id);
          request();
        },
        updateMany(updates) {
          core.objects.updateMany(updates.map(({objectId, visible, elements}) =>
            ({objectId, ...(visible === undefined ? {} : {visible}), ...(elements ? {elements: {update: elements}} : {})})));
        },
      }),
    });
  }
  const viewer = {...handle, objects: core.objects};
  if (!diagnostics) return Object.freeze(viewer);

  const publicStats = {};
  for (const key of Object.keys(stats)) {
    Object.defineProperty(publicStats, key, {enumerable: true, get: () => stats[key]});
  }
  Object.freeze(publicStats);
  const inspection = Object.freeze({
    core, stats: publicStats, setCamera: viewport.setCamera,
    imageAtlas: () => imageAtlas?.stats(),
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
          const display = structuredClone(node.display);
          for (const [key, tween] of node.tweens) {
            if (tween.gpu) display[key] = {...display[key], frame: {...display[key].frame, heightFraction: interpolate(tween, publishedAt, heightAnimationMs)}};
          }
          return {id: node.id, display, visible: node.visible, elements: node.elements.map(({definition, mesh, text}) => {
            const motion = mesh.userData.heightMotion;
            const from = Math.abs(mesh.scale.y);
            const height = motion ? interpolate({from, to: Math.abs(motion.height), start: motion.start, gpu: true}, publishedAt, heightAnimationMs) : from;
            const visible = node.visible && mesh.visible && height > 0;
            const value = !visible && definition.kind === 'text' ? definition.text : text;
            return {id: definition.id, visible, width: mesh.scale.x, height, text: value == null ? value : String(value)};
          })};
        }),
      };
    },
  });
  return Object.freeze({...viewer, diagnostics: inspection});
}
