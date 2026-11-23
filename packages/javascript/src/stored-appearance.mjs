import {projectTree} from './tree-view.mjs';
import {isBuiltinImage} from './builtin-images.mjs';
import {bindingFallback} from './element-geometry.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function check(condition, message) { if (!condition) throw new Error(message); }
function array(value, message) { check(Array.isArray(value), message); return value; }
function id(value) { return typeof value === 'string' && value.length > 0; }

function allowed(value, fields, error) {
  check(record(value) && Object.keys(value).every(key => fields.includes(key)), error);
}

function mergeFields(base, patch) {
  const result = {...base};
  for (const [key, value] of Object.entries(patch)) {
    let old = Object.hasOwn(base, key) ? base[key] : undefined;
    if (key === 'inset' && Number.isFinite(old) && record(value)) {
      old = {top: old, right: old, bottom: old, left: old};
    }
    // An input binding is a leaf, like the scalar it can replace.
    const nested = record(old) && record(value) && !Object.hasOwn(old, 'input') && !Object.hasOwn(value, 'input');
    Object.defineProperty(result, key, {value: nested ? mergeFields(old, value) : value,
      writable: true, configurable: true, enumerable: true});
  }
  return result;
}

function overrideDefinition(base, patch) {
  check(record(patch), 'INVALID_OVERRIDES');
  const {elements, ...fields} = patch;
  check(!Object.hasOwn(fields, 'kind') || fields.kind === base.kind, 'OVERRIDE_KIND_CHANGE');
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
    check(!Object.hasOwn(change, 'kind') || change.kind === element.kind, 'OVERRIDE_KIND_CHANGE');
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

export function compileStoredAppearance(input, graph, selectedView) {
  allowed(input, ['assets','definitions','layoutView','treeView'], 'INVALID_APPEARANCE_FIELDS');
  check(['treeView','layoutView'].includes(selectedView) && record(input[selectedView]), 'UNKNOWN_VIEW');
  const appearance = structuredClone(input);
  const {assets = {}, definitions = {}} = appearance;
  check(record(assets) && record(definitions), 'INVALID_APPEARANCE_DICTIONARY');
  for (const asset of Object.values(assets)) {
    check(record(asset) && id(asset.source) &&
      (!asset.source.startsWith('builtin:') || isBuiltinImage(asset.source)), 'INVALID_ASSET');
  }
  const palette = Object.create(null);
  const byValue = new Map();
  let generated = 0;
  function register(def, name) {
    check(record(def), 'INVALID_DEFINITION');
    checkVisibility(def);
    if (def.kind === 'line') {
      allowed(def, ['kind','color','width','cap','join','alpha','visible'], 'INVALID_LINE_DEFINITION');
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
    palette[name] = def;
    byValue.set(def, name);
    return name;
  }
  for (const [name, def] of Object.entries(definitions)) {
    check(id(name), 'INVALID_DEFINITION_NAME');
    register(def, name);
  }
  function definition(reference, patch, line) {
    let def = typeof reference === 'string' ? (Object.hasOwn(definitions, reference) && definitions[reference]) : reference;
    check(record(def), 'UNKNOWN_DEFINITION');
    if (patch !== undefined) def = overrideDefinition(def, patch);
    check((def.kind === 'line') === line, 'INCOMPATIBLE_DEFINITION');
    register(def);
    return def;
  }
  function binding(entry, defaultReference) {
    const def = definition(entry.definition ?? defaultReference, entry.overrides, false);
    checkVisibility(entry);
    return {definition: byValue.get(def), visible: entry.visible ?? def.visible ?? true,
      selectable: entry.selectable ?? def.selectable ?? true};
  }
  const exists = ref => graph.objects.has(ref) || graph.grids.has(ref) || graph.relations.has(ref);
  const structural = ref => exists(ref) || graph.hierarchies.has(ref);
  let nextId = 0;
  const used = new Set();
  function allocateId() {
    let name;
    do { name = '@view/' + nextId++; } while (structural(name) || used.has(name));
    used.add(name);
    return name;
  }
  const decorations = new Map();
  const layoutScene = [];
  function reserve(key) {
    check(id(key) && !used.has(key), 'DUPLICATE_OR_INVALID_SCENE_ID');
    used.add(key);
  }
  function addObject(ref, style) {
    reserve(ref);
    // Unplaced equipment still participates in structure queries and connections.
    if (graph.objects.get(ref).placement !== null) layoutScene.push({objectId: ref, ...style});
  }
  const cellStyleFields = ['definition','overrides','visible','selectable'];
  function gridNode(entry, grid) {
    reserve(entry.ref);
    if (Object.hasOwn(entry, 'children')) {
      allowed(entry, ['ref','children','visible'], 'MIXED_GRID_APPEARANCE');
      checkVisibility(entry);
      for (const child of array(entry.children, 'INVALID_GRID_CHILDREN')) {
        allowed(child, ['ref', ...cellStyleFields], 'INVALID_GRID_CHILD');
        check(graph.objects.get(child.ref)?.group === grid.id, 'GRID_MEMBERSHIP_MISMATCH');
        const style = binding(child);
        if (entry.visible === false) style.visible = false;
        addObject(child.ref, style);
      }
      return;
    }
    allowed(entry, ['ref','cellOverrides',...cellStyleFields], 'INVALID_GRID_APPEARANCE');
    const common = binding(entry);
    const exceptions = new Map();
    for (const exception of array(entry.cellOverrides ?? [], 'INVALID_CELL_OVERRIDES')) {
      allowed(exception, ['cell',...cellStyleFields], 'INVALID_CELL_OVERRIDE');
      check(Array.isArray(exception.cell) && exception.cell.length === 2 &&
        exception.cell.every(i=>Number.isSafeInteger(i) && i >= 0), 'INVALID_CELL_COORDINATE');
      const [r,c] = exception.cell;
      const ref = grid.cells[r]?.[c];
      check(ref != null && !exceptions.has(ref), 'INVALID_CELL_OVERRIDE_TARGET');
      const style = binding(exception, palette[common.definition]);
      if (exception.selectable === undefined && entry.selectable !== undefined) style.selectable = entry.selectable;
      if (entry.visible === false) style.visible = false;
      exceptions.set(ref, style);
    }
    for (const ref of grid.members) addObject(ref, exceptions.get(ref) ?? common);
  }
  function decoration(entry) {
    check(id(entry.id) && !structural(entry.id), 'DECORATION_ID_CONFLICT');
    reserve(entry.id);
    if (entry.kind === 'polyline') {
      allowed(entry, ['id','kind','points','definition','overrides','width','color','cap','join','alpha','visible'], 'INVALID_POLYLINE');
      check(array(entry.points, 'INVALID_POLYLINE').every(p=>Array.isArray(p) && p.length===2 && p.every(Number.isFinite)), 'INVALID_POLYLINE');
      const line = {...definition(entry.definition ?? {kind:'line'}, entry.overrides, true)};
      for (const key of ['width','color','cap','join','alpha']) if (Object.hasOwn(entry,key)) line[key]=entry[key];
      validateLine(line);
      checkVisibility(entry);
      layoutScene.push({...line,id:entry.id,points:entry.points,visible:entry.visible ?? line.visible,kind:'polyline'});
      return;
    }
    const {placement, bounds, id: name, visible, ...element} = entry;
    allowed(placement, ['x','y','angle'], 'INVALID_DECORATION_GEOMETRY');
    check(Number.isFinite(placement.x) && Number.isFinite(placement.y) &&
      Number.isFinite(placement.angle ?? 0) && (bounds === undefined || record(bounds)), 'INVALID_DECORATION_GEOMETRY');
    let style;
    if (Object.hasOwn(entry, 'definition')) {
      allowed(entry, ['id','placement','bounds','definition','overrides','visible'], 'INVALID_DECORATION_FIELDS');
      style = binding(entry);
    } else {
      check(['rect','text','image'].includes(element.kind), 'INVALID_DECORATION_KIND');
      style = binding({definition:{elements:[{...element,id:'content'}]},visible});
    }
    const {elements} = palette[style.definition];
    for (const axis of ['width', 'height']) {
      const size = bounds?.[axis];
      if (size !== undefined) {
        check(Number.isFinite(size) && size > 0, 'INVALID_DECORATION_GEOMETRY');
        continue;
      }
      check(elements.length > 0 && elements.every(element => element?.kind === 'text'), 'INVALID_DECORATION_GEOMETRY');
      for (const element of elements) {
        const dimension = element.frame?.[axis];
        check(typeof dimension !== 'string' || !dimension.endsWith('%'), 'FRAME_PERCENT_REQUIRES_BOUNDS');
        if (dimension === undefined) {
          const size = bindingFallback(element.font?.size);
          check(size === undefined || typeof size === 'number', 'TEXT_FONT_FIT_REQUIRES_FRAME_SIZE');
        }
      }
    }
    decorations.set(name, {id:name, ...placement, angle:placement.angle ?? 0, ...bounds,
      width:bounds?.width, height:bounds?.height});
    layoutScene.push({objectId:name,...style,selectable:false,decoration:true});
  }
  if (appearance.layoutView !== undefined) {
    allowed(appearance.layoutView, ['scene'], 'INVALID_LAYOUT_VIEW');
    for (const entry of array(appearance.layoutView.scene,'INVALID_LAYOUT_SCENE')) {
      check(record(entry), 'INVALID_SCENE_ENTRY');
      if (!Object.hasOwn(entry, 'ref')) { decoration(entry); continue; }
      check(exists(entry.ref), 'UNKNOWN_SCENE_REF');
      if (graph.grids.has(entry.ref)) { gridNode(entry, graph.grids.get(entry.ref)); continue; }
      allowed(entry, ['ref',...cellStyleFields], 'INVALID_SCENE_BINDING');
      if (graph.relations.has(entry.ref)) {
        reserve(entry.ref);
        const line = definition(entry.definition, entry.overrides, true);
        checkVisibility(entry);
        layoutScene.push({...line, relationId:entry.ref, visible:entry.visible ?? line.visible});
      } else addObject(entry.ref, binding(entry));
    }
  }

  let projection;
  if (appearance.treeView !== undefined) {
    const tree = appearance.treeView;
    allowed(tree, ['direction','roots','nodes','defaultNode'], 'INVALID_TREE_VIEW');
    check(['left-to-right','top-to-bottom'].includes(tree.direction ?? 'left-to-right'), 'INVALID_TREE_DIRECTION');
    allowed(tree.defaultNode, ['definition','size','overrides','selectable','visible'], 'INVALID_DEFAULT_NODE');
    function nodeSize(size) {
      check(record(size) && ['width','height'].every(k=>Number.isFinite(size[k]) && size[k]>0), 'INVALID_TREE_SIZE');
      return size;
    }
    const base = {binding:binding(tree.defaultNode), size:nodeSize(tree.defaultNode.size)};
    const roots = new Set();
    for (const ref of array(tree.roots ?? [], 'INVALID_TREE_ROOTS')) {
      check(exists(ref) && !graph.parents.has(ref) && !roots.has(ref), 'INVALID_TREE_ROOT');
      roots.add(ref);
    }
    const styles = new Map();
    for (const node of array(tree.nodes ?? [], 'INVALID_TREE_NODES')) {
      allowed(node, ['ref','size',...cellStyleFields], 'INVALID_TREE_NODE');
      check(exists(node.ref) && !styles.has(node.ref), 'INVALID_TREE_NODE_REF');
      if (node.size !== undefined) allowed(node.size,['width','height'],'INVALID_TREE_SIZE');
      const style = binding(node, palette[base.binding.definition]);
      const def = palette[style.definition];
      for (const key of ['visible','selectable']) {
        const specific = node.overrides?.[key] ?? (node.definition !== undefined ? def[key] : undefined);
        style[key] = node[key] ?? specific ?? base.binding[key];
      }
      styles.set(node.ref,{binding:style,size:nodeSize({...base.size,...node.size})});
    }
    if (selectedView === 'treeView') projection = projectTree(graph, tree, ref=>styles.get(ref) ?? base, allocateId);
  }
  if (!projection) {
    const objects = decorations.size ? new Map([...graph.objects, ...decorations]) : graph.objects;
    projection = {objects, scene:layoutScene};
  }
  return {...projection, appearance:{assets,definitions:palette,scene:projection.scene}};
}
