import {cloneSnapshotJSON} from './snapshot-json.mjs';
import {overrideDefinition, sameStoredAppearance} from './stored-appearance.mjs';
import {expandInset} from './frame-inset.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const check = (condition, message) => { if (!condition) throw new Error(message); };
const common = ['frame','visible','orientation','extendHitArea','alpha'];
const shapes = {
  rect:[...common,'fill','border','radius'],
  text:[...common,'text','fill','font','lineHeight','letterSpacing','wrap','overflow','align'],
  image:[...common,'asset','tint'],
  frame:['x','y','width','height','inset','anchor'],
  rectangleFrame:['x','y','width','height','inset','anchor','heightFraction'],
  inset:['top','right','bottom','left'], border:['width','color','align'],
  font:['size','weight'], size:['min','max'],
};
function allowed(value, keys) {
  check(record(value) && Object.keys(value).every(key => keys.includes(key)), 'EDITOR_INVALID_PATCH_FIELD');
}
function assignLocal(target, key, value) {
  if (value === null) delete target[key];
  else Object.defineProperty(target, key, {value, enumerable:true, writable:true, configurable:true});
}

// Apply to the local stored fields, never to renderer values or resolved colors.
function localElement(current, patch, shape) {
  allowed(patch, shapes[shape] ?? []);
  const next = {...current};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) { delete next[key]; continue; }
    if (record(value) && !['fill','color','tint','radius'].includes(key)) {
      let previous = current?.[key];
      let changes = value;
      if (key === 'inset') {
        changes = expandInset(value, true);
        if (record(previous) || typeof previous === 'number') previous = expandInset(previous);
      }
      const child = localElement(record(previous) ? previous : {}, changes,
        key === 'frame' && shape === 'rect' ? 'rectangleFrame' : key);
      if (!Object.keys(child).length && Object.keys(changes).length) delete next[key];
      else next[key] = child;
    } else assignLocal(next, key, value);
  }
  return next;
}
function definition(draft, binding, inherited) {
  if (binding.elements !== undefined) return {elements:binding.elements};
  if (binding.definition !== undefined) {
    const base = draft.get('definition', binding.definition);
    check(base, 'EDITOR_UNKNOWN_DEFINITION');
    return base;
  }
  return inherited;
}
function effective(draft, binding, inherited) {
  const base = definition(draft, binding, inherited);
  check(base, 'EDITOR_APPEARANCE_REQUIRED');
  const resolved = binding.overrides === undefined ? base : overrideDefinition(base, binding.overrides);
  if (!inherited) return resolved;
  const policies = {};
  if (resolved.visible === undefined && inherited.visible !== undefined) policies.visible = inherited.visible;
  if (binding.definition === undefined && resolved.interactive === undefined && inherited.interactive !== undefined)
    policies.interactive = inherited.interactive;
  return Object.keys(policies).length ? {...policies, ...resolved} : resolved;
}
function elements(draft, binding, changes, inherited) {
  allowed(changes, ['add','update','remove','move']);
  for (const value of Object.values(changes)) check(Array.isArray(value), 'EDITOR_ELEMENT_ARRAY_REQUIRED');
  const base = definition(draft, binding, inherited);
  check(base && Array.isArray(base.elements), 'EDITOR_ELEMENTS_REQUIRED');
  let next = {...binding};
  const shared = binding.elements === undefined;
  let overrides = {...binding.overrides};
  let local = shared ? [...(overrides.elements ?? [])] : [...binding.elements];
  const initial = effective(draft, binding, inherited);
  const known = new Map(initial.elements.map(element => [element.id, element]));
  const claims = new Map();
  const claim = (id, operation) => {
    check(typeof id === 'string' && id.length > 0, 'EDITOR_INVALID_ELEMENT_ID');
    check(!claims.has(id) || claims.get(id) === operation, 'EDITOR_CONFLICTING_ELEMENT_OPERATIONS');
    claims.set(id, operation);
  };
  for (const patch of changes.update ?? []) {
    check(record(patch), 'EDITOR_INVALID_ELEMENT_PATCH');
    claim(patch.id, 'update');
  }
  for (const id of changes.remove ?? []) claim(id, 'remove');
  for (const input of changes.add ?? []) { check(record(input), 'EDITOR_INVALID_ELEMENT'); claim(input.id, 'add'); }
  for (const {id, ...patch} of changes.update ?? []) {
    const existing = known.get(id);
    check(existing, 'EDITOR_UNKNOWN_ELEMENT');
    const index = local.findIndex(element => element.id === id);
    const current = index < 0 ? {} : local[index];
    const {id: ignored, kind, ...fields} = current;
    const updated = localElement(fields, patch, existing.kind);
    const entry = {id, ...(!shared && {kind}), ...updated};
    if (shared && Object.keys(updated).length === 0) { if (index >= 0) local.splice(index, 1); }
    else if (index < 0) local.push(entry);
    else local[index] = entry;
  }
  if (shared && !sameStoredAppearance(local, binding.overrides?.elements ?? [])) {
    if (local.length) overrides.elements = local;
    else delete overrides.elements;
    if (Object.keys(overrides).length) next.overrides = overrides;
    else delete next.overrides;
  } else if (!shared) next.elements = local;
  const resolved = effective(draft, next, inherited);
  const ordered = new Map(resolved.elements.map(element => [element.id, element]));
  for (const id of changes.remove ?? []) ordered.delete(id);
  for (const input of changes.add ?? []) {
    check(!ordered.has(input.id), 'EDITOR_DUPLICATE_ELEMENT');
    check(['rect','text','image'].includes(input.kind), 'EDITOR_INVALID_ELEMENT_KIND');
    ordered.set(input.id, input);
  }
  let output = [...ordered.values()];
  for (const move of changes.move ?? []) {
    allowed(move, ['id','before','after']);
    const before = Object.hasOwn(move, 'before');
    check(before !== Object.hasOwn(move, 'after'), 'EDITOR_INVALID_ELEMENT_MOVE');
    const anchor = before ? move.before : move.after;
    check(typeof move.id === 'string' && typeof anchor === 'string' && move.id !== anchor, 'EDITOR_INVALID_ELEMENT_MOVE');
    const index = output.findIndex(element => element.id === move.id);
    check(index >= 0 && output.some(element => element.id === anchor), 'EDITOR_UNKNOWN_ELEMENT');
    const [moved] = output.splice(index, 1);
    output.splice(output.findIndex(element => element.id === anchor) + (before ? 0 : 1), 0, moved);
  }
  if (!sameStoredAppearance(output, resolved.elements)) {
    delete next.definition;
    delete next.overrides;
    next.elements = output;
    // Inlining detaches from the definition, retaining its authored policies.
    for (const flag of ['visible','interactive']) {
      if (next[flag] === undefined && resolved[flag] !== undefined) next[flag] = resolved[flag];
    }
  }
  return next;
}
function patchBinding(draft, binding, patch, inherited) {
  let next = {...binding};
  for (const flag of ['visible','interactive']) {
    if (!Object.hasOwn(patch, flag)) continue;
    check(patch[flag] === null || typeof patch[flag] === 'boolean', 'EDITOR_INVALID_FLAG');
    assignLocal(next, flag, patch[flag]);
  }
  if (patch.elements !== undefined) next = elements(draft, next, patch.elements, inherited);
  if (patch.style !== undefined) {
    allowed(patch.style, ['color','width','cap','join','alpha','fill','border']);
    const shared = next.definition !== undefined;
    const style = {...(shared ? next.overrides : next)};
    for (const [key, value] of Object.entries(patch.style)) assignLocal(style, key, value);
    if (shared) {
      if (Object.keys(style).length) next.overrides = style;
      else delete next.overrides;
    } else next = style;
  }
  return next;
}
function coordinates(current, patch, keys, {positive = false, reset = false} = {}) {
  allowed(patch, keys);
  const next = {...current};
  for (const [key, value] of Object.entries(patch)) {
    check((reset && value === null) || (Number.isFinite(value) && (!positive || value > 0)), 'EDITOR_INVALID_COORDINATE');
    assignLocal(next, key, value);
  }
  return next;
}

