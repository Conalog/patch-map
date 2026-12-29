import {expandInset, normalizeFrameInset} from './frame-inset.mjs';
import {isImageSource} from './image-source.mjs';
import {readColorPalette, resolveColorToken} from './color-palette.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const polygonFields = ['fill', 'border', 'alpha'];
const lineFields = ['color','width','cap','join','alpha'];
function check(condition, message) { if (!condition) throw new Error(message); }
function array(value, message) { check(Array.isArray(value), message); return value; }
function id(value) { return typeof value === 'string' && value.length > 0; }

function allowed(value, fields, error) {
  check(record(value) && Object.keys(value).every(key => fields.includes(key)), error);
}

function mergeFields(base, patch) {
  const result = {...base};
  for (const [key, input] of Object.entries(patch)) {
    let value = input;
    let old = Object.hasOwn(base, key) ? base[key] : undefined;
    if (key === 'inset' && record(value)) {
      value = expandInset(value);
      if (Number.isFinite(old)) old = expandInset(old);
    }
    const nested = key !== 'fill' && key !== 'color' && key !== 'tint' && record(old) && record(value);
    Object.defineProperty(result, key, {value: nested ? mergeFields(old, value) : value,
      writable: true, configurable: true, enumerable: true});
  }
  return result;
}

// Keys compare authored data without changing field presence or array order.
// Unsupported values take the uncached path during admission.
export function storedAppearanceKey(value, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') return Number.isFinite(value) ? (Object.is(value, -0) ? '-0' : String(value)) : undefined;
  if (!record(value) && !Array.isArray(value)) return undefined;
  if (ancestors.has(value) || (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value)))) return undefined;
  ancestors.add(value);
  const keys = Array.isArray(value) ? Array.from({length:value.length}, (_, i) => String(i)) : Object.keys(value).toSorted();
  const parts = [];
  for (const key of keys) {
    const child = Object.hasOwn(value, key) ? storedAppearanceKey(value[key], ancestors) : undefined;
    if (child === undefined) { ancestors.delete(value); return undefined; }
    parts.push(Array.isArray(value) ? child : JSON.stringify(key) + ':' + child);
  }
  ancestors.delete(value);
  return Array.isArray(value) ? '[' + parts.join(',') + ']' : '{' + parts.join(',') + '}';
}

// Missing outer axes must be resolved without percentages or fitting to intrinsic text.
export function validateElementContext(element, bounds) {
  for (const axis of ['width','height']) {
    if (bounds[axis] !== undefined) continue;
    check(element.kind === 'text', 'ELEMENT_BOUNDS_REQUIRED');
    const dimension = element.frame?.[axis];
    check(typeof dimension !== 'string' || !dimension.endsWith('%'), 'FRAME_PERCENT_REQUIRES_BOUNDS');
    if (dimension === undefined || dimension === 'auto') {
      const size = element.font?.size;
      check(size === undefined || typeof size === 'number', 'TEXT_FONT_FIT_REQUIRES_FRAME_SIZE');
    }
  }
}

export function overrideDefinition(base, patch) {
  check(record(patch), 'INVALID_OVERRIDES');
  const {elements, ...fields} = patch;
  check(!Object.hasOwn(fields, 'kind'), 'OVERRIDE_KIND_CHANGE');
  const result = mergeFields(base, fields);
  if (elements === undefined) return result;
  check(Array.isArray(base.elements) && Array.isArray(elements), 'INVALID_ELEMENT_OVERRIDES');
  const changes = new Map();
  for (const entry of elements) {
    check(record(entry) && id(entry.id) && !changes.has(entry.id), 'INVALID_ELEMENT_OVERRIDE_ID');
    changes.set(entry.id, entry);
  }
  result.elements = base.elements.map(element => {
    const change = changes.get(element.id);
    if (!change) return element;
    changes.delete(element.id);
    check(!Object.hasOwn(change, 'kind'), 'OVERRIDE_KIND_CHANGE');
    return mergeFields(element, change);
  });
  check(changes.size === 0, 'UNKNOWN_OVERRIDE_ELEMENT');
  return result;
}

export function sameStoredAppearance(left, right) {
  if (left === right) return true;
  if (Array.isArray(left)) {
    return Array.isArray(right) && left.length === right.length && left.every((value, index) => sameStoredAppearance(value, right[index]));
  }
  if (!record(left) || !record(right) || Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key =>
    Object.hasOwn(right, key) && sameStoredAppearance(left[key], right[key]));
}

