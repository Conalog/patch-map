import {createDefinitionOverride, overrideDefinition, requiresImageAsset, sameStoredAppearance} from './stored-appearance.mjs';

const encoder = new TextEncoder();
const byteBuffer = new Uint8Array(4096);
function stringSize(value) {
  const json = JSON.stringify(value);
  return json.length * 3 <= byteBuffer.length ? encoder.encodeInto(json, byteBuffer).written : encoder.encode(json).length;
}

function createValueCache() {
  const stringBytes = new Map();
  const objectBytes = new WeakMap();
  const scalarKeys = new Map();
  const objectKeys = new WeakMap();
  const shapes = new Map();
  const negativeZero = Symbol();
  let nextKey = 0;

  function size(value) {
    if (typeof value === 'string') {
      let bytes = stringBytes.get(value);
      if (bytes === undefined) stringBytes.set(value, bytes = stringSize(value));
      return bytes;
    }
    if (value === null) return 4;
    if (typeof value === 'boolean') return value ? 4 : 5;
    if (typeof value === 'number') return String(value).length;
    let bytes = objectBytes.get(value);
    if (bytes !== undefined) return bytes;
    if (Array.isArray(value)) {
      bytes = 2 + Math.max(0, value.length - 1);
      for (const child of value) bytes += size(child);
    } else {
      const keys = Object.keys(value);
      bytes = 2 + Math.max(0, keys.length - 1);
      for (const key of keys) bytes += size(value[key]) + size(key) + 1;
    }
    objectBytes.set(value, bytes);
    return bytes;
  }

  function key(value) {
    if (value === undefined) return;
    if (value === null || typeof value !== 'object') {
      const scalar = Object.is(value, -0) ? negativeZero : value;
      if (!scalarKeys.has(scalar)) scalarKeys.set(scalar, ++nextKey);
      return scalarKeys.get(scalar);
    }
    let id = objectKeys.get(value);
    if (id !== undefined) return id;
    // The input is normalized JSON. Intern child identities rather than their
    // serialized payloads, keeping signatures exact and independent of key order.
    const array = Array.isArray(value);
    const keys = Object.keys(value);
    if (!array) keys.sort();
    const shape = (array ? 'a:' : 'o:') + keys.map(field =>
      (array ? '' : key(field) + ':') + key(value[field])).join(',');
    id = shapes.get(shape);
    if (id === undefined) shapes.set(shape, id = ++nextKey);
    objectKeys.set(value, id);
    return id;
  }
  return {size, key};
}

function* authoredBindings({layoutView, treeView}) {
  for (const row of layoutView?.scene ?? []) {
    if (!row.children) yield row;
    yield* row.children ?? [];
    yield* row.cellOverrides ?? [];
  }
  if (treeView) {
    yield treeView.defaultNode;
    yield* treeView.nodes ?? [];
  }
}

function readBinding(row, definitions) {
  const {definition, overrides, elements, ...fields} = row;
  // Keep box inheritance and polygon paint attached to their original definitions.
  if (row.box || overrides?.box || definitions[definition]?.box) return;
  if (row.kind === 'polygon' || (definition !== undefined && definitions[definition]?.kind === 'polygon')) return;
  if (definition === undefined && elements === undefined && row.kind !== 'line') return;
  if (row.kind === 'line' || (definition !== undefined && definitions[definition].kind === 'line')) {
    const {ref, visible, interactive, ...inline} = fields;
    const binding = visible === undefined ? {ref} : {ref, visible};
    if (interactive !== undefined) binding.interactive = interactive;
    const base = definition === undefined ? inline : definitions[definition];
    return {binding, base};
  }
  const base = definition === undefined ? {elements} : definitions[definition];
  return {binding: fields, base};
}

