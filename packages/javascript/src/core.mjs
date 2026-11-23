import {geometryReaders} from './geometry-reader.mjs';
import {isBuiltinImage} from './builtin-images.mjs';
import {createViewBounds} from './view-bounds.mjs';
import {compileStoredAppearance} from './stored-appearance.mjs';
import {admitStoredStructure, contains, finite, readBounds, structureQueries} from './structure.mjs';
import {bindingFallback, frameAnchors, containsElement, layout, resolve} from './element-geometry.mjs';
import {layoutTextFrame, usesAutoTextFrame} from './text-layout.mjs';

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const commonFields = ['id', 'kind', 'frame', 'visible', 'orientation', 'extendHitArea', 'alpha'];
const elementFields = {
  rect: new Set([...commonFields, 'fill', 'border', 'radius', 'tint']),
  text: new Set([...commonFields, 'text', 'fill', 'font', 'wrap', 'overflow', 'fitAlign']),
  image: new Set([...commonFields, 'asset', 'tint']),
};
const frameFields = new Set(['x', 'y', 'width', 'height', 'heightFraction', 'inset', 'anchor']);
const insetSides = new Set(['top', 'right', 'bottom', 'left']);

function slot(value) {
  return record(value) && Object.hasOwn(value, 'input') && typeof value.input === 'string' && value.input.length > 0;
}

function nonnegative(value) {
  return Number.isFinite(value) && value >= 0;
}

function boundStyle(value, valid) {
  return valid(value) || (slot(value) && Object.keys(value).every(key => key === 'input' || key === 'fallback') &&
    (value.fallback === undefined || valid(value.fallback)));
}

function validateTextPolicy(element) {
  const {text, font, fitAlign, wrap, overflow} = element;
  if (text !== undefined && typeof text !== 'string' &&
      !(slot(text) && Object.keys(text).length === 1)) throw new Error('INVALID_TEXT_VALUE');
  if (font !== undefined) {
    if (!record(font) || Object.keys(font).some(key => key !== 'size')) throw new Error('INVALID_TEXT_FONT');
    const size = font.size;
    const positive = n => Number.isFinite(n) && n > 0;
    if (!boundStyle(size, value => value === 'contain' || positive(value) ||
        (record(value) && positive(value.min) && positive(value.max) && value.min <= value.max &&
          Object.keys(value).every(key => key === 'min' || key === 'max')))) throw new Error('INVALID_TEXT_FONT_SIZE');
    const fallback = bindingFallback(size);
    if (fallback !== undefined && typeof fallback !== 'number' &&
        (element.frame?.width === 'auto' || element.frame?.height === 'auto')) {
      throw new Error('TEXT_FONT_FIT_REQUIRES_FRAME_SIZE');
    }
  }
  if (wrap !== undefined && !boundStyle(wrap, value => ['none', 'word', 'char'].includes(value))) throw new Error('INVALID_TEXT_WRAP');
  if (overflow !== undefined && !boundStyle(overflow, value => ['clip', 'ellipsis'].includes(value))) throw new Error('INVALID_TEXT_OVERFLOW');
  if (fitAlign !== undefined && (typeof fitAlign !== 'string' ||
      fitAlign === 'none' || !Object.hasOwn(frameAnchors, fitAlign))) throw new Error('INVALID_TEXT_FIT_ALIGN');
}

function inputDependencies(elements) {
  const dependencies = new Map();
  for (const [index, element] of elements.entries()) {
    for (const value of [element.frame?.heightFraction, element.fill, element.text, element.visible, element.alpha,
      element.asset, element.kind === 'image' ? element.tint : undefined, element.font?.size, element.wrap, element.overflow]) {
      if (!slot(value)) continue;
      if (!dependencies.has(value.input)) dependencies.set(value.input, new Set());
      dependencies.get(value.input).add(index);
    }
  }
  return dependencies;
}

