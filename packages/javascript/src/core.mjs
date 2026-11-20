import {geometryReaders} from './geometry-reader.mjs';
import {createViewBounds} from './view-bounds.mjs';
import {compileStoredAppearance} from './stored-appearance.mjs';
import {admitStructure, finite, readBounds, structureQueries} from './structure.mjs';
import {containsElement, labelRectangle} from './element-geometry.mjs';
export {createStructure, transformPoint} from './structure.mjs';

export function contains(object, x, y) {
  if (object.placement === null) return false;
  const radians = (object.angle ?? 0) * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const dx = x - object.x;
  const dy = y - object.y;
  const u = (dx * cosine + dy * sine) / (object.scaleX ?? 1);
  const v = (-dx * sine + dy * cosine) / (object.scaleY ?? 1);
  return u >= 0 && v >= 0 && u <= object.width && v <= object.height;
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireArrayOrder(value) {
  if ('order' in value || 'zIndex' in value) throw new Error('NUMERIC_ORDER_UNSUPPORTED');
}

function slot(value) {
  return record(value) && Object.hasOwn(value, 'input') && typeof value.input === 'string' && value.input.length > 0;
}

function nonnegative(value) {
  return Number.isFinite(value) && value >= 0;
}

function inputDependencies(elements) {
  const dependencies = new Map();
  for (const [index, element] of elements.entries()) {
    for (const value of [element.frame?.heightFraction, element.fill, element.text, element.visible]) {
      if (!slot(value)) continue;
      if (!dependencies.has(value.input)) dependencies.set(value.input, new Set());
      dependencies.get(value.input).add(index);
    }
  }
  return dependencies;
}

function validateFrame(frame) {
  if (!record(frame)) throw new Error('INVALID_ELEMENT_FRAME');
  for (const key of ['width', 'height']) {
    const value = frame[key];
    if (value !== undefined && !nonnegative(value) && !(typeof value === 'string' && /^\d+(?:\.\d+)?%$/.test(value))) {
      throw new Error('INVALID_ELEMENT_FRAME_SIZE');
    }
  }
  if (frame.anchor !== undefined && !['center', 'top', 'bottom'].includes(frame.anchor)) {
    throw new Error('INVALID_ELEMENT_ANCHOR');
  }
  if (frame.heightFraction !== undefined && !Number.isFinite(frame.heightFraction) && !slot(frame.heightFraction)) {
    throw new Error('INVALID_ELEMENT_HEIGHT_FRACTION');
  }
  for (const box of [frame.inset, frame.margin]) {
    if (box === undefined || (box === frame.inset && nonnegative(box))) continue;
    if (!record(box) || Object.values(box).some(value => !nonnegative(value))) throw new Error('INVALID_ELEMENT_INSETS');
  }
}

function bindAppearance(appearance, objects, grids, relations, stored) {
  if (!record(appearance)) throw new Error('APPEARANCE_OBJECT_REQUIRED');
  const {assets = {}, definitions = {}, scene = []} = stored ? appearance : structuredClone(appearance);
  const bindings = new Map();
  const sequence = [];
  const seen = new Set();
  const elementsByDefinition = new Map();

  function validateElement(element) {
    if (!record(element) || typeof element.id !== 'string' || !element.id) throw new Error('INVALID_ELEMENT_ID');
    requireArrayOrder(element);
    if (!['rect', 'text', 'image'].includes(element.kind)) throw new Error('UNSUPPORTED_ELEMENT');
    if (element.orientation !== undefined && !['follow', 'readable'].includes(element.orientation)) throw new Error('INVALID_ORIENTATION');
    if (element.extendHitArea !== undefined && typeof element.extendHitArea !== 'boolean') throw new Error('INVALID_EXTENDED_HIT');
    if (element.frame !== undefined) {
      validateFrame(element.frame);
      for (const axis of ['x','y']) if (element.frame[axis] !== undefined) finite(element.frame[axis], 'frame.' + axis);
    }
    if (element.kind === 'text' && element.fit !== undefined && element.fit !== 'contain') {
      throw new Error('INVALID_TEXT_FIT');
    }
    if (element.visible !== undefined && typeof element.visible !== 'boolean' && !slot(element.visible)) {
      throw new Error('INVALID_ELEMENT_VISIBILITY');
    }
    if (element.fill !== undefined && typeof element.fill !== 'string' && !slot(element.fill)) {
      throw new Error('INVALID_ELEMENT_FILL');
    }
    if (element.kind === 'rect' && ((element.radius !== undefined && !nonnegative(element.radius)) ||
        (element.opacity !== undefined && (!nonnegative(element.opacity) || element.opacity > 1)) ||
        (element.border !== undefined && (!record(element.border) || !nonnegative(element.border.width) ||
          typeof element.border.color !== 'string')))) throw new Error('INVALID_RECT_STYLE');
    if (element.kind === 'image' && (!Object.hasOwn(assets, element.asset) ||
        typeof assets[element.asset]?.source !== 'string' || !assets[element.asset].source)) throw new Error('UNKNOWN_ASSET');
  }

  for (const [id, definition] of Object.entries(definitions)) {
    const elements = new Map();
    for (const element of definition.elements) {
      validateElement(element);
      if (elements.has(element.id)) throw new Error('DUPLICATE_ELEMENT');
      elements.set(element.id, element);
    }
    const list = [...elements.values()];
    elementsByDefinition.set(id, {byId: elements, elements: list, dependencies: inputDependencies(list)});
  }

  function reserve(id) {
    if (typeof id !== 'string' || !id) throw new Error('INVALID_SCENE_ID');
    if (seen.has(id)) throw new Error('DUPLICATE_SCENE_ID');
    seen.add(id);
  }

  function walk(nodes, parent) {
    for (const node of nodes) {
      requireArrayOrder(node);
      if (node.gridId) {
        if (!grids.has(node.gridId) || parent) throw new Error('UNKNOWN_OR_NESTED_GRID');
        reserve(node.gridId);
        walk(node.children ?? [], node.gridId);
        continue;
      }
      if (node.objectId) {
        const object = objects.get(node.objectId);
        const definition = elementsByDefinition.get(node.definition);
        if (!object || !definition) throw new Error('INVALID_BINDING');
        if (!stored && object.group !== parent) throw new Error('GRID_MEMBERSHIP_MISMATCH');
        reserve(object.id);
        let {elements, dependencies} = definition;
        if (node.elementOverrides !== undefined) {
          if (!record(node.elementOverrides)) throw new Error('INVALID_ELEMENT_OVERRIDE');
          for (const [id, override] of Object.entries(node.elementOverrides)) {
            if (!definition.byId.has(id) || !record(override) || (Object.hasOwn(override, 'id') && override.id !== id)) {
              throw new Error('INVALID_ELEMENT_OVERRIDE');
            }
          }
          elements = [...elements];
          for (const [index, element] of elements.entries()) {
            if (!Object.hasOwn(node.elementOverrides, element.id)) continue;
            elements[index] = {...element, ...node.elementOverrides[element.id]};
            validateElement(elements[index]);
          }
          dependencies = inputDependencies(elements);
        }
        bindings.set(object.id, {...node, elements, dependencies});
        sequence.push({type: 'object', id: object.id});
        continue;
      }
      if (node.relationId) {
        if (!relations.has(node.relationId)) throw new Error('UNKNOWN_RELATION');
        reserve(node.relationId);
        sequence.push({type: 'relation', id: node.relationId, style: node});
        continue;
      }
      if (node.kind === 'polyline' && Array.isArray(node.points)) {
        if (objects.has(node.id) || grids.has(node.id) || relations.has(node.id)) {
          throw new Error('DECORATION_ID_CONFLICT');
        }
        reserve(node.id);
        for (const [x, y] of node.points) {
          finite(x, 'point.x');
          finite(y, 'point.y');
        }
        sequence.push({type: 'decoration', id: node.id, style: node});
        continue;
      }
      throw new Error('UNSUPPORTED_SCENE_NODE');
    }
  }

  walk(scene);
  return {assets, bindings, sequence};
}

// Explicit boundary for checked-in PoC fixtures and the benchmark harness.
export function createCore(structure, appearance) {
  if (structure && Object.hasOwn(structure, 'schemaVersion')) return createDocumentCore(structure, appearance);
  return runtimeCore(admitStructure(structure), appearance);
}

export function createDocumentCore(document, view = 'layoutView') {
  if (document?.schemaVersion !== 1) throw new Error('UNSUPPORTED_SCHEMA_VERSION');
  if (!record(document) || Object.keys(document).some(key => !['schemaVersion','structure','appearance','metadata'].includes(key))) {
    throw new Error('INVALID_STORED_DOCUMENT_FIELDS');
  }
  if (document.metadata !== undefined && !record(document.metadata)) throw new Error('INVALID_DOCUMENT_METADATA');
  const admitted = admitStructure(document);
  const projection = compileStoredAppearance(document.appearance, admitted, view);
  return runtimeCore(admitted, projection.appearance, projection, view);
}

function runtimeCore(admitted, appearance, projection, view) {
  const {grids, relations, reverseRelations} = admitted;
  const objects = projection?.objects ?? admitted.objects;
  const separateObjects = objects !== admitted.objects;
  const aliases = projection?.aliases;
  const duplicates = projection?.duplicates;
  const selectedRef = id => aliases?.get(id) ?? id;
  const {assets, bindings, sequence} = bindAppearance(appearance, objects, grids, relations, !!projection);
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

  const bounds = createViewBounds({sequence, objects, graph: admitted, bindings, isVisible, selectedRef, duplicates, view});

  function inputOwner(id) {
    const ref = selectedRef(id);
    if (!admitted.objects.has(ref) && !objects.has(ref) && !relations.has(ref) && !grids.has(ref)) throw new Error('UNKNOWN_OBJECT:' + id);
    return ref;
  }

  function emit(ids, reason, keys, geometryIds, visibilityIds) {
    const change = {ids, reason, revision: ++revision};
    if (keys) change.keys = keys;
    if (geometryIds) change.geometryIds = geometryIds;
    if (visibilityIds) change.visibilityIds = visibilityIds;
    if (!subscriptions.length) return;
    // A listener can commit another change while this revision is being delivered.
    notifications.push({change, recipients: subscriptions});
    if (dispatching) return;
    dispatching = true;
    let failures;
    try {
      for (let index = 0; index < notifications.length; index++) {
        const {change: committed, recipients} = notifications[index];
        for (let recipient = 0; recipient < recipients.length; recipient++) {
          const subscription = recipients[recipient];
          if (!subscription.active) continue;
          try {
            // Notifications own their containers. Only the final recipient can
            // mutate the original; the usual single renderer needs no copy.
            const listener = subscription.listener;
            listener(recipient === recipients.length - 1 ? committed : structuredClone(committed));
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

  function commitInputs(pending) {
    const changed = new Map();
    for (const [id, patch] of pending) {
      const current = inputs.get(id) ?? Object.create(null);
      const keys = [];
      for (const [key, value] of patch) {
        if (value === null) {
          if (Object.hasOwn(current, key)) {
            delete current[key];
            keys.push(key);
          }
        } else if (!Object.is(current[key], value)) {
          current[key] = value;
          keys.push(key);
        }
      }
      if (!keys.length) continue;
      inputs.set(id, current);
      changed.set(id, keys);
    }
    if (duplicates?.size) {
      for (const [id, keys] of changed) {
        for (const displayId of duplicates.get(id) ?? []) changed.set(displayId, keys);
      }
    }
    return changed;
  }

  function prepareVisibility(pending, id, visible) {
    object(id);
    if (!bindings.has(id) || typeof visible !== 'boolean') throw new Error('INVALID_VISIBILITY');
    for (const key of duplicates?.get(id) ?? [id]) pending.set(key, visible);
  }

  function commitVisibility(pending, includeUnchanged = false) {
    let changed;
    for (const [id, visible] of pending ?? []) {
      if (isVisible(id, bindings.get(id)) === visible) continue;
      if ((bindings.get(id).visible !== false) === visible) visibilityOverrides.delete(id);
      else visibilityOverrides.set(id, visible);
      (changed ??= new Set()).add(id);
    }
    return changed && includeUnchanged ? new Set(pending.keys()) : changed;
  }

  function commitObjects(pendingInputs, pendingGeometry, pendingVisibility, publishValues) {
    const keys = commitInputs(pendingInputs);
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
      emit([...ids], 'objects', keys.size ? keys : undefined, geometryIds, visibilityIds);
    } else if (geometryIds) emit([...geometryIds], resized ? 'geometry' : 'placement');
    else if (visibilityIds) emit([...visibilityIds], 'visibility');
    else if (keys.size || publishValues) emit([...keys.keys()], 'values', keys);
  }

  function validateObjectPatch(patch, row = false) {
    if (!record(patch) || Object.keys(patch).some(key =>
      !['inputs', 'visible', 'placement', 'bounds'].includes(key) && !(row && key === 'objectId'))) {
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
    let pendingGeometry;
    let pendingVisibility;
    let publishValues = !updates.length;
    for (const update of updates) {
      const change = shared ? patch : update;
      if (!shared) validateObjectPatch(change, true);
      const id = shared ? update : change.objectId;
      const owner = inputOwner(id);
      if (Object.hasOwn(change, 'inputs')) {
        prepareInputs(pendingInputs, owner, sharedInputs ?? readInputs(change.inputs));
        publishValues = true;
      }
      if (Object.hasOwn(change, 'placement') || Object.hasOwn(change, 'bounds')) {
        const current = pendingGeometry?.get(id) ?? admitted.objects.get(id);
        if (!current) throw new Error(`UNKNOWN_OBJECT:${id}`);
        const next = prepareGeometry(current, change, sharedGeometry);
        (pendingGeometry ??= new Map()).set(id, next);
      }
      if (Object.hasOwn(change, 'visible')) {
        prepareVisibility(pendingVisibility ??= new Map(), id, change.visible);
      }
    }
    commitObjects(pendingInputs, pendingGeometry, pendingVisibility, publishValues);
  }

  const runtime = {
    get revision() { return revision; },
    get disposed() { return disposed; },
    get structure() { return queries; },
    objects: Object.freeze({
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
    relation: queries.relation,
    visible(id) { alive(); object(id); return isVisible(id, bindings.get(id)); },
    subscribe(listener) {
      alive();
      let subscription = subscriptions.find(entry => entry.listener === listener);
      if (!subscription) {
        subscription = {listener, active: true};
        subscriptions = [...subscriptions, subscription];
      }
      return () => {
        if (!subscription.active) return false;
        subscription.active = false;
        subscriptions = subscriptions.filter(entry => entry !== subscription);
        return true;
      };
    },
    setInputs(updates) {
      alive();
      if (!Array.isArray(updates)) throw new Error('UPDATES_ARRAY_REQUIRED');
      const pending = new Map();
      for (const update of updates) {
        const objectId = inputOwner(update.objectId);
        prepareInputs(pending, objectId, readInputs(update.inputs));
      }
      const changed = commitInputs(pending);
      emit([...changed.keys()], 'values', changed);
    },
    setVisible(id, visible) {
      alive();
      const pending = new Map();
      prepareVisibility(pending, id, visible);
      const ids = commitVisibility(pending, true);
      if (ids) emit([...ids], 'visibility');
    },
    setPlacement(id, placement) {
      alive();
      const next = prepareGeometry(object(id), {placement});
      commitObjects(new Map(), new Map([[id, next]]), undefined, false);
    },
    setGeometry(id, patch) {
      alive();
      const current = admitted.objects.get(id);
      if (!current) throw new Error(`UNKNOWN_OBJECT:${id}`);
      if (!record(patch) || Object.keys(patch).some(key => key !== 'placement' && key !== 'bounds')) {
        throw new Error('INVALID_GEOMETRY_PATCH');
      }
      const next = prepareGeometry(current, patch);
      commitObjects(new Map(), new Map([[id, next]]), undefined, false);
    },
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
          if (!element.extendHitArea || resolve(element.visible, values) === false ||
              (element.kind === 'text' && !String(resolve(element.text, values) ?? '').length)) continue;
          let rectangle = layout(element.frame, object, values);
          if (element.kind === 'text') rectangle = labelRectangle(rectangle, element.frame?.anchor, element.fit === 'contain');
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
      admitted.parents?.clear();
      admitted.children?.clear();
      admitted.hierarchies?.clear();
      aliases?.clear();
      duplicates?.clear();
      grids.clear();
      relations.clear();
      bindings.clear();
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

export function resolve(value, inputs) {
  if (!record(value) || !Object.hasOwn(value, 'input')) return value;
  return Object.hasOwn(inputs, value.input) ? inputs[value.input] : undefined;
}

export function layout(frame = {}, object, inputs = {}) {
  const raw = frame.inset ?? 0;
  const inset = typeof raw === 'number' ? {top: raw, right: raw, bottom: raw, left: raw} : raw;
  const margin = frame.margin ?? {};
  const left = (inset.left ?? 0) + (margin.left ?? 0);
  const top = (inset.top ?? 0) + (margin.top ?? 0);
  const x = left + (frame.x ?? 0);
  const y = top + (frame.y ?? 0);
  const contentWidth = Math.max(0, object.width - left - (inset.right ?? 0) - (margin.right ?? 0));
  const contentHeight = Math.max(0, object.height - top - (inset.bottom ?? 0) - (margin.bottom ?? 0));
  const size = (value, total) => {
    if (value === undefined) return total;
    return typeof value === 'string' && value.endsWith('%') ? parseFloat(value) / 100 * total : value;
  };
  const width = size(frame.width, contentWidth);
  const fraction = resolve(frame.heightFraction, inputs);
  const fullHeight = size(frame.height, contentHeight);
  const height = frame.heightFraction === undefined
    ? fullHeight
    : fullHeight * (Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0);
  const positionY = frame.anchor === 'bottom'
    ? y + contentHeight - height
    : frame.anchor === 'top' ? y : y + (contentHeight - height) / 2;
  return {x: x + (contentWidth - width) / 2, y: positionY, width, height};
}
