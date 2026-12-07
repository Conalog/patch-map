import {colorFields, sameElement} from './element-patch.mjs';
import {createDefinitionOverride, normalizeStoredElement} from './stored-appearance.mjs';
import {readPresentation} from './snapshot-overrides.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const encoder = new TextEncoder();
const jsonBytes = value => encoder.encode(JSON.stringify(value)).length;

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

export function writeViewerSnapshot(source, view, graph, bindings, lines, visibility, colors, aliases, compactAppearance) {
  const appearance = source.appearance;
  let definitions = appearance.definitions ?? {};
  function writeObject(row, id, inherited, visible = visibility.get(id)) {
    const binding = bindings.get(id);
    const flags = visible === undefined ? {} : {visible};
    if (!binding || (!binding.snapshotAuthored && !binding.snapshotColors?.size && binding.elements === binding.authored)) {
      return visible === undefined ? row : {...row, ...flags};
    }
    const {base, effective} = readPresentation(row, definitions, inherited);
    const originals = new Map(effective.elements.map(element => [element.id, element]));
    let changed = binding.elements.length !== effective.elements.length;
    const elements = binding.elements.map((element, index) => {
      const baseline = binding.authored[index];
      const replaced = binding.snapshotAuthored && !binding.snapshotAuthored.has(baseline);
      const original = originals.get(element.id);
      let authored = element;
      if (!replaced && original) {
        const normalized = normalizeStoredElement({...original}, colors, 'snapshot');
        authored = keepAuthoredFields(original, normalized, element);
        const explicit = binding.snapshotColors?.get(baseline) ?? 0;
        if ((explicit & colorFields.fill) && authored.fill !== element.fill) authored = {...authored, fill: element.fill};
        if ((explicit & colorFields.tint) && authored.tint !== element.tint) authored = {...authored, tint: element.tint};
        if ((explicit & colorFields.border) && authored.border?.color !== element.border.color) {
          authored = {...authored, border: {...authored.border, color: element.border.color}};
        }
      }
      changed ||= authored !== effective.elements[index];
      return authored;
    });
    if (!changed) return visible === undefined ? row : {...row, ...flags};
    if (!row.elements) {
      const patch = createDefinitionOverride(base, {...base, elements});
      if (patch) {
        const {elements: previous, ...overrides} = row.overrides ?? {};
        if (patch.elements?.length) overrides.elements = patch.elements;
        const result = {...row, ...flags};
        if (Object.keys(overrides).length) result.overrides = overrides;
        else delete result.overrides;
        return result;
      }
    }
    const {definition, overrides, ...inline} = row;
    const effectiveVisible = visible ?? binding.visible;
    return {...inline, elements, ...flags,
      ...(inherited || (visible === undefined && !effectiveVisible) ? {visible: effectiveVisible} : {}),
      ...(inherited || (inline.interactive === undefined && !binding.interactive) ? {interactive: binding.interactive} : {})};
  }

  function writeGridCells(common, cells, grid, effective, reveal, keepInline) {
    const overrides = new Map(cells.map(entry => [grid.cells[entry.cell[0]][entry.cell[1]], entry]));
    for (const id of grid.members) {
      const {row: r, column} = graph.objects.get(id);
      const prior = overrides.get(id);
      const entry = prior ?? {cell: [r, column]};
      const visible = visibility.get(id);
      // Once the grid-wide gate is removed, an existing exception can supply
      // its own visibility. Preserve the previous hidden value explicitly.
      const next = writeObject(entry, id, effective, reveal && (keepInline || prior) ? visible ?? false : visible);
      if (keepInline && visible === true) {
        // The inline grid is visible by default. A cell with a hidden
        // replacement definition or override still needs its own true flag.
        const fallback = next.overrides?.visible ??
          (next.definition === undefined ? undefined : definitions[next.definition].visible);
        if (fallback !== false) {
          const {visible, ...cell} = next;
          if (Object.keys(cell).length === 1) overrides.delete(id);
          else overrides.set(id, cell);
          continue;
        }
      }
      if (next !== entry) overrides.set(id, next);
    }
    return overrides.size ? {...common, cellOverrides: [...overrides.values()]} : common;
  }

  function writeGrid(row, grid) {
    const ids = row.children ? row.children.map(child => child.ref) : grid.members;
    const reveal = row.visible === false && ids.some(id => visibility.get(id) === true);
    if (row.children) {
      const children = row.children.map(child => writeObject(child, child.ref, undefined,
        reveal ? visibility.get(child.ref) ?? false : undefined));
      return reveal ? {ref: row.ref, children} : {...row, children};
    }
    const {effective} = readPresentation(row, definitions);
    if (!reveal) return writeGridCells(row, row.cellOverrides ?? [], grid, effective, false, false);
    const {cellOverrides = [], ...common} = row;
    const {visible, elements, ...hidden} = common;
    if (elements === undefined) {
      return writeGridCells({...hidden, overrides: {...row.overrides, visible: false}}, cellOverrides, grid, effective, true, false);
    }
    const inline = writeGridCells({...hidden, elements}, cellOverrides, grid, effective, true, true);
    if (!compactAppearance) return inline;

    let name = 'grid';
    let suffix = 2;
    while (Object.hasOwn(definitions, name)) name = 'grid' + suffix++;
    const definition = {elements, visible: false};
    const reference = writeGridCells({...hidden, definition: name}, cellOverrides, grid, effective, true, false);
    const entryBytes = jsonBytes({[name]: definition}) - 2;
    const definitionBytes = Object.keys(definitions).length > 0 ? entryBytes + 1 :
      appearance.definitions ? entryBytes : jsonBytes({definitions: {[name]: definition}}) - 1;
    if (jsonBytes(reference) + definitionBytes >= jsonBytes(inline)) return inline;

    if (definitions === appearance.definitions) definitions = {...definitions};
    definitions[name] = definition;
    return reference;
  }

  function writeLayout(row) {
    const grid = graph.grids.get(row.ref);
    if (grid) return writeGrid(row, grid);
    const line = lines.get(row.ref);
    if (!line) return writeObject(row, row.ref);
    if (!line.snapshotColorExplicit) return row;
    if (line.style.color === line.authoredColor) {
      const stored = row.definition === undefined ? row.color : row.overrides?.color ?? definitions[row.definition].color;
      if (!record(stored)) return row;
    }
    return row.definition === undefined ? {...row, color: line.style.color} :
      {...row, overrides: {...row.overrides, color: line.style.color}};
  }

  const structure = source.structure.map(row => writeStructure(row, graph.objects));
  if (view === 'layoutView') {
    const scene = appearance.layoutView.scene.map(writeLayout);
    return {...source, structure, appearance: {...appearance,
      ...(definitions === appearance.definitions || !Object.keys(definitions).length ? {} : {definitions}),
      layoutView: {...appearance.layoutView, scene}}};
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