function validateFrame(frame, kind) {
  if (!record(frame) || Object.keys(frame).some(key => !frameFields.has(key))) throw new Error('INVALID_ELEMENT_FRAME');
  for (const key of ['width', 'height']) {
    const value = frame[key];
    if (value !== undefined && !nonnegative(value) && !(kind === 'text' && value === 'auto') &&
        !(typeof value === 'string' && /^\d+(?:\.\d+)?%$/.test(value))) {
      throw new Error('INVALID_ELEMENT_FRAME_SIZE');
    }
  }
  if (frame.anchor !== undefined && (typeof frame.anchor !== 'string' || !Object.hasOwn(frameAnchors, frame.anchor))) {
    throw new Error('INVALID_ELEMENT_ANCHOR');
  }
  if (frame.heightFraction !== undefined && !Number.isFinite(frame.heightFraction) && !slot(frame.heightFraction)) {
    throw new Error('INVALID_ELEMENT_HEIGHT_FRACTION');
  }
  if (frame.inset !== undefined && !Number.isFinite(frame.inset) &&
      !(record(frame.inset) && Object.entries(frame.inset).every(([side, value]) => insetSides.has(side) && Number.isFinite(value)))) {
    throw new Error('INVALID_ELEMENT_INSETS');
  }
}

function bindAppearance({assets, definitions, scene}, indexLines) {
  const bindings = new Map();
  const lines = new Map();
  const sequence = [];
  const elementsByDefinition = new Map();

  function validateElement(element) {
    if (!record(element) || typeof element.id !== 'string' || !element.id) throw new Error('INVALID_ELEMENT_ID');
    if (typeof element.kind !== 'string' || !Object.hasOwn(elementFields, element.kind)) throw new Error('UNSUPPORTED_ELEMENT');
    if (Object.keys(element).some(key => !elementFields[element.kind].has(key))) throw new Error('INVALID_ELEMENT_FIELDS');
    if (element.orientation !== undefined && !['follow', 'readable'].includes(element.orientation)) throw new Error('INVALID_ORIENTATION');
    if (element.extendHitArea !== undefined && typeof element.extendHitArea !== 'boolean') throw new Error('INVALID_EXTENDED_HIT');
    if (element.frame !== undefined) {
      validateFrame(element.frame, element.kind);
      for (const axis of ['x','y']) if (element.frame[axis] !== undefined) finite(element.frame[axis], 'frame.' + axis);
    }
    if (element.kind === 'text') validateTextPolicy(element);
    if (element.visible !== undefined && typeof element.visible !== 'boolean' && !slot(element.visible)) {
      throw new Error('INVALID_ELEMENT_VISIBILITY');
    }
    if (element.fill !== undefined && typeof element.fill !== 'string' && !slot(element.fill)) {
      throw new Error('INVALID_ELEMENT_FILL');
    }
    if (element.alpha !== undefined && !slot(element.alpha) &&
        (!nonnegative(element.alpha) || element.alpha > 1)) throw new Error('INVALID_ELEMENT_ALPHA');
    if (element.kind === 'rect' && ((element.radius !== undefined && !nonnegative(element.radius)) ||
        (element.border !== undefined && (!record(element.border) || !nonnegative(element.border.width) ||
          typeof element.border.color !== 'string')))) throw new Error('INVALID_RECT_STYLE');
    if (element.kind === 'image') {
      if (!boundStyle(element.asset, value => typeof value === 'string' &&
        (isBuiltinImage(value) || Object.hasOwn(assets, value)))) {
        throw new Error('UNKNOWN_ASSET');
      }
      if (element.tint !== undefined &&
          !boundStyle(element.tint, value => typeof value === 'string' || Number.isFinite(value))) {
        throw new Error('INVALID_IMAGE_TINT');
      }
    }
  }

  for (const [id, definition] of Object.entries(definitions)) {
    const elements = definition.elements;
    const ids = new Set();
    for (const element of elements) {
      validateElement(element);
      if (ids.has(element.id)) throw new Error('DUPLICATE_ELEMENT');
      ids.add(element.id);
    }
    elementsByDefinition.set(id, {elements, dependencies: inputDependencies(elements)});
  }

  for (const node of scene) {
    if (node.objectId !== undefined) {
      bindings.set(node.objectId, {...node, ...elementsByDefinition.get(node.definition)});
      sequence.push({type: 'object', id: node.objectId});
    } else if (node.relationId !== undefined) {
      if (indexLines) lines.set(node.relationId, node);
      sequence.push({type: 'relation', id: node.relationId, style: node});
    } else {
      if (indexLines) lines.set(node.id, node);
      sequence.push({type: 'decoration', id: node.id, style: node});
    }
  }
  return {assets, bindings, lines, sequence};
}