// A multi-cell patch owns a single writable copy per grid binding. The draft
// is discarded after the transaction, so a later edit never mutates history.
function patchCell(draft, grid, cell, id, patch) {
  const children = grid.children !== undefined;
  const field = children ? 'children' : 'cellOverrides';
  let writable = draft.gridWrites?.get(grid);
  const entries = grid[field] ?? [];
  const key = children ? id : cell.row + '.' + cell.column;
  const entryKey = entry => children ? entry.ref : entry.cell.join('.');
  const index = writable ? writable.get(key) : entries.findIndex(item => entryKey(item) === key);
  const missing = index === undefined || index < 0;
  check(!children || !missing, 'EDITOR_APPEARANCE_REQUIRED');
  const entry = missing ? {cell:[cell.row,cell.column]} : entries[index];
  const common = children ? undefined : {...effective(draft, grid)};
  if (common) {
    for (const flag of ['visible','interactive']) if (grid[flag] === true) common[flag] = true;
  }
  const updated = patchBinding(draft, entry, patch, common);
  if (sameStoredAppearance(entry, updated)) return;
  const next = writable ? entries : entries.slice();
  if (missing) {
    writable?.set(key, next.length);
    next.push(updated);
  } else next[index] = updated;
  if (!writable) {
    const layer = {...grid, [field]:next};
    draft.set('layer', cell.gridId, layer);
    draft.gridWrites?.set(layer, new Map(next.map((item, i) => [entryKey(item), i])));
  }
}

