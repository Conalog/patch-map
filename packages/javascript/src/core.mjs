import {liveStyleFields, patchElement, sameElement} from './element-patch.mjs';
import {applyEditorDelta, prepareEditorDelta} from './editor-delta.mjs';
import {runtimeReaders} from './geometry-reader.mjs';
import {isImageReference} from './image-source.mjs';
import {createViewBounds} from './view-bounds.mjs';
import {isImageTint, resolveColorToken} from './color-palette.mjs';
import {compileStoredAppearance, normalizeStoredElement, validateElementContext} from './stored-appearance.mjs';
import {isRectangleRadius} from './rectangle-style.mjs';
import {admitStoredStructure, prepareStoredChanges, contains, finite, gridCellPlacement, readBounds, storedObjectBounds, structureQueries} from './structure.mjs';
import {frameAnchors, containsElement, rectangleBorderOutset, layout} from './element-geometry.mjs';
import {layoutTextFrame, usesAutoTextFrame} from './text-layout.mjs';
import {isTextWeight} from './default-font.mjs';

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const commonFields = ['id', 'kind', 'frame', 'visible', 'orientation', 'extendHitArea', 'alpha'];
const elementFields = {
  rect: new Set([...commonFields, 'fill', 'border', 'radius', 'animate']),
  text: new Set([...commonFields, 'text', 'fill', 'font', 'lineHeight', 'letterSpacing', 'wrap', 'overflow', 'align']),
  image: new Set([...commonFields, 'asset', 'tint']),
};
const frameFields = new Set(['x', 'y', 'width', 'height', 'heightFraction', 'inset', 'anchor']);
const insetSides = new Set(['top', 'right', 'bottom', 'left']);
const objectPatchFields = new Set(['elements', 'visible', 'placement', 'bounds', 'animate', 'style', 'pointAnchor']);
const elementOperations = new Set(['add', 'update', 'remove', 'move']);
const scalarLiveStyles = Object.entries(liveStyleFields).filter(([key]) => key !== 'borderColor');

function readElementOperations(operations) {
  if (Array.isArray(operations)) throw new Error('ELEMENT_OPERATIONS_REQUIRED: use elements.update');
  if (!record(operations)) throw new Error('ELEMENT_OPERATIONS_REQUIRED');
  for (const key of Object.keys(operations)) {
    if (!elementOperations.has(key) || !Array.isArray(operations[key])) throw new Error(`INVALID_ELEMENT_OPERATION:${key}`);
  }
  return operations;
}

function elementBinding(authored, elements = authored) {
  return {authored, elements, values: Object.fromEntries(elements.map(element => [element.id, element])),
    elementIndex: new Map(elements.map((element, index) => [element.id, index]))};
}

function nonnegative(value) {
  return Number.isFinite(value) && value >= 0;
}

function validateTextPolicy(element, previous) {
  const {text, font, lineHeight, letterSpacing, align, wrap, overflow} = element;
  if (text !== previous?.text && text !== undefined && typeof text !== 'string') throw new Error('INVALID_TEXT_VALUE');
  if (font !== previous?.font && font !== undefined) {
    if (!record(font) || Object.keys(font).some(key => key !== 'size' && key !== 'weight')) throw new Error('INVALID_TEXT_FONT');
    const {size, weight} = font;
    if (weight !== undefined && !isTextWeight(weight)) throw new Error('INVALID_TEXT_FONT_WEIGHT');
    const positive = n => Number.isFinite(n) && n > 0;
    if (!(size === undefined || positive(size) ||
        (record(size) && positive(size.min) && positive(size.max) && size.min <= size.max &&
          Object.keys(size).every(key => key === 'min' || key === 'max')))) throw new Error('INVALID_TEXT_FONT_SIZE');
  }
  // A frame edit can invalidate an unchanged fit policy.
  if (font !== previous?.font || element.frame?.width !== previous?.frame?.width || element.frame?.height !== previous?.frame?.height) {
    const size = font?.size;
    if (size !== undefined && typeof size !== 'number' &&
        (element.frame?.width === 'auto' || element.frame?.height === 'auto')) throw new Error('TEXT_FONT_FIT_REQUIRES_FRAME_SIZE');
  }
  if (wrap !== previous?.wrap && wrap !== undefined && wrap !== 'none' && wrap !== 'word') throw new Error('INVALID_TEXT_WRAP');
  if (lineHeight !== previous?.lineHeight && lineHeight !== undefined &&
      (!Number.isFinite(lineHeight) || lineHeight <= 0)) throw new Error('INVALID_TEXT_LINE_HEIGHT');
  if (letterSpacing !== previous?.letterSpacing && letterSpacing !== undefined &&
      !nonnegative(letterSpacing)) throw new Error('INVALID_TEXT_LETTER_SPACING');
  if (overflow !== previous?.overflow && overflow !== undefined && !['clip', 'ellipsis'].includes(overflow)) throw new Error('INVALID_TEXT_OVERFLOW');
  if (align !== previous?.align && align !== undefined && (typeof align !== 'string' ||
      align === 'none' || !Object.hasOwn(frameAnchors, align))) throw new Error('INVALID_TEXT_ALIGN');
}

function validateFrame(frame, kind, previous) {
  if (!record(frame) || (!previous && Object.keys(frame).some(key => !frameFields.has(key)))) throw new Error('INVALID_ELEMENT_FRAME');
  for (const key of ['width', 'height']) {
    const value = frame[key];
    if (value !== previous?.[key] && value !== undefined && !nonnegative(value) && !(kind === 'text' && value === 'auto') &&
        !(typeof value === 'string' && /^\d+(?:\.\d+)?%$/.test(value))) throw new Error('INVALID_ELEMENT_FRAME_SIZE');
  }
  if (frame.anchor !== previous?.anchor && frame.anchor !== undefined &&
      (typeof frame.anchor !== 'string' || !Object.hasOwn(frameAnchors, frame.anchor))) throw new Error('INVALID_ELEMENT_ANCHOR');
  if (frame.heightFraction !== previous?.heightFraction && frame.heightFraction !== undefined &&
      (kind !== 'rect' || !Number.isFinite(frame.heightFraction))) {
    throw new Error('INVALID_ELEMENT_HEIGHT_FRACTION');
  }
  if (frame.inset !== previous?.inset && frame.inset !== undefined && !Number.isFinite(frame.inset) &&
      !(record(frame.inset) && Object.entries(frame.inset).every(([side, value]) => insetSides.has(side) && Number.isFinite(value)))) throw new Error('INVALID_ELEMENT_INSETS');
  for (const axis of ['x','y']) if (frame[axis] !== previous?.[axis] && frame[axis] !== undefined) finite(frame[axis], 'frame.' + axis);
}

