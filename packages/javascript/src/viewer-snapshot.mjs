import {resolveColorToken} from './color-palette.mjs';
import {sameElement} from './element-patch.mjs';
import {normalizeStoredElement, overrideDefinition} from './stored-appearance.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function keepAuthoredFields(authored, normalized, current) {
  if (sameElement(current, normalized)) return authored;
  if (!record(authored) || !record(normalized) || !record(current)) return current;
  return Object.fromEntries(Object.entries(current).map(([key, value]) => [
    key,
    Object.hasOwn(authored, key) ? keepAuthoredFields(authored[key], normalized[key], value) : value,
  ]));
}

function writeStructure(row, objects) {
  if (row.kind !== 'object' || row.placement === null) return row;
  const {x, y, angle, bounds} = objects.get(row.id);
  const placementChanged = row.placement.x !== x || row.placement.y !== y || (row.placement.angle ?? 0) !== angle;
  if (!placementChanged && sameElement(row.bounds, bounds)) return row;
  const placement = placementChanged ? {
    ...row.placement, x, y, ...(angle !== (row.placement.angle ?? 0) ? {angle} : {}),
  } : row.placement;
  return {...row, placement, ...(bounds === undefined ? {} : {bounds})};
}

function readPresentation(row, definitions, inherited) {
  const base = row.elements ? {elements: row.elements} :
    row.definition === undefined ? inherited : definitions[row.definition];
  return {
    base,
    effective: row.overrides ? overrideDefinition(base, row.overrides) : base,
  };
}

function elementOverrides(base, elements) {
  if (base.elements.length !== elements.length) return;
  const patches = [];
  for (const [index, element] of elements.entries()) {
    const original = base.elements[index];
    if (original.id !== element.id || original.kind !== element.kind) return;
    const changes = Object.entries(element).filter(([key, value]) => !sameElement(original[key], value));
    if (changes.length) patches.push({id: element.id, ...Object.fromEntries(changes)});
  }
  // Overrides merge nested fields. If an edit removed an inherited field,
  // use an inline array so that applying the stored document cannot restore it.
  if (!overrideDefinition(base, {elements: patches}).elements.every((element, index) => sameElement(element, elements[index]))) return;
  return patches;
}

export function writeViewerSnapshot(source, view, graph, bindings, lines, visibility, colors, aliases) {
  const appearance = source.appearance;
  const definitions = appearance.definitions ?? {};
  function writeObject(row, id, inherited, forceInline = false) {
    const binding = bindings.get(id);
    if (!binding) return row;
    const visible = visibility.get(id);
    const flags = visible === undefined ? {} : {visible};
    if (!forceInline && !binding.snapshotMembershipChanged && binding.elements === binding.authored) {
      return visible === undefined ? row : {...row, ...flags};
    }
    const {base, effective} = readPresentation(row, definitions, inherited);
    const originals = new Map(effective.elements.map(element => [element.id, element]));
    let changed = binding.elements.length !== effective.elements.length;
    const elements = binding.elements.map((element, index) => {
      const original = originals.get(element.id);
      if (!original || original.kind !== element.kind) {
        changed = true;
        return element;
      }
      const normalized = normalizeStoredElement({...original}, colors, 'snapshot');
      const authored = keepAuthoredFields(original, normalized, element);
      changed ||= authored !== effective.elements[index];
      return authored;
    });
    if (!changed && !forceInline) return visible === undefined ? row : {...row, ...flags};
    if (!forceInline && !row.elements) {
      const patches = elementOverrides(base, elements);
      if (patches) {
        const {elements: previous, ...overrides} = row.overrides ?? {};
        if (patches.length) overrides.elements = patches;
        const result = {...row, ...flags};
        if (Object.keys(overrides).length) result.overrides = overrides;
        else delete result.overrides;
        return result;
      }
    }
    const {definition, overrides, ...inline} = row;
    const effectiveVisible = visible ?? binding.visible;
    return {...inline, elements, ...flags,
      ...(forceInline || (visible === undefined && !effectiveVisible) ? {visible: effectiveVisible} : {}),
      ...(inline.interactive === undefined && !binding.interactive ? {interactive: false} : {})};
  }

  function writeGrid(row, grid) {
    const ids = row.children ? row.children.map(child => child.ref) : grid.members;
    const reveal = row.visible === false && ids.some(id => visibility.get(id) === true);
    if (row.children) {
      const children = row.children.map(child => writeObject(child, child.ref, undefined, reveal));
      return reveal ? {ref: row.ref, children} : {...row, children};
    }
    const {effective} = readPresentation(row, definitions);
    const overrides = new Map((row.cellOverrides ?? []).map(entry => [grid.cells[entry.cell[0]][entry.cell[1]], entry]));
    if (reveal) {
      return {ref: row.ref, children: ids.map(id => {
        const {cell, ...entry} = overrides.get(id) ?? {};
        return writeObject({...entry, ref: id}, id, effective, true);
      })};
    }
    for (const id of ids) {
      const {row: r, column} = graph.objects.get(id);
      const prior = overrides.get(id);
      const entry = prior ?? {cell: [r, column]};
      const next = writeObject(entry, id, effective);
      if (next !== entry) overrides.set(id, next);
    }
    return overrides.size ? {...row, cellOverrides: [...overrides.values()]} : row;
  }

  function writeLayout(row) {
    const grid = graph.grids.get(row.ref);
    if (grid) return writeGrid(row, grid);
    const line = lines.get(row.ref);
    if (!line) return writeObject(row, row.ref);
    if (line.style.color === line.authoredColor) return row;
    return row.definition === undefined ? {...row, color: line.style.color} :
      {...row, overrides: {...row.overrides, color: line.style.color}};
  }

  const structure = source.structure.map(row => writeStructure(row, graph.objects));
  if (view === 'layoutView') {
    const scene = appearance.layoutView.scene.map(writeLayout);
    return {...source, structure, appearance: {...appearance, layoutView: {...appearance.layoutView, scene}}};
  }

  const tree = appearance.treeView;
  const {effective} = readPresentation(tree.defaultNode, definitions);
  const nodes = new Map((tree.nodes ?? []).map(node => [node.ref, node]));
  for (const id of bindings.keys()) {
    if (aliases?.has(id)) continue;
    const entry = nodes.get(id) ?? {ref: id};
    const next = writeObject(entry, id, effective);
    if (next !== entry) nodes.set(id, next);
  }
  const treeView = nodes.size ? {...tree, nodes: [...nodes.values()]} : tree;
  return {...source, structure, appearance: {...appearance, treeView}};
}