function changedFields(base, target) {
  const changes = [];
  for (const [key, value] of Object.entries(target)) {
    const previous = Object.hasOwn(base, key) ? base[key] : undefined;
    if (previous === value) continue;
    if (record(previous) && record(value)) {
      const nested = changedFields(previous, value);
      if (Object.keys(nested).length) changes.push([key, nested]);
      else if (Object.keys(previous).some(field => !Object.hasOwn(value, field))) changes.push([key, value]);
    } else if (!Array.isArray(value) || !sameStoredAppearance(previous, value)) {
      changes.push([key, value]);
    }
  }
  return Object.fromEntries(changes);
}

function scalarChangesPreserveFields(base, target, changes) {
  return Object.keys(base).every(key => Object.hasOwn(target, key)) &&
    Object.values(changes).every(value => value === null || typeof value !== 'object');
}

export function createDefinitionOverride(base, target) {
  const {kind, elements, ...fields} = target;
  if (base.kind !== kind || Array.isArray(base.elements) !== Array.isArray(elements)) return;
  const patch = changedFields(base, fields);
  let scalarChanges = scalarChangesPreserveFields(base, target, patch);
  if (elements) {
    if (base.elements.length !== elements.length) return;
    const changes = [];
    for (const [index, {id, kind, ...fields}] of elements.entries()) {
      const previous = base.elements[index];
      if (previous.id !== id || previous.kind !== kind) return;
      const changed = changedFields(previous, fields);
      scalarChanges &&= scalarChangesPreserveFields(previous, elements[index], changed);
      if (Object.keys(changed).length) changes.push({id, ...changed});
    }
    if (changes.length) patch.elements = changes;
  }
  // Scalar writes replace their values. The merge path below also verifies
  // compound changes and cases where the target omits an inherited field.
  if (scalarChanges) return patch;
  // Stored overrides cannot remove inherited keys and may normalize nested fields.
  if (sameStoredAppearance(overrideDefinition(base, patch), target)) return patch;
}

export function requiresImageAsset(element) {
  return element?.kind === 'image' && element.asset === undefined;
}

export function normalizeStoredLine(line, resolveColor) {
  checkViewFlags(line);
  allowed(line, ['kind','color','width','cap','join','alpha','visible'], 'INVALID_LINE_DEFINITION');
  if (record(line.color)) line.color = resolveColor(line.color);
  check(line.kind === 'line' && (line.width === undefined || (Number.isFinite(line.width) && line.width >= 0)) &&
    (line.color === undefined || typeof line.color === 'string') &&
    (line.alpha === undefined || (Number.isFinite(line.alpha) && line.alpha >= 0 && line.alpha <= 1)) &&
    (line.cap === undefined || ['butt', 'round', 'square'].includes(line.cap)) &&
    (line.join === undefined || ['round', 'miter', 'bevel'].includes(line.join)), 'INVALID_LINE_DEFINITION');
}

function normalizePolygon(paint, colors, path) {
  checkViewFlags(paint);
  allowed(paint, ['kind', 'visible', 'interactive', ...polygonFields], 'INVALID_POLYGON_DEFINITION');
  check(paint.fill !== undefined || paint.border !== undefined, 'POLYGON_PAINT_REQUIRED');
  if (record(paint.fill)) paint.fill = resolveColorToken(colors, paint.fill, path + '.fill');
  check(paint.fill === undefined || typeof paint.fill === 'string', 'INVALID_POLYGON_FILL');
  if (paint.border !== undefined) {
    const {border} = paint;
    allowed(border, ['width', 'color'], 'INVALID_POLYGON_BORDER');
    if (record(border.color)) border.color = resolveColorToken(colors, border.color, path + '.border.color');
    check(typeof border.color === 'string' && Number.isFinite(border.width) && border.width > 0, 'INVALID_POLYGON_BORDER');
  }
  check(paint.alpha === undefined || (Number.isFinite(paint.alpha) && paint.alpha >= 0 &&
    paint.alpha <= 1), 'INVALID_POLYGON_ALPHA');
}

function checkViewFlags(style) {
  check(style.visible === undefined || typeof style.visible === 'boolean', 'INVALID_VIEW_VISIBILITY');
  check(style.interactive === undefined || typeof style.interactive === 'boolean', 'INVALID_VIEW_INTERACTIVITY');
}