// Runtime patches preserve kind/ID, reject unknown fields, and share unchanged
// subtrees. Only changed fields need revalidation; admission checks everything.
function validateElement(element, assets, previous, template = false) {
  if (!previous) {
    if (!record(element) || typeof element.id !== 'string' || !element.id) throw new Error('INVALID_ELEMENT_ID');
    if (typeof element.kind !== 'string' || !Object.hasOwn(elementFields, element.kind)) throw new Error('UNSUPPORTED_ELEMENT');
    if (Object.keys(element).some(key => !elementFields[element.kind].has(key))) throw new Error('INVALID_ELEMENT_FIELDS');
    if (element.animate !== undefined && typeof element.animate !== 'boolean') throw new Error('INVALID_ELEMENT_ANIMATE');
  }
  if (element.orientation !== previous?.orientation && element.orientation !== undefined && !['follow', 'readable'].includes(element.orientation)) throw new Error('INVALID_ORIENTATION');
  if (element.extendHitArea !== previous?.extendHitArea && element.extendHitArea !== undefined && typeof element.extendHitArea !== 'boolean') throw new Error('INVALID_EXTENDED_HIT');
  if (element.frame !== previous?.frame && element.frame !== undefined) validateFrame(element.frame, element.kind, previous?.frame);
  if (element.kind === 'text') validateTextPolicy(element, previous);
  if (element.visible !== previous?.visible && element.visible !== undefined && typeof element.visible !== 'boolean') throw new Error('INVALID_ELEMENT_VISIBILITY');
  if (element.fill !== previous?.fill && element.fill !== undefined && typeof element.fill !== 'string') throw new Error('INVALID_ELEMENT_FILL');
  if (element.alpha !== previous?.alpha && element.alpha !== undefined && (!nonnegative(element.alpha) || element.alpha > 1)) throw new Error('INVALID_ELEMENT_ALPHA');
  if (element.kind === 'rect') {
    if ((element.radius !== previous?.radius && element.radius !== undefined && !isRectangleRadius(element.radius)) ||
        (element.border !== previous?.border && element.border !== undefined && (!record(element.border) ||
          Object.keys(element.border).some(key => key !== 'width' && key !== 'color' && key !== 'align') ||
          (element.border.align !== undefined && !['inside','center'].includes(element.border.align)) ||
          (element.border.width !== undefined && !nonnegative(element.border.width)) ||
          (element.border.color !== undefined && typeof element.border.color !== 'string')))) throw new Error('INVALID_RECT_STYLE');
  }
  if (element.kind === 'image') {
    if ((!previous || element.asset !== previous.asset) && !(template && element.asset === undefined) && !isImageReference(element.asset, assets)) throw new Error('UNKNOWN_ASSET');
    if (element.tint !== previous?.tint && element.tint !== undefined && !isImageTint(element.tint)) throw new Error('INVALID_IMAGE_TINT');
  }
}

function bindAppearance({assets, definitions, scene}, indexLines) {
  const bindings = new Map();
  const lines = new Map();
  const sequence = [];
  const elementsByDefinition = new Map();


  for (const [id, definition] of Object.entries(definitions)) {
    const elements = definition.elements;
    const ids = new Set();
    for (const element of elements) {
      validateElement(element, assets, undefined, true);
      if (ids.has(element.id)) throw new Error('DUPLICATE_ELEMENT');
      ids.add(element.id);
    }
    elementsByDefinition.set(id, elementBinding(elements));
  }

  for (const node of scene) {
    if (node.objectId !== undefined) {
      bindings.set(node.objectId, {...node, ...elementsByDefinition.get(node.definition)});
      sequence.push({type: 'object', id: node.objectId});
    } else {
      const id = node.relationId ?? node.id;
      const entry = {type: node.relationId === undefined ? 'decoration' : 'relation', id, style: node};
      if (indexLines) lines.set(id, {style: node, authoredColor: node.color, entry});
      sequence.push(entry);
    }
  }
  return {assets, bindings, lines, sequence};
}

// Existing object bindings share the document's resources but have no dependencies
// on unrelated layout rows. Validate and compile their new authored values in isolation.
export function compileEditorBindings(appearance, rows, scene, index) {
  return compileEditorDelta(appearance, rows, scene, index).bindings;
}

export function compileEditorDelta(appearance, rows, scene, index, graph, paletteOverrides) {
  const {assets, palette, definitions} = appearance;
  const subset = {layoutView: {scene}, ...(assets && {assets}), ...(palette && {palette}),
    ...(definitions && {definitions})};
  const admitted = admitStoredStructure(rows);
  for (const {ref} of scene) {
    if (graph?.relations.has(ref)) admitted.relations.set(ref, graph.relations.get(ref));
  }
  const projection = compileStoredAppearance(subset, admitted, 'layoutView', paletteOverrides, index);
  return {admitted, index, colors: projection.colors, gridAppearance: projection.gridAppearance,
    ...bindAppearance(projection.appearance, true)};
}

export function createDocumentCore(document, view = 'layoutView', measureText, palette, layoutIndex) {
  if (!record(document) || Object.keys(document).some(key => !['structure','appearance','metadata','registration'].includes(key))) {
    throw new Error('INVALID_STORED_DOCUMENT_FIELDS');
  }
  if (document.metadata !== undefined && !record(document.metadata)) throw new Error('INVALID_DOCUMENT_METADATA');
  const admitted = admitStoredStructure(document.structure);
  const projection = compileStoredAppearance(document.appearance, admitted, view, palette, layoutIndex);
  return runtimeCore(admitted, projection, view, measureText);
}