function collectGroups(appearance, definitions, values) {
  const groups = new Map();
  const signatures = new WeakMap();
  const variants = new WeakMap();
  const used = new Set();
  let index = 0;
  for (const row of authoredBindings(appearance)) {
    index++;
    const {definition, overrides} = row;
    if (definition !== undefined) used.add(definition);
    const presentation = readBinding(row, definitions);
    if (!presentation) continue;
    let value = presentation.base;
    if (overrides) {
      // Repeated exceptions can share their expanded signature.
      const base = presentation.base;
      let byOverride = variants.get(base);
      if (!byOverride) variants.set(base, byOverride = new Map());
      const key = values.key(overrides);
      value = byOverride.get(key);
      if (!value) byOverride.set(key, value = overrideDefinition(base, overrides));
    }
    let signature = signatures.get(value);
    if (!signature) {
      // Kind and ordered element identities are the parts stored overrides cannot change.
      signature = {bytes: values.size(value), composition: values.key([value.kind ?? null,
        value.elements?.map(({id, kind}) => [id, kind]) ?? null]), exact: values.key(value)};
      signatures.set(value, signature);
    }
    if (!groups.has(signature.composition)) groups.set(signature.composition, []);
    groups.get(signature.composition).push({
      index, row, binding: presentation.binding, value, valueBytes: signature.bytes, exact: signature.exact,
    });
  }
  return {groups, used};
}

function inlineRow({binding, value}) {
  if (value.kind === 'line') return {...value, ...binding};
  // Object inline bindings carry only elements; moving definition flags into the
  // binding can change the precedence of tree and grid inheritance.
  if (Object.keys(value).length !== 1 || value.elements.some(requiresImageAsset)) return;
  return {...binding, elements: value.elements};
}

function referenceRow({binding}, name, override) {
  return {...binding, definition: name, ...(Object.keys(override).length ? {overrides: override} : {})};
}

function representationCost(rows, definitions, inlineCosts, values) {
  let cost = rows.reduce((total, row) => total + (inlineCosts.get(row) ?? values.size(row)), 0);
  for (const [name, definition] of definitions) {
    cost += values.size(name) + values.size(definition) + 2;
  }
  return cost;
}

function resolveName(item, names, definitions, values) {
  for (const name of names) {
    if (values.key(definitions[name]) === item.exact) return name;
  }
  if (names.length) return names[0];
  const base = 'd' + item.index;
  let name = base;
  let suffix = 2;
  while (Object.hasOwn(definitions, name)) name = base + '_' + suffix++;
  return name;
}

function commonFields(left, right) {
  return Object.fromEntries(Object.entries(left).filter(([key, value]) =>
    Object.hasOwn(right, key) && sameStoredAppearance(right[key], value)));
}

function sharedFields(left, right) {
  const {elements, ...fields} = left;
  const result = commonFields(fields, right);
  // Keep compound fields intact. A partially intersected field may violate
  // the same schema that admits its two original values.
  if (elements) result.elements = elements.map((element, index) => commonFields(element, right.elements[index]));
  return result;
}

function repeatedVariation(partitions, items, common, values) {
  const fields = new Map();
  for (const partition of partitions.values()) {
    const {elements, ...fieldsAtDefinition} = partition[0].value;
    for (const [index, fieldsAtSlot] of [fieldsAtDefinition, ...(elements ?? [])].entries()) {
      const commonSlot = index === 0 ? common : common.elements[index - 1];
      for (const [key, value] of Object.entries(fieldsAtSlot)) {
        if (Object.hasOwn(commonSlot, key)) continue;
        const path = index + ':' + key;
        let counts = fields.get(path);
        if (!counts) fields.set(path, counts = new Map());
        const signature = values.key(value);
        counts.set(signature, (counts.get(signature) ?? 0) + partition.length);
      }
    }
  }
  let bestPath, bestScore = 0;
  for (const [path, counts] of fields) {
    const present = [...counts.values()].reduce((sum, count) => sum + count, 0);
    const absent = items.length - present;
    const repeated = [...counts.values(), absent].filter(count => count > 1);
    if (repeated.length < 2) continue;
    // Prefer a small number of recurring alternatives over IDs and other
    // nearly unique values, without choosing fields by name or element kind.
    const score = repeated.reduce((sum, count) => sum + count, 0) / (counts.size + Number(absent > 0));
    if (score <= bestScore) continue;
    bestScore = score;
    bestPath = path;
  }
  if (!bestPath) return;
  const separator = bestPath.indexOf(':');
  const index = Number(bestPath.slice(0, separator));
  const key = bestPath.slice(separator + 1);
  const subgroups = new Map();
  for (const item of items) {
    const slot = index === 0 ? item.value : item.value.elements[index - 1];
    const signature = values.key(slot[key]);
    if (!subgroups.has(signature)) subgroups.set(signature, []);
    subgroups.get(signature).push(item);
  }
  return subgroups;
}