const permitted = {
  object:['label','attributes','placement','bounds','pointAnchor','visible','interactive','elements'],
  grid:['label','attributes','placement','cellBounds','gap','visible','interactive'],
  cell:['visible','interactive','elements'],
  connection:['label','attributes','visible','style'],
  polyline:['label','attributes','interactive','visible','style'], hierarchy:['label'],
};

function validateKind(kind, patch) {
  check(permitted[kind], 'EDITOR_UNSUPPORTED_OBJECT_KIND');
  allowed(patch, permitted[kind]);
}

// Only detached coordinate patches reach this path.
export function applyGeometryPatch(row, patch) {
  validateKind(row.kind, patch);
  return patchGeometry(row, patch);
}

function patchGeometry(row, patch) {
  const nextRow = {...row};
  if (patch.pointAnchor) nextRow.pointAnchor = patch.pointAnchor;
  if (Object.hasOwn(patch, 'placement')) {
    check(row.placement !== null, 'EDITOR_PLACED_OBJECT_REQUIRED');
    nextRow.placement = coordinates(row.placement, patch.placement, ['x','y','angle']);
  }
  if (Object.hasOwn(patch, 'bounds')) {
    check(row.placement !== null, 'EDITOR_PLACED_OBJECT_REQUIRED');
    if (patch.bounds === null) delete nextRow.bounds;
    else nextRow.bounds = coordinates(row.bounds, patch.bounds, ['width','height'], {positive:true, reset:true});
  }
  if (Object.hasOwn(patch, 'cellBounds'))
    nextRow.cellBounds = coordinates(row.cellBounds, patch.cellBounds, ['width','height'], {positive:true});
  if (Object.hasOwn(patch, 'gap')) {
    if (patch.gap === null) delete nextRow.gap;
    else nextRow.gap = coordinates(row.gap, patch.gap, ['x','y'], {reset:true});
  }
  return nextRow;
}

export function applyAuthoredPatch(draft, id, input, detached = false) {
  const patch = detached ? input : cloneSnapshotJSON(input, {strict:true});
  allowed(patch, ['label','attributes','placement','bounds','pointAnchor','cellBounds','gap','visible','interactive','style','elements']);
  const row = draft.get('row', id);
  const cell = row ? undefined : draft.cell(id);
  check(row || cell, 'EDITOR_UNKNOWN_OBJECT');
  const kind = row?.kind ?? 'cell';
  validateKind(kind, patch);
  const nextRow = row && patchGeometry(row, patch);
  if (Object.hasOwn(patch, 'label')) {
    check(patch.label === null || typeof patch.label === 'string', 'EDITOR_INVALID_LABEL');
    assignLocal(nextRow, 'label', patch.label);
  }
  if (Object.hasOwn(patch, 'attributes')) {
    check(patch.attributes === null || record(patch.attributes), 'EDITOR_INVALID_ATTRIBUTES');
    assignLocal(nextRow, 'attributes', patch.attributes);
  }
  const appearance = ['visible','interactive','elements','style'].some(key => Object.hasOwn(patch, key));
  if (appearance) {
    const direct = draft.get('layer', id);
    if (direct) {
      const updated = patchBinding(draft, direct, patch);
      if (!sameStoredAppearance(direct, updated)) draft.set('layer', id, updated);
    }
    else {
      check(cell, 'EDITOR_APPEARANCE_REQUIRED');
      const grid = draft.get('layer', cell.gridId);
      check(grid, 'EDITOR_APPEARANCE_REQUIRED');
      patchCell(draft, grid, cell, id, patch);
    }
  }
  if (row && !sameStoredAppearance(row, nextRow)) draft.set('row', id, nextRow);
}