function runtimeCore(admitted, projection, view, measureText) {
  const {grids, relations, reverseRelations} = admitted;
  const {objects, aliases, duplicates, colors, gridAppearance} = projection;
  const separateObjects = objects !== admitted.objects;
  const selectedRef = id => aliases?.get(id) ?? id;
  // Tree edges are anonymous projected geometry rather than independently
  // addressable logical objects. Only authored layout lines enter this index.
  const {assets, bindings, lines, sequence} = bindAppearance(projection.appearance, view === 'layoutView');
  const visibilityOverrides = new Map();
  const styleOverrideMasks = new Map();
  const queries = Object.freeze(structureQueries(admitted, alive));
  let subscriptions = [];
  const notifications = [];
  let dispatching = false;
  let disposed = false;
  let revision = 0;
  function alive() {
    if (disposed) throw new Error('DISPOSED');
  }

  function object(id) {
    const value = objects.get(id) ?? admitted.objects.get(id);
    if (!value) throw new Error(`UNKNOWN_OBJECT:${id}`);
    return value;
  }

  function isVisible(id, binding) {
    return binding !== undefined && (visibilityOverrides.get(id) ?? (binding.visible !== false));
  }

  function getObject(id) {
    alive();
    if (aliases?.has(id)) return undefined;
    const structure = queries.get(id);
    if (!structure) return undefined;
    return {structure, appearance: getAppearance(id)};
  }

  function getAppearance(id) {
    alive();
    if (aliases?.has(id)) return undefined;
    const binding = bindings.get(id);
    const line = lines.get(id)?.style;
    let appearance;
    if (binding) {
      appearance = {kind: 'elements', visible: isVisible(id, binding), elements: structuredClone(binding.elements)};
      if (view === 'layoutView') {
        appearance.interactive = binding.interactive !== false;
        if (binding.active !== undefined) appearance.active = visibilityOverrides.get(id) ?? binding.active;
      }
    } else if (gridAppearance?.has(id)) {
      appearance = {...gridAppearance.get(id)};
    } else if (line?.rings) {
      const style = {};
      if (line.alpha !== undefined) style.alpha = line.alpha;
      if (line.polygonFill !== undefined) style.fill = line.polygonFill;
      if (line.polygonBorder) style.border = {width:line.width, color:line.color};
      appearance = {kind:'polygon', visible:line.visible, interactive:line.interactive, style};
    } else if (line) {
      const style = {};
      for (const key of ['width', 'color', 'cap', 'join', 'alpha']) {
        if (Object.hasOwn(line, key)) style[key] = line[key];
      }
      appearance = {kind: line.kind === 'polyline' ? 'polyline' : 'line', visible: line.visible !== false, style};
    }
    return appearance;
  }

  function prepareGeometry(current, patch, fields) {
    if (view === 'treeView' || current.placement === null) throw new Error('VIEW_PLACEMENT_UNSUPPORTED');
    if (current.group !== undefined) throw new Error('CELL_PLACEMENT_UNSUPPORTED');
    fields ??= validateGeometryFields(patch, current.pointAnchor);
    const next = {...current};
    if (fields.pointAnchor !== undefined) {
      if (!current.pointAnchor) throw new Error('POINT_REQUIRED');
      next.pointAnchor = fields.pointAnchor;
    }
    if (fields.placement) {
      const placement = fields.placement;
      Object.assign(next, placement);
      if (current.placement) next.placement = {...current.placement, ...placement};
    }
    if (fields.bounds) {
      if (!current.pointAnchor && (fields.bounds.width === undefined || fields.bounds.height === undefined))
        throw new Error('INVALID_GEOMETRY_BOUNDS');
      Object.assign(next, fields.bounds);
      next.bounds = fields.bounds;
    }
    return next;
  }

  function validateGeometryFields(patch, pointAnchor) {
    const fields = {};
    if (Object.hasOwn(patch, 'pointAnchor')) {
      if (!Object.hasOwn(frameAnchors, patch.pointAnchor)) throw new Error('INVALID_POINT_ANCHOR');
      fields.pointAnchor = patch.pointAnchor;
    }
    if (Object.hasOwn(patch, 'placement')) {
      const placement = patch.placement;
      if (!record(placement) || Object.keys(placement).some(key => !['x', 'y', 'angle'].includes(key))) {
        throw new Error('PLACEMENT_FIELD_UNSUPPORTED');
      }
      fields.placement = {};
      for (const [key, value] of Object.entries(placement)) fields.placement[key] = finite(value, key);
    }
    if (Object.hasOwn(patch, 'bounds')) {
      const size = patch.bounds;
      if (!record(size) || Object.keys(size).some(key => key !== 'width' && key !== 'height')) {
        throw new Error('INVALID_GEOMETRY_BOUNDS');
      }
      fields.bounds = pointAnchor ? storedObjectBounds(size) : readBounds(size);
    }
    return fields;
  }

  function contentFrames(object, binding) {
    const missingBounds = object.width === undefined || object.height === undefined;
    const frames = [];
    for (const element of binding.elements) {
      if (element.kind === 'rect' && element.border?.width && element.visible !== false && element.alpha !== 0) {
        const rect = layout(element.frame, object);
        const outset = rectangleBorderOutset(view, object, element, rect);
        const {x, y, width, height} = rect;
        if (outset && width > 0 && height > 0) frames.push({element, rectangle: {
          x: x - outset, y: y - outset, width: width + 2 * outset, height: height + 2 * outset,
        }});
      }
      if (element.kind !== 'text') continue;
      const auto = usesAutoTextFrame(element.frame, object);
      if (!missingBounds && !auto) continue;
      const text = String(element.text ?? '');
      if (!text.length || (auto && !measureText)) continue;
      frames.push({element, rectangle: layoutTextFrame(text, element, object, measureText).rect});
    }
    return frames;
  }

  const bounds = createViewBounds({sequence, objects, graph: admitted, bindings,
    isVisible, selectedRef, duplicates, view, contentFrames});

  function updateOwner(id) {
    const ref = selectedRef(id);
    if (!admitted.objects.has(ref) && !objects.has(ref) && !relations.has(ref) && !grids.has(ref) &&
        !admitted.polylines.has(ref)) throw new Error('UNKNOWN_OBJECT:' + id);
    return ref;
  }

  function emit(ids, reason, keys, geometryIds, visibilityIds, heightActions, lineColors, membershipIds, relationIds, styleOverrides) {
    const change = {ids, reason, revision: ++revision};
    if (keys) change.keys = keys;
    if (geometryIds) change.geometryIds = geometryIds;
    if (visibilityIds) change.visibilityIds = visibilityIds;
    if (heightActions?.size) change.heightActions = heightActions;
    if (lineColors) change.lineColors = lineColors;
    if (membershipIds?.size) change.membershipIds = membershipIds;
    if (relationIds?.size) change.relationIds = relationIds;
    if (styleOverrides?.size) change.styleOverrides = styleOverrides;
    if (!subscriptions.length) return;
    // A listener can commit another change while this revision is being delivered.
    const recipients = subscriptions;
    const finalDiagnostic = recipients.findLastIndex(entry => !entry.service);
    // Services only need logical IDs. Capture them before a diagnostic listener
    // is allowed to mutate its final private notification container.
    const serviceChange = recipients.some(entry => entry.service)
      ? Object.freeze({revision: change.revision, ids: Object.freeze([...new Set(ids.map(selectedRef))])})
      : undefined;
    notifications.push({change, recipients, finalDiagnostic, serviceChange});
    if (dispatching) return;
    dispatching = true;
    let failures;
    try {
      for (let index = 0; index < notifications.length; index++) {
        const {change: committed, recipients, finalDiagnostic, serviceChange} = notifications[index];
        for (let recipient = 0; recipient < recipients.length; recipient++) {
          const subscription = recipients[recipient];
          if (!subscription.active) continue;
          try {
            // Services own an immutable ID summary. Only the final diagnostic
            // recipient can mutate the original; one renderer needs no copy.
            const listener = subscription.listener;
            if (subscription.service) listener(serviceChange);
            else listener(recipient === finalDiagnostic ? committed : structuredClone(committed));
          } catch (error) {
            (failures ??= []).push(error);
          }
        }
      }
    } finally {
      notifications.length = 0;
      dispatching = false;
    }
    if (failures?.length === 1) throw failures[0];
    if (failures) throw new AggregateError(failures, 'SUBSCRIPTION_ERRORS');
  }

  function prepareMembership(binding, authored, id, {add, update, remove}, context, pending, heightActions) {
    let membership = authored;
    const operations = new Map();
    function claim(key, operation) {
      const previous = operations.get(key);
      if (previous && previous !== operation) throw new Error(`CONFLICTING_ELEMENT_OPERATIONS:${id}:${key}`);
      operations.set(key, operation);
    }
    for (const patch of update ?? []) claim(patch?.id, 'update');
    for (const key of remove ?? []) {
      if (typeof key !== 'string' || !key) throw new Error(`INVALID_ELEMENT_ID:${id}:remove`);
      claim(key, 'remove');
      if (!(membership ? membership.has(key) : binding.elementIndex.has(key))) continue;
      membership ??= new Map(binding.authored.map(element => [element.id, element]));
      membership.delete(key);
      pending.get(id)?.delete(key);
      const actions = heightActions.get(id);
      if (typeof actions === 'string') {
        if (actions === key) heightActions.delete(id);
      } else if (actions?.delete(key) && !actions.size) heightActions.delete(id);
    }
    for (const input of add ?? []) {
      const key = input?.id;
      if (typeof key !== 'string' || !key) throw new Error(`INVALID_ELEMENT_ID:${id}:add`);
      claim(key, 'add');
      membership ??= new Map(binding.authored.map(element => [element.id, element]));
      if (membership.has(key)) throw new Error(`DUPLICATE_ELEMENT:${id}:${key}`);
      const element = normalizeStoredElement(structuredClone(input), colors, `objects[${id}].elements.add[${key}]`);
      validateElement(element, assets);
      validateElementContext(element, context ?? object(id));
      membership.set(key, element);
    }
    return membership;
  }

  function prepareMoves(binding, membership, moves) {
    const ordered = membership ? [...membership.values()] : binding.authored.slice();
    for (const move of moves) {
      if (!record(move) || !Object.hasOwn(move, 'id') || typeof move.id !== 'string' || !move.id) {
        throw new Error('INVALID_ELEMENT_MOVE');
      }
      const before = Object.hasOwn(move, 'before');
      const after = Object.hasOwn(move, 'after');
      if (before === after || Object.keys(move).length !== 2) throw new Error('INVALID_ELEMENT_MOVE');
      const anchorId = before ? move.before : move.after;
      if (typeof anchorId !== 'string' || !anchorId || move.id === anchorId) throw new Error('INVALID_ELEMENT_MOVE_ANCHOR');
      const source = ordered.findIndex(element => element.id === move.id);
      if (source === -1) throw new Error(`UNKNOWN_ELEMENT:${move.id}`);
      const anchor = ordered.findIndex(element => element.id === anchorId);
      if (anchor === -1) throw new Error(`UNKNOWN_ELEMENT:${anchorId}`);
      const anchorAfterRemoval = source < anchor ? anchor - 1 : anchor;
      const destination = before ? anchorAfterRemoval : anchorAfterRemoval + 1;
      if (destination === source) continue;
      const [moved] = ordered.splice(source, 1);
      ordered.splice(destination, 0, moved);
    }
    return new Map(ordered.map(element => [element.id, element]));
  }

  function prepareElements(pending, id, changes, rewritten, context, heightActions, animate, membership) {
    const binding = bindings.get(id);
    let next = pending.get(id);
    if (!next) pending.set(id, next = new Map());
    const previousActions = heightActions.get(id);
    let actions = previousActions;
    for (const patch of changes) {
      if (!record(patch) || typeof patch.id !== 'string') throw new Error('INVALID_ELEMENT_PATCH');
      const index = binding.elementIndex.get(patch.id);
      const previousAuthored = binding.authored[index];
      const authored = membership ? membership.get(patch.id) : previousAuthored;
      if (!authored) throw new Error('UNKNOWN_ELEMENT:' + patch.id);
      const pendingValue = next.get(patch.id);
      const current = pendingValue ?? (authored === previousAuthored ? binding.elements[index] : authored);
      const element = patchElement(current, patch, authored, colors);
      if (element !== current) {
        validateElement(element, assets, current);
        if (binding.contentSized) validateElementContext(element, context ?? object(id));
      }
      if (pendingValue) rewritten.add(element);
      next.set(patch.id, element);
      if (element.kind === 'rect' && Object.hasOwn(patch, 'frame') &&
          (patch.frame === null || Object.hasOwn(patch.frame, 'heightFraction'))) {
        // Most owners write one animated height. Store its ID inline and
        // allocate a policy map only for immediate or mixed actions.
        const shouldAnimate = animate ?? authored.animate ?? true;
        if (shouldAnimate && (actions === undefined || actions === patch.id)) {
          actions = patch.id;
        } else {
          if (typeof actions === 'string') actions = new Map([[actions, true]]);
          (actions ??= new Map()).set(patch.id, shouldAnimate);
        }
      }
    }
    if (actions !== previousActions) heightActions.set(id, actions);
  }

  function commitMembership(pending) {
    if (!pending?.size) return;
    const changed = new Set();
    for (const [id, entries] of pending) {
      const binding = bindings.get(id);
      const authored = [...entries.values()];
      if (authored.length === binding.authored.length && authored.every((element, index) => element === binding.authored[index])) continue;
      const elements = authored.map(element => {
        const index = binding.elementIndex.get(element.id);
        return binding.authored[index] === element ? binding.elements[index] : element;
      });
      const next = elementBinding(authored, elements);
      // Equal lists can share storage until their first value update.
      if (elements.every((element, index) => element === authored[index])) next.elements = authored;
      Object.assign(binding, next);
      changed.add(id);
      for (const displayId of duplicates?.get(id) ?? []) {
        if (displayId === id || !bindings.has(displayId)) continue;
        Object.assign(bindings.get(displayId), next);
        changed.add(displayId);
      }
    }
    return changed;
  }

  function commitElements(pending, heightActions, rewritten) {
    const changed = new Map();
    for (const [id, changes] of pending) {
      const binding = bindings.get(id);
      const keys = [];
      const previousValues = binding.values;
      const actions = heightActions.get(id);
      for (const [elementId, value] of changes) {
        const index = binding.elementIndex.get(elementId);
        if (binding.elements[index] === value || (rewritten.has(value) && sameElement(binding.elements[index], value))) {
          if (typeof actions !== 'string' && actions?.get(elementId) === false) keys.push(elementId);
          continue;
        }
        if (binding.elements === binding.authored) binding.elements = binding.elements.slice();
        binding.elements[index] = value;
        if (binding.values === previousValues) binding.values = {...previousValues};
        binding.values[elementId] = value;
        keys.push(elementId);
      }
      if (!keys.length && !actions) continue;
      if (keys.length) changed.set(id, keys);
      for (const displayId of duplicates?.get(id) ?? []) {
        const other = bindings.get(displayId);
        if (other) {
          if (keys.length) {
            other.elements = binding.elements;
            other.values = binding.values;
            changed.set(displayId, keys);
          }
          if (actions) heightActions.set(displayId, actions);
        }
      }
    }
    return changed;
  }

  function prepareVisibility(pending, id, visible) {
    object(id);
    if (!bindings.has(id) || typeof visible !== 'boolean') throw new Error('INVALID_VISIBILITY');
    for (const key of duplicates?.get(id) ?? [id]) pending.set(key, visible);
  }

  function commitVisibility(pending) {
    let changed;
    for (const [id, visible] of pending?.values ?? []) {
      const binding = bindings.get(id);
      // Viewer writes change cell activity under the mask. Preview layers can
      // temporarily reveal masked cells without changing the underlying activity.
      if (binding.maskedByGrid && !pending.preview) {
        if (binding.active === visible) continue;
        binding.active = visible;
      } else {
        if (isVisible(id, binding) === visible) continue;
        if ((binding.visible !== false) === visible) visibilityOverrides.delete(id);
        else visibilityOverrides.set(id, visible);
      }
      (changed ??= new Set()).add(id);
    }
    return changed;
  }

  function prepareLineColor(id, patch) {
    const line = lines.get(id);
    if (!line) throw new Error(`LINE_APPEARANCE_REQUIRED:${id}`);
    if (!record(patch) || !Object.hasOwn(patch, 'color') || Object.keys(patch).length !== 1) {
      throw new Error('INVALID_LINE_STYLE_PATCH');
    }
    const {color} = patch;
    if (color === null) return line.authoredColor;
    if (record(color)) return resolveColorToken(colors, color, `objects[${id}].style.color`);
    if (typeof color !== 'string') throw new Error('INVALID_LINE_COLOR');
    return color;
  }

  function commitLineColors(pending) {
    for (const [id, color] of pending) {
      const line = lines.get(id);
      const {style} = line;
      if (style.color === color) pending.delete(id);
      else {
        if (color === undefined) delete style.color;
        else style.color = color;
        pending.set(id, color);
      }
    }
    return pending.size ? pending : undefined;
  }

  function commitObjects(pendingElements, pendingGeometry, pendingVisibility, publishValues, heightActions, rewritten, pendingLineColors, pendingMembership, relationIds, pendingStyleOverrides, metadataIds) {
    const membershipIds = commitMembership(pendingMembership);
    const keys = commitElements(pendingElements, heightActions, rewritten);
    for (const id of membershipIds ?? []) if (!keys.has(id)) keys.set(id, []);
    let geometryIds = relationIds?.size ? new Set(relationIds) : undefined;
    let resized = false;
    for (const [id, next] of pendingGeometry ?? []) {
      const current = object(id);
      const sizeChanged = next.width !== current.width || next.height !== current.height ||
        next.pointAnchor !== current.pointAnchor;
      if (!sizeChanged && next.x === current.x && next.y === current.y && next.angle === current.angle) continue;
      resized ||= sizeChanged;
      objects.set(id, next);
      if (separateObjects && admitted.objects.has(id)) admitted.objects.set(id, next);
      geometryIds ??= new Set();
      geometryIds.add(id);
      for (const relationId of reverseRelations.get(id) ?? []) geometryIds.add(relationId);
      // An identical supplied input can still have work queued in the view.
      // Preserve that owner signal so its moved frame consumes pending values.
      if (pendingElements.has(id) && !keys.has(id)) keys.set(id, []);
    }
    const visibilityIds = commitVisibility(pendingVisibility);
    const lineColors = pendingLineColors && commitLineColors(pendingLineColors);
    let styleOverrides;
    for (const [id, entries] of pendingStyleOverrides ?? []) {
      for (const [elementId, mask] of entries) {
        const previous = styleOverrideMasks.get(id)?.get(elementId) ?? 0;
        if (previous === mask) continue;
        let stored = styleOverrideMasks.get(id);
        if (mask) {
          if (!stored) styleOverrideMasks.set(id, stored = new Map());
          stored.set(elementId, mask);
        } else {
          stored.delete(elementId);
          if (!stored.size) styleOverrideMasks.delete(id);
        }
        for (const displayId of duplicates?.get(id) ?? [id]) {
          styleOverrides ??= new Map();
          if (!styleOverrides.has(displayId)) styleOverrides.set(displayId, new Set());
          styleOverrides.get(displayId).add(elementId);
        }
      }
    }
    const valueIds = lineColors && new Set([...keys.keys(), ...lineColors.keys()]);
    const categories = Number(keys.size > 0 || valueIds !== undefined) + Number(!!geometryIds) + Number(!!visibilityIds) + Number(!!metadataIds?.size);
    if (!categories && !publishValues) return;
    let reason, ids;
    if (categories > 1 || metadataIds?.size) {
      const changedIds = valueIds ?? new Set(keys.keys());
      for (const id of geometryIds ?? []) changedIds.add(id);
      for (const id of visibilityIds ?? []) changedIds.add(id);
      for (const id of metadataIds ?? []) changedIds.add(id);
      ids = [...changedIds];
      reason = 'objects';
    } else if (geometryIds) {
      ids = [...geometryIds];
      reason = resized ? 'geometry' : 'placement';
    } else if (visibilityIds) {
      ids = [...visibilityIds];
      reason = 'visibility';
    } else {
      ids = [...(valueIds ?? keys.keys())];
      reason = 'values';
    }
    emit(ids, reason, keys.size || reason === 'values' ? keys : undefined,
      reason === 'objects' ? geometryIds : undefined, reason === 'objects' ? visibilityIds : undefined, heightActions, lineColors, membershipIds, relationIds, styleOverrides);
  }

  function editorGeometry(rows) {
    const geometry = new Map();
    for (const row of rows) {
      if (row.kind === 'object') {
        const {x, y, angle = 0} = row.placement;
        const {width, height} = row.bounds ?? {};
        geometry.set(row.id, {...object(row.id), x, y, angle, width, height,
          ...(row.pointAnchor && {pointAnchor: row.pointAnchor}), placement: {x, y, angle}, bounds: row.bounds});
      }
      if (row.kind === 'grid') {
        const grid = grids.get(row.id);
        const placement = {...row.placement, angle: row.placement.angle ?? 0};
        const gap = {x: row.gap?.x ?? 0, y: row.gap?.y ?? 0};
        const bounds = row.cellBounds;
        grids.set(row.id, {...grid, placement, cellBounds: bounds, gap});
        for (const id of grid.members) {
          const cell = object(id);
          const placed = gridCellPlacement(placement, bounds, gap, cell.row, cell.column);
          geometry.set(id, {...cell, ...placed, ...bounds, placement: placed, bounds});
        }
      }
    }
    return geometry;
  }

  function previewEditorGeometry(rows) {
    alive();
    commitObjects(new Map(), editorGeometry(rows), undefined, false, new Map(), new WeakSet());
  }

  function applyEditorInteractivity(updates) {
    alive();
    for (const [id, interactive] of updates) bindings.get(id).interactive = interactive;
    emit([...updates.keys()], 'interactivity');
  }

  function applyEditorBindings(updates) {
    alive();
    const ids = [...updates.keys()];
    const keys = new Map();
    for (const [id, binding] of updates) {
      bindings.set(id, binding);
      visibilityOverrides.delete(id);
      styleOverrideMasks.delete(id);
      keys.set(id, []);
    }
    const changed = new Set(ids);
    emit(ids, 'objects', keys, changed, changed, undefined, undefined, changed);
  }

  function applyEditorDocument(previous, next, changedRows, geometryOnly) {
    alive();
    if (geometryOnly) {
      commitObjects(new Map(), editorGeometry(changedRows.values()), undefined, false, new Map(), new WeakSet());
      return;
    }
    const moved = [];
    const relationIds = new Set();
    const metadataIds = new Set();
    // The editor owns changed-row discovery. Its incremental path must not
    // revisit unrelated rows, including for label-only writes and replay.
    const rows = changedRows.values();
    for (const row of rows) {
      if (row.kind === 'connection') relationIds.add(row.id);
      else if (row.kind === 'hierarchy') metadataIds.add(row.id);
      else if (row.kind === 'object' || row.kind === 'grid') {
        const current = row.kind === 'grid' ? grids.get(row.id) : object(row.id);
        const updated = {...current};
        for (const key of ['label', 'attributes']) {
          if (Object.hasOwn(row, key)) updated[key] = structuredClone(row[key]);
          else delete updated[key];
        }
        metadataIds.add(row.id);
        if (row.kind === 'grid') {
          grids.set(row.id, updated);
          const {placement, cellBounds, gap} = current;
          if (placement.x !== row.placement.x || placement.y !== row.placement.y ||
              placement.angle !== (row.placement.angle ?? 0) ||
              cellBounds.width !== row.cellBounds.width || cellBounds.height !== row.cellBounds.height ||
              gap.x !== (row.gap?.x ?? 0) || gap.y !== (row.gap?.y ?? 0)) moved.push(row);
        } else {
          objects.set(row.id, updated);
          if (separateObjects) admitted.objects.set(row.id, updated);
          if (row.placement !== null) moved.push(row);
        }
      }
    }
    if (relationIds.size) prepareStoredChanges(admitted, changedRows)();
    commitObjects(new Map(), editorGeometry(moved), undefined, false, new Map(), new WeakSet(),
      undefined, undefined, relationIds, undefined, metadataIds);
  }

  function validateObjectPatch(patch, row = false) {
    if (!record(patch) || Object.keys(patch).some(key =>
      !objectPatchFields.has(key) && !(row && key === 'objectId')) ||
      (Object.hasOwn(patch, 'animate') && typeof patch.animate !== 'boolean')) {
      throw new Error('INVALID_OBJECT_PATCH');
    }
  }

  function updateObjects(updates, patch, shared, preview = false) {
    alive();
    if (!Array.isArray(updates)) throw new Error('UPDATES_ARRAY_REQUIRED');
    let sharedGeometry, sharedElements, pendingGrids;
    if (shared) {
      validateObjectPatch(patch);
      if (Object.hasOwn(patch, 'visible') && typeof patch.visible !== 'boolean') throw new Error('INVALID_VISIBILITY');
      sharedGeometry = validateGeometryFields(patch, patch.bounds && admitted.objects.get(updates[0])?.pointAnchor);
      if (Object.hasOwn(patch, 'elements')) sharedElements = readElementOperations(patch.elements);
    }
    const pendingElements = new Map();
    const rewritten = new WeakSet();
    const heightActions = new Map();
    let pendingGeometry;
    let pendingVisibility;
    let pendingLineColors;
    let pendingMembership;
    let pendingStyleOverrides;
    function setStyleMask(id, elementId, patch) {
      if (patch !== null && !Object.hasOwn(patch, 'alpha') && !Object.hasOwn(patch, 'fill') &&
          !Object.hasOwn(patch, 'tint') && !Object.hasOwn(patch, 'color') && !Object.hasOwn(patch, 'border')) return;
      let entries = pendingStyleOverrides?.get(id);
      const previous = entries?.get(elementId) ?? styleOverrideMasks.get(id)?.get(elementId) ?? 0;
      let mask = previous;
      if (patch === null) mask = 0;
      else {
        for (const [key, bit] of scalarLiveStyles) {
          if (Object.hasOwn(patch, key)) mask = patch[key] === null ? mask & ~bit : mask | bit;
        }
        if (Object.hasOwn(patch, 'border')) {
          if (patch.border === null) mask &= ~liveStyleFields.borderColor;
          else if (Object.hasOwn(patch.border, 'color')) mask = patch.border.color === null
            ? mask & ~liveStyleFields.borderColor : mask | liveStyleFields.borderColor;
        }
      }
      if (mask === previous) return;
      pendingStyleOverrides ??= new Map();
      if (!entries) pendingStyleOverrides.set(id, entries = new Map());
      entries.set(elementId, mask);
    }
    let publishValues = !updates.length;
    for (const update of updates) {
      const change = shared ? patch : update;
      if (!shared) validateObjectPatch(change, true);
      const id = shared ? update : change.objectId;
      if (aliases?.has(id)) throw new Error(`UNKNOWN_OBJECT:${id}`);
      const owner = updateOwner(id);
      if (Object.hasOwn(change, 'placement') || Object.hasOwn(change, 'bounds') || Object.hasOwn(change, 'pointAnchor')) {
        const current = pendingGeometry?.get(id) ?? admitted.objects.get(id);
        if (!current && grids.has(id)) {
          if (view !== 'layoutView' || change.bounds || change.pointAnchor) throw Error('VIEW_PLACEMENT_UNSUPPORTED');
          const grid = pendingGrids?.get(id) ?? grids.get(id);
          const fields = sharedGeometry ?? validateGeometryFields(change);
          (pendingGrids ??= new Map()).set(id, {...grid, kind:'grid', placement:{...grid.placement,...fields.placement}});
        } else {
          if (!current) throw new Error(`UNKNOWN_OBJECT:${id}`);
          const next = prepareGeometry(current, change, sharedGeometry);
          (pendingGeometry ??= new Map()).set(id, next);
        }
      }
      if (Object.hasOwn(change, 'elements')) {
        const operations = shared ? sharedElements : readElementOperations(change.elements);
        const binding = bindings.get(owner);
        if (!binding) throw new Error('OBJECT_APPEARANCE_REQUIRED:' + owner);
        const context = pendingGeometry?.get(owner);
        let membership = pendingMembership?.get(owner);
        if (operations.add?.length || operations.remove?.length) {
          membership = prepareMembership(binding, membership, owner, operations, context, pendingElements, heightActions);
          for (const elementId of operations.remove ?? []) setStyleMask(owner, elementId, null);
        }
        if (operations.update) prepareElements(pendingElements, owner, operations.update, rewritten, context,
          heightActions, change.animate, membership);
        for (const element of operations.update ?? []) setStyleMask(owner, element.id, element);
        if (operations.move?.length) membership = prepareMoves(binding, membership, operations.move);
        if (membership) (pendingMembership ??= new Map()).set(owner, membership);
        publishValues = true;
      }
      if (Object.hasOwn(change, 'visible')) {
        pendingVisibility ??= {values: new Map(), preview};
        prepareVisibility(pendingVisibility.values, id, change.visible);
      }
      if (Object.hasOwn(change, 'style')) {
        const color = prepareLineColor(owner, change.style);
        setStyleMask(owner, undefined, change.style);
        (pendingLineColors ??= new Map()).set(owner, color);
        publishValues = true;
      }
    }
    if (pendingGrids) {
      pendingGeometry ??= new Map();
      for (const [id,row] of editorGeometry(pendingGrids.values())) pendingGeometry.set(id,row);
    }
    commitObjects(pendingElements, pendingGeometry, pendingVisibility, publishValues, heightActions, rewritten, pendingLineColors,
      pendingMembership, undefined, pendingStyleOverrides);
  }

  function subscribe(listener, service = false) {
    alive();
    let subscription = subscriptions.find(entry => entry.listener === listener && entry.service === service);
    if (!subscription) {
      subscription = {listener, active: true, service};
      subscriptions = [...subscriptions, subscription];
    }
    return () => {
      if (!subscription.active) return false;
      subscription.active = false;
      subscriptions = subscriptions.filter(entry => entry !== subscription);
      return true;
    };
  }

  const runtime = {
    get revision() { return revision; },
    get disposed() { return disposed; },
    get structure() { return queries; },
    applyEditorDocument,
    prepareDelta(input) {
      alive();
      return prepareEditorDelta(compileEditorDelta, admitted, input);
    },
    applyLayoutDelta(delta) {
      alive();
      if (delta.paletteChanged) {
        colors.clear();
        for (const [key, value] of delta.colors) colors.set(key, value);
      }
      for (const key of delta.changedAssets ?? []) {
        if (Object.hasOwn(delta.assets, key)) Object.defineProperty(assets, key,
          {value: delta.assets[key], configurable: true, enumerable: true, writable: true});
        else delete assets[key];
      }
      const result = applyEditorDelta(delta, admitted, sequence, bindings, lines, id => {
        visibilityOverrides.delete(id);
        styleOverrideMasks.delete(id);
        if (delta.owners.has(id)) {
          const flags = delta.gridAppearance.get(id);
          if (flags) gridAppearance.set(id, flags);
          else gridAppearance.delete(id);
        }
      });
      if (result.orderChanged || delta.lines.size) bounds.invalidate();
      return result;
    },
    applyEditorBindings,
    applyEditorInteractivity,
    previewEditorGeometry,
    previewEditorObjects(rows) { updateObjects(rows, undefined, false, true); },
    resolveColorToken(reference, path) { alive(); return resolveColorToken(colors, reference, path); },
    appearance: Object.freeze({get: getAppearance}),
    objects: Object.freeze({
      get: getObject,
      update(id, patch) { updateObjects([id], patch, true); },
      updateMany(updates, patch) { updateObjects(updates, patch, arguments.length > 1); },
    }),
    selectionId: selectedRef,
    styleOverrides(id, elementId) { alive(); return styleOverrideMasks.get(selectedRef(id))?.get(elementId) ?? 0; },
    viewBounds(options, angle = 0) { alive(); return bounds.measure(options, angle); },
    sequence() { alive(); return structuredClone(sequence); },
    paintPlan() {
      alive();
      const plan = structuredClone({sequence, bindings});
      for (const [id, visible] of visibilityOverrides) plan.bindings.get(id).visible = visible;
      return plan;
    },
    object(id) { alive(); return structuredClone(object(id)); },
    binding(id) {
      alive();
      const binding = structuredClone(bindings.get(id));
      const override = visibilityOverrides.get(id);
      if (override !== undefined) binding.visible = override;
      return binding;
    },
    elementValues(id) {
      alive();
      return structuredClone(bindings.get(id)?.values ?? {});
    },
    assets() { alive(); return structuredClone(assets); },
    visible(id) { alive(); object(id); return isVisible(id, bindings.get(id)); },
    subscribe(listener) { return subscribe(listener); },
    onObjectsChange(listener) { return subscribe(listener, true); },
    hit(x, y) {
      alive();
      finite(x, 'hit.x');
      finite(y, 'hit.y');
      for (let index = sequence.length - 1; index >= 0; index--) {
        const {type, id} = sequence[index];
        if (type !== 'object') continue;
        const binding = bindings.get(id);
        if (!isVisible(id, binding) || binding.interactive === false) continue;
        const object = objects.get(id);
        if (contains(object, x, y)) return selectedRef(id);
        if (object.placement === null) continue;
        for (const element of binding.elements) {
          if (!element.extendHitArea || element.visible === false) continue;
          let rectangle;
          if (element.kind === 'text') {
            const text = String(element.text ?? '');
            if (!text.length) continue;
            if (usesAutoTextFrame(element.frame, object)) {
              if (!measureText) continue;
              rectangle = layoutTextFrame(text, element, object, measureText).rect;
            }
          }
          rectangle ??= layout(element.frame, object);
          if (rectangle.width > 0 && rectangle.height > 0 &&
              containsElement(object, element, rectangle, x, y)) return selectedRef(id);
        }
      }
      return null;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      runtimeReaders.delete(runtime);
      bounds.dispose();
      for (const subscription of subscriptions) subscription.active = false;
      subscriptions = [];
      notifications.length = 0;
      styleOverrideMasks.clear();
      objects.clear();
      if (objects !== admitted.objects) admitted.objects.clear();
      admitted.parents.clear();
      admitted.children.clear();
      admitted.hierarchies.clear();
      admitted.parentEdges.clear();
      admitted.relationOrder.clear();
      admitted.polylines.clear();
      aliases?.clear();
      duplicates?.clear();
      grids.clear();
      gridAppearance?.clear();
      relations.clear();
      bindings.clear();
      lines.clear();
      for (const key of Object.keys(assets)) delete assets[key];
      colors.clear();
      visibilityOverrides.clear();
      reverseRelations.clear();
      sequence.length = 0;
    },
  };
  runtimeReaders.set(runtime, {
    paintEntries: () => sequence,
    binding: id => bindings.get(id),
    geometry: object,
    elements: id => bindings.get(id)?.values ?? {},
    membership: id => bindings.get(id).authored,
  });
  return runtime;
}