function sharedRows(items, name, base, cache, values) {
  let overrides = cache.get(base);
  if (!overrides) {
    overrides = new Map([[values.key(base), {}]]);
    cache.set(base, overrides);
  }
  return items.map(item => {
    if (!overrides.has(item.exact)) overrides.set(item.exact, createDefinitionOverride(base, item.value));
    const override = overrides.get(item.exact);
    return override && referenceRow(item, name, override);
  });
}

function chooseRepresentation(items, definitions, values) {
  const names = [...new Set(items.map(({row}) => row.definition).filter(name => name !== undefined))];
  const existing = names.map(name => [name, definitions[name]]);
  const partitions = new Map();
  for (const item of items) {
    if (!partitions.has(item.exact)) partitions.set(item.exact, []);
    partitions.get(item.exact).push(item);
  }

  const inlineCosts = new WeakMap();
  const inline = items.map(item => {
    const row = item.inline = inlineRow(item);
    if (row === undefined) return;
    if (item.value.kind === 'line') {
      inlineCosts.set(row, values.size(row));
    } else {
      // Inline object values contain only elements. Inserting that property
      // into the binding reuses its serialized bytes, minus the outer braces.
      const bindingBytes = values.size(item.binding);
      const bytes = bindingBytes + item.valueBytes - 2 + (bindingBytes > 2 ? 1 : 0);
      inlineCosts.set(row, bytes);
      if (item.row.elements === row.elements) inlineCosts.set(item.row, bytes);
    }
    return row;
  });
  let bestCost = representationCost(items.map(item => item.row), existing, inlineCosts, values);
  let best;
  const compare = (rows, entries) => {
    if (rows.includes(undefined)) return;
    const cost = representationCost(rows, entries, inlineCosts, values);
    if (cost >= bestCost) return;
    bestCost = cost;
    best = {rows, entries, names};
  };
  compare(inline, []);
  if (items.length < 2) return best;

  let mostRepeated = [];
  const exactRows = new Map();
  const exactDefinitions = [];
  const available = new Set(names);
  for (const partition of partitions.values()) {
    if (partition.length > mostRepeated.length) mostRepeated = partition;
    if (partition.length < 2) continue;
    const [first] = partition;
    const reusable = [...new Set(partition.map(item => item.row.definition).filter(name => available.has(name)))];
    const name = resolveName(first, reusable, definitions, values);
    const rows = partition.map(item => referenceRow(item, name, {}));
    const entry = [name, first.value];
    const inlines = partition.map(item => item.inline);
    if (!inlines.includes(undefined) &&
        representationCost(rows, [entry], inlineCosts, values) >= representationCost(inlines, [], inlineCosts, values)) continue;
    available.delete(name);
    exactDefinitions.push(entry);
    partition.forEach(({index}, offset) => exactRows.set(index, rows[offset]));
  }
  if (exactDefinitions.length) compare(items.map(({index}, offset) => exactRows.get(index) ?? inline[offset]), exactDefinitions);

  const [first] = mostRepeated;
  const name = resolveName(first, names, definitions, values);
  if (partitions.size === 1) {
    compare(items.map(item => referenceRow(item, name, {})), [[name, first.value]]);
  } else {
    const variants = [...partitions.values()].map(([item]) => item.value);
    const common = variants.reduce(sharedFields);
    const cache = new WeakMap();
    const representative = sharedRows(items, name, first.value, cache, values);
    if (representative.includes(undefined)) compare(sharedRows(items, name, common, cache, values), [[name, common]]);
    else compare(representative, [[name, first.value]]);

    const subgroups = repeatedVariation(partitions, items, common, values);
    if (subgroups) {
      const byIndex = new Map();
      const entries = [];
      const reusable = new Set(names);
      for (const subgroup of subgroups.values()) {
        if (subgroup.length < 2) continue;
        const [sample] = subgroup;
        const localNames = [...new Set(subgroup.map(item => item.row.definition).filter(id => reusable.has(id)))];
        const name = resolveName(sample, localNames, definitions, values);
        const rows = sharedRows(subgroup, name, sample.value, cache, values);
        const inlines = subgroup.map(item => item.inline);
        const entry = [name, sample.value];
        if (rows.includes(undefined) ||
            (!inlines.includes(undefined) &&
             representationCost(rows, [entry], inlineCosts, values) >= representationCost(inlines, [], inlineCosts, values))) continue;
        reusable.delete(name);
        entries.push(entry);
        subgroup.forEach(({index}, offset) => byIndex.set(index, rows[offset]));
      }
      if (entries.length) compare(items.map(({index}, offset) => byIndex.get(index) ?? inline[offset]), entries);
    }
  }
  return best;
}