export function normalizeStoredElement(element, colors, path) {
  if (record(element?.fill) && (element.kind === 'rect' || element.kind === 'text'))
    element.fill = resolveColorToken(colors, element.fill, `${path}.fill`);
  if (element?.kind === 'rect' && record(element.border?.color))
    element.border = {...element.border, color:resolveColorToken(colors, element.border.color, `${path}.border.color`)};
  const frame = normalizeFrameInset(element?.frame);
  if (frame !== element?.frame) element.frame = frame;
  if (element?.kind === 'image' && record(element.tint))
    element.tint = resolveColorToken(colors, element.tint, `${path}.tint`);
  return element;
}

// Resolve authored bindings independently of scene and tree projection.
export function resolveBindings(input, graph, paletteOverrides, layoutIndex, layoutScene) {
  allowed(input, ['assets','palette','definitions','layoutView','treeView'], 'INVALID_APPEARANCE_FIELDS');
  const appearance = structuredClone(input);
  const {assets = {}, definitions = {}} = appearance;
  const colors = readColorPalette(appearance.palette, 'appearance.palette');
  for (const [name, color] of readColorPalette(paletteOverrides, 'options.palette', colors)) {
    colors.set(name, color);
  }
  check(record(assets) && record(definitions), 'INVALID_APPEARANCE_DICTIONARY');
  for (const asset of Object.values(assets)) {
    check(record(asset) && id(asset.source) &&
      (isImageSource(asset.source) || !/^[a-z][a-z\d+.-]*:/i.test(asset.source)), 'INVALID_ASSET');
  }
  const registered = Object.create(null);
  const byValue = new Map();
  const missingAssets = new Set();
  const overridesByBase = new WeakMap();
  let generated = 0;
  function register(def, name, path) {
    check(record(def), 'INVALID_DEFINITION');
    if (def.kind === 'polygon') return normalizePolygon(def, colors, path);
    if (def.kind === 'line') {
      normalizeStoredLine(def, color => resolveColorToken(colors, color, `${path}.color`));
      return;
    }
    checkViewFlags(def);
    allowed(def, ['elements','visible','interactive','kind','box'], 'INVALID_OBJECT_DEFINITION');
    check(def.kind === undefined || def.kind === 'object', 'INVALID_OBJECT_DEFINITION');
    check(Array.isArray(def.elements), 'INVALID_OBJECT_DEFINITION');
    if (byValue.has(def)) return byValue.get(def);
    if (name === undefined) {
      do { name = '@inline' + generated++; } while (Object.hasOwn(definitions, name));
    }
    for (const element of def.elements) {
      normalizeStoredElement(element, colors, `${path}.elements[${element?.id}]`);
      if (requiresImageAsset(element)) missingAssets.add(name);
    }
    registered[name] = def;
    byValue.set(def, name);
    return name;
  }
  for (const [name, def] of Object.entries(definitions)) {
    check(id(name), 'INVALID_DEFINITION_NAME');
    register(def, name, `appearance.definitions.${name}`);
  }
  function definition(reference, patch, line, path) {
    let def = typeof reference === 'string' ? (Object.hasOwn(definitions, reference) && definitions[reference]) : reference;
    check(record(def), 'UNKNOWN_DEFINITION');
    if (patch !== undefined) {
      const key = storedAppearanceKey(patch);
      let variants = overridesByBase.get(def);
      if (key !== undefined && variants?.has(key)) def = variants.get(key);
      else {
        const base = def;
        def = overrideDefinition(base, patch);
        if (key !== undefined) {
          if (!variants) overridesByBase.set(base, variants = new Map());
          variants.set(key, def);
        }
      }
    }
    check((def.kind === 'polygon' ? 'polygon' : def.kind === 'line') === line, 'INCOMPATIBLE_DEFINITION');
    register(def, undefined, path);
    return def;
  }
  function binding(entry, path, defaultReference) {
    const inline = Object.hasOwn(entry, 'elements');
    check(!Object.hasOwn(entry, 'definition') || id(entry.definition), 'INVALID_DEFINITION_REFERENCE');
    check(!inline || (!Object.hasOwn(entry, 'definition') && !Object.hasOwn(entry, 'overrides')), 'MIXED_INLINE_APPEARANCE');
    const reference = inline ? {elements: entry.elements} : entry.definition ?? defaultReference;
    const def = definition(reference, entry.overrides, false, path);
    checkViewFlags(entry);
    const style = {definition: byValue.get(def), visible: entry.visible ?? def.visible ?? true,
      interactive: entry.interactive ?? def.interactive ?? true};
    if (inline) requireAssets(style);
    return style;
  }
  function requireAssets(style) { check(!missingAssets.has(style.definition), 'IMAGE_ASSET_REQUIRED'); }
  function polygonBinding(entry, path, polyline) {
    const {ref, definition: name, overrides, visible, interactive, ...inline} = entry;
    checkViewFlags(entry);
    if (name !== undefined) check(id(name) && !Object.keys(inline).length, 'MIXED_INLINE_APPEARANCE');
    else check(!overrides && inline.kind === 'polygon', 'INVALID_POLYGON_BINDING');
    const paint = definition(name ?? inline, overrides, 'polygon', path);
    const flags = {visible: visible ?? paint.visible ?? true, interactive: interactive ?? paint.interactive ?? true};
    if (layoutIndex) {
      const {kind, visible: _, interactive: __, ...style} = paint;
      layoutIndex.set(ref, {kind, ...flags, style});
    }
    layoutScene?.push({kind: 'polyline', id: ref, points: polyline.points, rings: polyline.rings, ...flags,
      polygonBorder: Boolean(paint.border), polygonFill: paint.fill, alpha: paint.alpha,
      width: paint.border?.width ?? 0, color: paint.border?.color});
  }
  function lineBinding(entry, path) {
    const referenced = Object.hasOwn(entry, 'definition');
    check(!referenced || id(entry.definition), 'INVALID_DEFINITION_REFERENCE');
    check(!referenced || !lineFields.some(key => Object.hasOwn(entry, key)), 'MIXED_INLINE_APPEARANCE');
    check(referenced || !Object.hasOwn(entry, 'overrides'), 'OVERRIDES_REQUIRE_BASE');
    check(referenced ? entry.kind === undefined : entry.kind === 'line', 'INVALID_LINE_BINDING');
    const inline = {kind: 'line'};
    if (!referenced) for (const key of lineFields) if (Object.hasOwn(entry, key)) inline[key] = entry[key];
    return definition(referenced ? entry.definition : inline, entry.overrides, true, path);
  }
  const used = new Set();
  const lockedGrids = new Set();
  function reserve(key) {
    check(id(key) && !used.has(key), 'DUPLICATE_OR_INVALID_SCENE_ID');
    used.add(key);
  }
  function addObject(ref, style, groupVisible = true) {
    reserve(ref);
    // Unplaced objects still participate in structure queries and connections.
    const object = graph.objects.get(ref);
    const visible = groupVisible && style.visible;
    const interactive = !lockedGrids.has(object.group) && style.interactive;
    // Capture committed bindings before projection drops unplaced objects.
    // A hidden group masks its cells without deactivating them.
    if (layoutIndex) {
      const value = {kind: 'elements', visible, interactive, elements: registered[style.definition].elements};
      if (object.group !== undefined) value.active = style.visible;
      layoutIndex.set(ref, value);
    }
    if (object.placement !== null) {
      requireAssets(style);
      if (object.width === undefined || object.height === undefined)
        for (const element of registered[style.definition].elements) validateElementContext(element, object);
      layoutScene?.push({objectId: ref, ...style, visible, interactive,
        ...(object.group !== undefined && {active: style.visible}),
        ...(!groupVisible && {maskedByGrid: true}),
        ...(object.width === undefined || object.height === undefined ? {contentSized:true} : {})});
    }
  }
  const cellStyleFields = ['definition','elements','overrides','visible','interactive','box'];
  const gridAppearance = layoutScene ? new Map() : undefined;
  function gridNode(entry, grid, path) {
    reserve(entry.ref);
    const flags = {kind: 'grid', visible: entry.visible ?? true, interactive: entry.interactive ?? true};
    layoutIndex?.set(entry.ref, flags);
    gridAppearance?.set(entry.ref, flags);
    if (Object.hasOwn(entry, 'children')) {
      allowed(entry, ['ref','children','visible','interactive'], 'MIXED_GRID_APPEARANCE');
      checkViewFlags(entry);
      for (const child of array(entry.children, 'INVALID_GRID_CHILDREN')) {
        allowed(child, ['ref', ...cellStyleFields], 'INVALID_GRID_CHILD');
        check(graph.objects.get(child.ref)?.group === grid.id, 'GRID_MEMBERSHIP_MISMATCH');
        const style = binding(child, `${path}.children[${child.ref}]`);
        addObject(child.ref, style, entry.visible);
      }
      return;
    }
    allowed(entry, ['ref','cellOverrides',...cellStyleFields], 'INVALID_GRID_APPEARANCE');
    const common = binding(entry, path);
    if (entry.visible === false) common.visible = registered[common.definition].visible ?? true;
    const exceptions = new Map();
    for (const exception of array(entry.cellOverrides ?? [], 'INVALID_CELL_OVERRIDES')) {
      allowed(exception, ['cell',...cellStyleFields], 'INVALID_CELL_OVERRIDE');
      check(Array.isArray(exception.cell) && exception.cell.length === 2 &&
        exception.cell.every(i=>Number.isSafeInteger(i) && i >= 0), 'INVALID_CELL_COORDINATE');
      const [r,c] = exception.cell;
      const ref = grid.cells[r]?.[c];
      check(ref != null && !exceptions.has(ref), 'INVALID_CELL_OVERRIDE_TARGET');
      const style = binding(exception, `${path}.cellOverrides[${r},${c}]`, registered[common.definition]);
      if (exception.interactive === undefined && exception.overrides?.interactive === undefined &&
          exception.definition === undefined) style.interactive = common.interactive;
      const replacementVisibility = exception.definition === undefined ? undefined : registered[style.definition].visible;
      style.visible = exception.visible ?? exception.overrides?.visible ?? replacementVisibility ?? common.visible;
      exceptions.set(ref, style);
    }
    for (const ref of grid.members) addObject(ref, exceptions.get(ref) ?? common, entry.visible);
  }
  if (appearance.layoutView !== undefined) {
    allowed(appearance.layoutView, ['scene'], 'INVALID_LAYOUT_VIEW');
    const scene = array(appearance.layoutView.scene, 'INVALID_LAYOUT_SCENE');
    for (const entry of scene)
      if (entry?.interactive === false && graph.grids.has(entry.ref)) lockedGrids.add(entry.ref);
    for (const entry of scene) {
      check(record(entry), 'INVALID_SCENE_ENTRY');
      const {ref} = entry;
      check(id(ref), 'SCENE_OBJECT_REF_REQUIRED');
      const path = `appearance.layoutView.scene[${ref}]`;
      if (graph.grids.has(ref)) { gridNode(entry, graph.grids.get(ref), path); continue; }
      const polyline = graph.polylines.get(ref);
      if (polyline?.rings) {
        reserve(ref);
        polygonBinding(entry, path, polyline);
      } else if (polyline || graph.relations.has(ref)) {
        allowed(entry, ['ref','definition','overrides','kind','visible',...lineFields, ...(polyline ? ['interactive'] : [])], 'INVALID_SCENE_BINDING');
        reserve(ref);
        const line = lineBinding(entry, path);
        checkViewFlags(entry);
        if (layoutIndex) {
          const {kind, visible, ...style} = line;
          layoutIndex.set(ref, {kind: polyline ? 'polyline' : kind, visible: entry.visible ?? visible ?? true, style});
        }
        layoutScene?.push({...line, ...(polyline ? {kind:'polyline', id:ref, points:polyline.points,
          interactive:entry.interactive ?? true} : {relationId:ref}), visible:entry.visible ?? line.visible});
      } else {
        check(graph.objects.has(ref), 'UNKNOWN_SCENE_REF');
        allowed(entry, ['ref',...cellStyleFields], 'INVALID_SCENE_BINDING');
        addObject(ref, binding(entry, path));
      }
    }
  }

  return {gridAppearance, appearance, assets, colors, registered, missingAssets, binding, requireAssets, used, cellStyleFields};
}

export function readLayoutIndex(input, graph) {
  const index = new Map();
  const layoutView = input?.layoutView;
  if (layoutView !== undefined) {
    const {assets, definitions, palette} = input;
    resolveBindings({assets, definitions, palette, layoutView}, graph, undefined, index);
  }
  return index;
}

export {allowed, array, check, record};
