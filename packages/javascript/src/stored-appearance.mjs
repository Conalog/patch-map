import {projectTree, visitTreeRefs} from './tree-view.mjs';
import {isBuiltinImage} from './builtin-images.mjs';
import {expandInset, normalizeFrameInset} from './frame-inset.mjs';
import {isImageReference} from './image-source.mjs';
import {readColorPalette} from './color-palette.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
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
    const nested = key !== 'fill' && key !== 'color' && record(old) && record(value);
    Object.defineProperty(result, key, {value: nested ? mergeFields(old, value) : value,
      writable: true, configurable: true, enumerable: true});
  }
  return result;
}

// Admission-only cache keys preserve field presence and never normalize invalid
// JS values into a valid JSON patch. Unsupported values take the uncached path.
function overrideKey(value, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') return Number.isFinite(value) ? (Object.is(value, -0) ? '-0' : String(value)) : undefined;
  if (!record(value) && !Array.isArray(value)) return undefined;
  if (ancestors.has(value) || (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value)))) return undefined;
  ancestors.add(value);
  const keys = Array.isArray(value) ? Array.from({length:value.length}, (_, i) => String(i)) : Object.keys(value).toSorted();
  const parts = [];
  for (const key of keys) {
    const child = Object.hasOwn(value, key) ? overrideKey(value[key], ancestors) : undefined;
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

function overrideDefinition(base, patch) {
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

function validateLine(line) {
  check(line.kind === 'line' && (line.width === undefined || (Number.isFinite(line.width) && line.width >= 0)) &&
    (line.color === undefined || typeof line.color === 'string') &&
    (line.alpha === undefined || (Number.isFinite(line.alpha) && line.alpha >= 0 && line.alpha <= 1)) &&
    (line.cap === undefined || ['butt', 'round', 'square'].includes(line.cap)) &&
    (line.join === undefined || ['round', 'miter', 'bevel'].includes(line.join)), 'INVALID_LINE_DEFINITION');
}

function checkVisibility(style) {
  for (const key of ['visible','selectable']) {
    check(style[key] === undefined || typeof style[key] === 'boolean', 'INVALID_VIEW_VISIBILITY');
  }
}

export function compileStoredAppearance(input, graph, selectedView, paletteOverrides) {
  allowed(input, ['assets','palette','definitions','layoutView','treeView'], 'INVALID_APPEARANCE_FIELDS');
  check(['treeView','layoutView'].includes(selectedView) && record(input[selectedView]), 'UNKNOWN_VIEW');
  const appearance = structuredClone(input);
  const {assets = {}, definitions = {}} = appearance;
  const defaultColors = readColorPalette(appearance.palette, 'appearance.palette');
  const hostColors = readColorPalette(paletteOverrides, 'options.palette', defaultColors);
  function resolveColor(token, path) {
    check(Object.keys(token).length === 1 && Object.hasOwn(token, 'token') && id(token.token),
      `INVALID_COLOR_TOKEN:${path}`);
    check(defaultColors.has(token.token), `UNKNOWN_COLOR_TOKEN:${path}:${token.token}`);
    return hostColors.get(token.token) ?? defaultColors.get(token.token);
  }
  check(record(assets) && record(definitions), 'INVALID_APPEARANCE_DICTIONARY');
  for (const asset of Object.values(assets)) {
    check(record(asset) && id(asset.source) &&
      (!asset.source.startsWith('builtin:') || isBuiltinImage(asset.source)), 'INVALID_ASSET');
  }
  const registered = Object.create(null);
  const byValue = new Map();
  const missingAssets = new Set();
  const overridesByBase = new WeakMap();
  let generated = 0;
  function register(def, name, path) {
    check(record(def), 'INVALID_DEFINITION');
    checkVisibility(def);
    if (def.kind === 'line') {
      allowed(def, ['kind','color','width','cap','join','alpha','visible'], 'INVALID_LINE_DEFINITION');
      if (record(def.color)) def.color = resolveColor(def.color, `${path}.color`);
      validateLine(def);
      return;
    }
    allowed(def, ['elements','visible','selectable','kind'], 'INVALID_OBJECT_DEFINITION');
    check(def.kind === undefined || def.kind === 'object', 'INVALID_OBJECT_DEFINITION');
    check(Array.isArray(def.elements), 'INVALID_OBJECT_DEFINITION');
    if (byValue.has(def)) return byValue.get(def);
    if (name === undefined) {
      do { name = '@inline' + generated++; } while (Object.hasOwn(definitions, name));
    }
    for (const element of def.elements) {
      if (record(element?.fill) && (element.kind === 'rect' || element.kind === 'text'))
        element.fill = resolveColor(element.fill, `${path}.elements[${element.id}].fill`);
      if (element?.kind === 'rect' && record(element.border?.color))
        element.border = {...element.border,
          color:resolveColor(element.border.color, `${path}.elements[${element.id}].border.color`)};
      const frame = normalizeFrameInset(element?.frame);
      if (frame !== element?.frame) element.frame = frame;
      if (element?.kind !== 'image') continue;
      if (element.asset === undefined) missingAssets.add(name);
      else check(isImageReference(element.asset, assets), 'UNKNOWN_ASSET');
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
      const key = overrideKey(patch);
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
    check((def.kind === 'line') === line, 'INCOMPATIBLE_DEFINITION');
    register(def, undefined, path);
    return def;
  }
  function binding(entry, path, defaultReference) {
    const inline = Object.hasOwn(entry, 'elements');
    check(!Object.hasOwn(entry, 'definition') || id(entry.definition), 'INVALID_DEFINITION_REFERENCE');
    check(!inline || (!Object.hasOwn(entry, 'definition') && !Object.hasOwn(entry, 'overrides')), 'MIXED_INLINE_APPEARANCE');
    const reference = inline ? {elements: entry.elements} : entry.definition ?? defaultReference;
    const def = definition(reference, entry.overrides, false, path);
    checkVisibility(entry);
    const style = {definition: byValue.get(def), visible: entry.visible ?? def.visible ?? true,
      selectable: entry.selectable ?? def.selectable ?? true};
    if (inline) requireAssets(style);
    return style;
  }
  function requireAssets(style) { check(!missingAssets.has(style.definition), 'IMAGE_ASSET_REQUIRED'); }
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
  const exists = ref => graph.objects.has(ref) || graph.grids.has(ref) || graph.relations.has(ref);
  const structural = ref => exists(ref) || graph.polylines.has(ref) || graph.hierarchies.has(ref);
  let nextId = 0;
  const used = new Set();
  function allocateId() {
    let name;
    do { name = '@view/' + nextId++; } while (structural(name) || used.has(name));
    used.add(name);
    return name;
  }
  const layoutScene = [];
  function reserve(key) {
    check(id(key) && !used.has(key), 'DUPLICATE_OR_INVALID_SCENE_ID');
    used.add(key);
  }
  function addObject(ref, style) {
    reserve(ref);
    // Unplaced equipment still participates in structure queries and connections.
    const object = graph.objects.get(ref);
    if (object.placement !== null) {
      requireAssets(style);
      if (object.width === undefined || object.height === undefined)
        for (const element of registered[style.definition].elements) validateElementContext(element, object);
      layoutScene.push({objectId: ref, ...style,
        ...(object.width === undefined || object.height === undefined ? {contentSized:true} : {})});
    }
  }
  const cellStyleFields = ['definition','elements','overrides','visible','selectable'];
  function gridNode(entry, grid, path) {
    reserve(entry.ref);
    if (Object.hasOwn(entry, 'children')) {
      allowed(entry, ['ref','children','visible'], 'MIXED_GRID_APPEARANCE');
      checkVisibility(entry);
      for (const child of array(entry.children, 'INVALID_GRID_CHILDREN')) {
        allowed(child, ['ref', ...cellStyleFields], 'INVALID_GRID_CHILD');
        check(graph.objects.get(child.ref)?.group === grid.id, 'GRID_MEMBERSHIP_MISMATCH');
        const style = binding(child, `${path}.children[${child.ref}]`);
        if (entry.visible === false) style.visible = false;
        addObject(child.ref, style);
      }
      return;
    }
    allowed(entry, ['ref','cellOverrides',...cellStyleFields], 'INVALID_GRID_APPEARANCE');
    const common = binding(entry, path);
    const exceptions = new Map();
    for (const exception of array(entry.cellOverrides ?? [], 'INVALID_CELL_OVERRIDES')) {
      allowed(exception, ['cell',...cellStyleFields], 'INVALID_CELL_OVERRIDE');
      check(Array.isArray(exception.cell) && exception.cell.length === 2 &&
        exception.cell.every(i=>Number.isSafeInteger(i) && i >= 0), 'INVALID_CELL_COORDINATE');
      const [r,c] = exception.cell;
      const ref = grid.cells[r]?.[c];
      check(ref != null && !exceptions.has(ref), 'INVALID_CELL_OVERRIDE_TARGET');
      const style = binding(exception, `${path}.cellOverrides[${r},${c}]`, registered[common.definition]);
      if (exception.selectable === undefined && entry.selectable !== undefined) style.selectable = entry.selectable;
      const replacementVisibility = exception.definition === undefined ? undefined : registered[style.definition].visible;
      style.visible = entry.visible !== false &&
        (exception.visible ?? exception.overrides?.visible ?? replacementVisibility ?? common.visible);
      exceptions.set(ref, style);
    }
    for (const ref of grid.members) addObject(ref, exceptions.get(ref) ?? common);
  }
  if (appearance.layoutView !== undefined) {
    allowed(appearance.layoutView, ['scene'], 'INVALID_LAYOUT_VIEW');
    for (const entry of array(appearance.layoutView.scene,'INVALID_LAYOUT_SCENE')) {
      check(record(entry), 'INVALID_SCENE_ENTRY');
      const {ref} = entry;
      check(id(ref), 'SCENE_OBJECT_REF_REQUIRED');
      const path = `appearance.layoutView.scene[${ref}]`;
      if (graph.grids.has(ref)) { gridNode(entry, graph.grids.get(ref), path); continue; }
      const polyline = graph.polylines.get(ref);
      if (polyline || graph.relations.has(ref)) {
        allowed(entry, ['ref','definition','overrides','kind','visible',...lineFields], 'INVALID_SCENE_BINDING');
        reserve(ref);
        const line = lineBinding(entry, path);
        checkVisibility(entry);
        const geometry = polyline ? {kind:'polyline', id:ref, points:polyline.points} : {relationId:ref};
        layoutScene.push({...line, ...geometry, visible:entry.visible ?? line.visible});
      } else {
        check(graph.objects.has(ref), 'UNKNOWN_SCENE_REF');
        allowed(entry, ['ref',...cellStyleFields], 'INVALID_SCENE_BINDING');
        addObject(ref, binding(entry, path));
      }
    }
  }

  let projection;
  if (appearance.treeView !== undefined) {
    const tree = appearance.treeView;
    allowed(tree, ['direction','roots','nodes','defaultNode'], 'INVALID_TREE_VIEW');
    check(['left-to-right','top-to-bottom'].includes(tree.direction ?? 'left-to-right'), 'INVALID_TREE_DIRECTION');
    allowed(tree.defaultNode, ['definition','elements','size','overrides','selectable','visible'], 'INVALID_DEFAULT_NODE');
    function nodeSize(size) {
      check(record(size) && ['width','height'].every(k=>Number.isFinite(size[k]) && size[k]>0), 'INVALID_TREE_SIZE');
      return size;
    }
    const base = {binding:binding(tree.defaultNode, 'appearance.treeView.defaultNode'), size:nodeSize(tree.defaultNode.size)};
    const roots = new Set();
    for (const ref of array(tree.roots ?? [], 'INVALID_TREE_ROOTS')) {
      check(exists(ref) && !graph.parents.has(ref) && !roots.has(ref), 'INVALID_TREE_ROOT');
      roots.add(ref);
    }
    const styles = new Map();
    let incomplete = missingAssets.has(base.binding.definition);
    for (const node of array(tree.nodes ?? [], 'INVALID_TREE_NODES')) {
      allowed(node, ['ref','size',...cellStyleFields], 'INVALID_TREE_NODE');
      check(exists(node.ref) && !styles.has(node.ref), 'INVALID_TREE_NODE_REF');
      if (node.size !== undefined) allowed(node.size,['width','height'],'INVALID_TREE_SIZE');
      const style = binding(node, `appearance.treeView.nodes[${node.ref}]`, registered[base.binding.definition]);
      const def = registered[style.definition];
      for (const key of ['visible','selectable']) {
        const specific = node.overrides?.[key] ?? (node.definition !== undefined ? def[key] : undefined);
        style[key] = node[key] ?? specific ?? base.binding[key];
      }
      styles.set(node.ref,{binding:style,size:nodeSize({...base.size,...node.size})});
      incomplete ||= missingAssets.has(style.definition);
    }
    const nodeStyle = ref => {
      const style = styles.get(ref) ?? base;
      requireAssets(style.binding);
      return style;
    };
    if (selectedView === 'treeView') projection = projectTree(graph, tree, nodeStyle, allocateId);
    else if (incomplete) visitTreeRefs(graph, tree, nodeStyle);
  }
  if (!projection) {
    projection = {objects:graph.objects, scene:layoutScene};
  }
  return {...projection, appearance:{assets,definitions:registered,scene:projection.scene}};
}