function copyBindings(appearance) {
  const copy = {...appearance};
  if (appearance.layoutView) {
    const scene = appearance.layoutView.scene.map(row => ({...row,
      ...(row.children && {children: row.children.map(child => ({...child}))}),
      ...(row.cellOverrides && {cellOverrides: row.cellOverrides.map(cell => ({...cell}))}),
    }));
    copy.layoutView = {...appearance.layoutView, scene};
  }
  if (appearance.treeView) {
    const {defaultNode, nodes, ...tree} = appearance.treeView;
    copy.treeView = {...tree, defaultNode: {...defaultNode}, ...(nodes && {nodes: nodes.map(node => ({...node}))})};
  }
  return copy;
}

function compactOnce(document) {
  const appearance = copyBindings(document.appearance);
  const definitions = {...appearance.definitions};
  const values = createValueCache();
  const {groups, used} = collectGroups(appearance, definitions, values);
  let changed = false;
  for (const items of groups.values()) {
    if (items.length === 1 && items[0].row.definition === undefined) continue;
    const selected = chooseRepresentation(items, definitions, values);
    if (!selected) continue;
    changed = true;
    const chosenNames = new Set(selected.entries.map(([name]) => name));
    for (const name of selected.names) {
      if (chosenNames.has(name)) continue;
      delete definitions[name];
    }
    for (const [name, definition] of selected.entries) {
      definitions[name] = definition;
      used.add(name);
    }
    items.forEach(({row}, offset) => {
      for (const key of Object.keys(row)) delete row[key];
      Object.assign(row, selected.rows[offset]);
    });
  }
  for (const name of Object.keys(definitions)) {
    if (used.has(name)) continue;
    changed = true;
    delete definitions[name];
  }
  if (!changed) return document;
  if (Object.keys(definitions).length) appearance.definitions = definitions;
  else delete appearance.definitions;
  return {...document, appearance};
}

export function compactSnapshotAppearance(document) {
  let current = document;
  let currentSize = createValueCache().size(document);
  for (;;) {
    const candidate = compactOnce(current);
    if (candidate === current) return current;
    // compactOnce rewrites binding objects after comparing them. Measure the
    // resulting document with fresh object identities in the byte cache.
    const candidateSize = createValueCache().size(candidate);
    if (candidateSize >= currentSize) return current;
    current = candidate;
    currentSize = candidateSize;
  }
}