export function createDocumentCore(document, view = 'layoutView', measureText) {
  if (document?.schemaVersion !== 1) throw new Error('UNSUPPORTED_SCHEMA_VERSION');
  if (!record(document) || Object.keys(document).some(key => !['schemaVersion','structure','appearance','metadata'].includes(key))) {
    throw new Error('INVALID_STORED_DOCUMENT_FIELDS');
  }
  if (document.metadata !== undefined && !record(document.metadata)) throw new Error('INVALID_DOCUMENT_METADATA');
  const admitted = admitStoredStructure(document.structure);
  const projection = compileStoredAppearance(document.appearance, admitted, view);
  return runtimeCore(admitted, projection, view, measureText);
}

function runtimeCore(admitted, projection, view, measureText) {
  const {grids, relations, reverseRelations} = admitted;
  const {objects, aliases, duplicates} = projection;
  const separateObjects = objects !== admitted.objects;
  const selectedRef = id => aliases?.get(id) ?? id;
  // Tree edges are anonymous projected geometry rather than independently
  // addressable logical objects. Only authored layout lines enter this index.
  const {assets, bindings, lines, sequence} = bindAppearance(projection.appearance, view === 'layoutView');
  const inputs = new Map();
  const visibilityOverrides = new Map();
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
    const ref = id;
    const structure = queries.get(ref);
    const binding = bindings.get(ref);
    const line = lines.get(ref);
    if (!structure && !binding && !line) return undefined;
    let appearance;
    if (binding) {
      appearance = {kind: 'elements', visible: isVisible(ref, binding), elements: structuredClone(binding.elements)};
    } else if (line) {
      const style = {};
      for (const key of ['width', 'color', 'cap', 'join', 'alpha']) {
        if (Object.hasOwn(line, key)) style[key] = line[key];
      }
      appearance = {kind: line.kind === 'polyline' ? 'polyline' : 'line', visible: line.visible !== false, style};
      if (line.kind === 'polyline') appearance.points = structuredClone(line.points);
    }
    const acceptsInputs = admitted.objects.has(ref) || objects.has(ref) || relations.has(ref) || grids.has(ref);
    return {structure, appearance, inputs: acceptsInputs ? {...inputs.get(ref)} : undefined};
  }

  function prepareGeometry(current, patch, fields) {
    if (view === 'treeView' || current.placement === null) throw new Error('VIEW_PLACEMENT_UNSUPPORTED');
    if (current.group !== undefined) throw new Error('CELL_PLACEMENT_UNSUPPORTED');
    fields ??= validateGeometryFields(patch);
    const next = {...current};
    if (fields.placement) {
      const placement = fields.placement;
      Object.assign(next, placement);
      if (current.placement) next.placement = {...current.placement, ...placement};
    }
    if (fields.bounds) {
      Object.assign(next, fields.bounds);
      if (current.bounds) next.bounds = fields.bounds;
    }
    return next;
  }

  function validateGeometryFields(patch) {
    const fields = {};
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
      fields.bounds = readBounds(size);
    }
    return fields;
  }

  function decorationFrames(object, binding) {
    const missingBounds = object.width === undefined || object.height === undefined;
    const values = inputs.get(object.id) ?? {};
    const frames = [];
    for (const element of binding.elements) {
      if (element.kind !== 'text') continue;
      const auto = usesAutoTextFrame(element.frame, object);
      if (!missingBounds && !auto) continue;
      const text = String(resolve(element.text, values) ?? '');
      if (!text.length || (auto && !measureText)) continue;
      frames.push({element, rectangle: layoutTextFrame(text, element, object, values, measureText).rect});
    }
    return frames;
  }

  const bounds = createViewBounds({sequence, objects, graph: admitted, bindings,
    isVisible, selectedRef, duplicates, view, decorationFrames});

  function inputOwner(id) {
    const ref = selectedRef(id);
    if (!admitted.objects.has(ref) && !objects.has(ref) && !relations.has(ref) && !grids.has(ref)) throw new Error('UNKNOWN_OBJECT:' + id);
    return ref;
  }

  function emit(ids, reason, keys, geometryIds, visibilityIds, immediate) {
    const change = {ids, reason, revision: ++revision};
    if (keys) change.keys = keys;
    if (geometryIds) change.geometryIds = geometryIds;
    if (visibilityIds) change.visibilityIds = visibilityIds;
    if (immediate?.size) change.immediate = immediate;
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

  function readInputs(patch) {
    if (!record(patch)) throw new Error('INPUTS_OBJECT_REQUIRED');
    const entries = Object.entries(patch);
    for (const [, value] of entries) {
      if (value !== null && typeof value !== 'boolean' && typeof value !== 'string' && !Number.isFinite(value)) {
        throw new Error('INVALID_INPUT');
      }
    }
    return entries;
  }

  function prepareInputs(pending, id, entries) {
    const previous = pending.get(id);
    if (!previous) pending.set(id, entries);
    else {
      const merged = previous instanceof Map ? previous : new Map(previous);
      for (const [key, value] of entries) merged.set(key, value);
      pending.set(id, merged);
    }
  }

  function commitInputs(pending, pendingImmediate) {
    const changed = new Map();
    for (const [id, patch] of pending) {
      const current = inputs.get(id) ?? Object.create(null);
      const keys = [];
      const immediate = pendingImmediate?.get(id);
      for (const [key, value] of patch) {
        if (value === null) {
          if (Object.hasOwn(current, key)) {
            delete current[key];
            keys.push(key);
          }
        } else if (!Object.is(current[key], value)) {
          current[key] = value;
          keys.push(key);
        } else if (typeof value === 'number' && immediate?.has(key)) {
          // The renderer can still be moving toward this unchanged target.
          keys.push(key);
        }
      }
      if (!keys.length) continue;
      inputs.set(id, current);
      changed.set(id, keys);
    }
    if (duplicates?.size) {
      for (const [id, keys] of changed) {
        const immediate = pendingImmediate?.get(id);
        for (const displayId of duplicates.get(id) ?? []) {
          changed.set(displayId, keys);
          if (immediate) pendingImmediate.set(displayId, immediate);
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
    for (const [id, visible] of pending ?? []) {
      if (isVisible(id, bindings.get(id)) === visible) continue;
      if ((bindings.get(id).visible !== false) === visible) visibilityOverrides.delete(id);
      else visibilityOverrides.set(id, visible);
      (changed ??= new Set()).add(id);
    }
    return changed;
  }

  function commitObjects(pendingInputs, pendingGeometry, pendingVisibility, publishValues, pendingImmediate) {
    const keys = commitInputs(pendingInputs, pendingImmediate);
    let geometryIds;
    let resized = false;
    for (const [id, next] of pendingGeometry ?? []) {
      const current = object(id);
      const sizeChanged = next.width !== current.width || next.height !== current.height;
      if (!sizeChanged && next.x === current.x && next.y === current.y && next.angle === current.angle) continue;
      resized ||= sizeChanged;
      objects.set(id, next);
      if (separateObjects && admitted.objects.has(id)) admitted.objects.set(id, next);
      geometryIds ??= new Set();
      geometryIds.add(id);
      for (const relationId of reverseRelations.get(id) ?? []) geometryIds.add(relationId);
      // An identical supplied input can still have work queued in the view.
      // Preserve that owner signal so its moved frame consumes pending values.
      if (pendingInputs.has(id) && !keys.has(id)) keys.set(id, []);
    }
    const visibilityIds = commitVisibility(pendingVisibility);
    const categories = Number(keys.size > 0) + Number(!!geometryIds) + Number(!!visibilityIds);
    if (categories > 1) {
      const ids = new Set(keys.keys());
      for (const id of geometryIds ?? []) ids.add(id);
      for (const id of visibilityIds ?? []) ids.add(id);
      emit([...ids], 'objects', keys.size ? keys : undefined, geometryIds, visibilityIds, pendingImmediate);
    } else if (geometryIds) emit([...geometryIds], resized ? 'geometry' : 'placement');
    else if (visibilityIds) emit([...visibilityIds], 'visibility');
    else if (keys.size || publishValues) emit([...keys.keys()], 'values', keys, undefined, undefined, pendingImmediate);
  }

  function validateObjectPatch(patch, row = false) {
    if (!record(patch) || Object.keys(patch).some(key =>
      !['inputs', 'visible', 'placement', 'bounds', 'animate'].includes(key) && !(row && key === 'objectId')) ||
      (Object.hasOwn(patch, 'animate') && typeof patch.animate !== 'boolean')) {
      throw new Error('INVALID_OBJECT_PATCH');
    }
  }

  function updateObjects(updates, patch, shared) {
    alive();
    if (!Array.isArray(updates)) throw new Error('UPDATES_ARRAY_REQUIRED');
    let sharedInputs;
    let sharedGeometry;
    if (shared) {
      validateObjectPatch(patch);
      if (Object.hasOwn(patch, 'inputs')) sharedInputs = readInputs(patch.inputs);
      if (Object.hasOwn(patch, 'visible') && typeof patch.visible !== 'boolean') throw new Error('INVALID_VISIBILITY');
      sharedGeometry = validateGeometryFields(patch);
    }
    const pendingInputs = new Map();
    let pendingImmediate;
    let pendingGeometry;
    let pendingVisibility;
    let publishValues = !updates.length;
    for (const update of updates) {
      const change = shared ? patch : update;
      if (!shared) validateObjectPatch(change, true);
      const id = shared ? update : change.objectId;
      if (aliases?.has(id)) throw new Error(`UNKNOWN_OBJECT:${id}`);
      const owner = inputOwner(id);
      if (Object.hasOwn(change, 'inputs')) {
        const entries = sharedInputs ?? readInputs(change.inputs);
        prepareInputs(pendingInputs, owner, entries);
        if (change.animate === false) {
          const immediate = pendingImmediate?.get(owner) ?? new Set();
          for (const [key] of entries) immediate.add(key);
          (pendingImmediate ??= new Map()).set(owner, immediate);
        } else if (pendingImmediate?.has(owner)) {
          const immediate = pendingImmediate.get(owner);
          for (const [key] of entries) immediate.delete(key);
          if (!immediate.size) pendingImmediate.delete(owner);
        }
        publishValues = true;
      }
      if (Object.hasOwn(change, 'placement') || Object.hasOwn(change, 'bounds')) {
        const decoration = bindings.get(id)?.decoration;
        if (decoration && Object.hasOwn(change, 'bounds')) throw new Error('DECORATION_BOUNDS_UNSUPPORTED');
        const current = pendingGeometry?.get(id) ?? admitted.objects.get(id) ?? (decoration ? objects.get(id) : undefined);
        if (!current) throw new Error(`UNKNOWN_OBJECT:${id}`);
        const next = prepareGeometry(current, change, sharedGeometry);
        (pendingGeometry ??= new Map()).set(id, next);
      }
      if (Object.hasOwn(change, 'visible')) {
        prepareVisibility(pendingVisibility ??= new Map(), id, change.visible);
      }
    }
    commitObjects(pendingInputs, pendingGeometry, pendingVisibility, publishValues, pendingImmediate);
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
    objects: Object.freeze({
      get: getObject,
      update(id, patch) { updateObjects([id], patch, true); },
      updateMany(updates, patch) { updateObjects(updates, patch, arguments.length > 1); },
    }),
    selectionId: selectedRef,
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
    values(id) { alive(); return {...inputs.get(inputOwner(id))}; },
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
        if (!isVisible(id, binding) || binding.selectable === false) continue;
        const object = objects.get(id);
        if (contains(object, x, y)) return selectedRef(id);
        if (object.placement === null) continue;
        const values = inputs.get(selectedRef(id)) ?? {};
        for (const element of binding.elements) {
          if (!element.extendHitArea || resolve(element.visible, values) === false) continue;
          let rectangle;
          if (element.kind === 'text') {
            const text = String(resolve(element.text, values) ?? '');
            if (!text.length) continue;
            if (usesAutoTextFrame(element.frame, object)) {
              if (!measureText) continue;
              rectangle = layoutTextFrame(text, element, object, values, measureText).rect;
            }
          }
          rectangle ??= layout(element.frame, object, values);
          if (rectangle.width > 0 && rectangle.height > 0 && containsElement(object, element, rectangle, x, y)) return selectedRef(id);
        }
      }
      return null;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      geometryReaders.delete(runtime);
      bounds.dispose();
      for (const subscription of subscriptions) subscription.active = false;
      subscriptions = [];
      notifications.length = 0;
      objects.clear();
      if (objects !== admitted.objects) admitted.objects.clear();
      admitted.parents.clear();
      admitted.children.clear();
      admitted.hierarchies.clear();
      aliases?.clear();
      duplicates?.clear();
      grids.clear();
      relations.clear();
      bindings.clear();
      lines.clear();
      for (const key of Object.keys(assets)) delete assets[key];
      inputs.clear();
      visibilityOverrides.clear();
      reverseRelations.clear();
      sequence.length = 0;
    },
  };
  geometryReaders.set(runtime, id => { alive(); return object(id); });
  return runtime;
}
