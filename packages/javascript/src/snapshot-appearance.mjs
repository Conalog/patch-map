import {createDefinitionOverride, overrideDefinition, requiresImageAsset, sameStoredAppearance, storedAppearanceKey} from './stored-appearance.mjs';

const encoder = new TextEncoder();
const byteBuffer = new Uint8Array(4096);
const maxBindings = 25_000;
const maxDocumentBytes = 16 * 1024 * 1024;
const maxExpandedBytes = 32 * 1024 * 1024;
const maxPasses = 4;
function size(value) {
  const json = JSON.stringify(value);
  return json.length * 3 <= byteBuffer.length ? encoder.encodeInto(json, byteBuffer).written : encoder.encode(json).length;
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

function exceedsBindingLimit(appearance) {
  let count = 0;
  for (const _ of authoredBindings(appearance)) {
    if (++count > maxBindings) return true;
  }
  return false;
}

function readBinding(row, definitions) {
  const {definition, overrides, elements, ...fields} = row;
  if (definition === undefined && elements === undefined && row.kind !== 'line') return;
  if (row.kind === 'line' || (definition !== undefined && definitions[definition].kind === 'line')) {
    const {ref, visible, ...inline} = fields;
    const binding = visible === undefined ? {ref} : {ref, visible};
    const base = definition === undefined ? inline : definitions[definition];
    return {binding, base};
  }
  const base = definition === undefined ? {elements} : definitions[definition];
  return {binding: fields, base};
}

function collectGroups(appearance, definitions) {
  const groups = new Map();
  const signatures = new WeakMap();
  const variants = new WeakMap();
  const used = new Set();
  let index = 0;
  let expandedBytes = 0;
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
      const key = storedAppearanceKey(overrides);
      value = byOverride.get(key);
      if (!value) byOverride.set(key, value = overrideDefinition(base, overrides));
    }
    let signature = signatures.get(value);
    if (!signature) {
      const bytes = size(value);
      if (expandedBytes + bytes > maxExpandedBytes) return;
      // Kind and ordered element identities are the parts stored overrides cannot change.
      signature = {bytes, composition: storedAppearanceKey([value.kind ?? null,
        value.elements?.map(({id, kind}) => [id, kind]) ?? null]), exact: storedAppearanceKey(value)};
      signatures.set(value, signature);
    }
    expandedBytes += signature.bytes;
    if (expandedBytes > maxExpandedBytes) return;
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

function representationCost(rows, definitions, inlineCosts) {
  let cost = rows.reduce((total, row) => total + (inlineCosts.get(row) ?? size(row)), 0);
  for (const [name, definition] of definitions) {
    cost += size(name) + size(definition) + 2;
  }
  return cost;
}

function resolveName(item, names, definitions, definitionKeys) {
  for (const name of names) {
    const definition = definitions[name];
    let key = definitionKeys.get(definition);
    if (key === undefined) {
      key = storedAppearanceKey(definition);
      definitionKeys.set(definition, key);
    }
    if (key === item.exact) return name;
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

function repeatedVariation(partitions, items, common) {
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
        const signature = storedAppearanceKey(value);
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
    const signature = storedAppearanceKey(slot[key]);
    if (!subgroups.has(signature)) subgroups.set(signature, []);
    subgroups.get(signature).push(item);
  }
  return subgroups;
}

function sharedRows(items, name, base, cache) {
  let overrides = cache.get(base);
  if (!overrides) {
    overrides = new Map([[storedAppearanceKey(base), {}]]);
    cache.set(base, overrides);
  }
  return items.map(item => {
    if (!overrides.has(item.exact)) overrides.set(item.exact, createDefinitionOverride(base, item.value));
    const override = overrides.get(item.exact);
    return override && referenceRow(item, name, override);
  });
}

function chooseRepresentation(items, definitions, definitionKeys) {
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
      inlineCosts.set(row, size(row));
    } else {
      // Inline object values contain only elements. Inserting that property
      // into the binding reuses its serialized bytes, minus the outer braces.
      const bindingBytes = size(item.binding);
      const bytes = bindingBytes + item.valueBytes - 2 + (bindingBytes > 2 ? 1 : 0);
      inlineCosts.set(row, bytes);
      if (item.row.elements === row.elements) inlineCosts.set(item.row, bytes);
    }
    return row;
  });
  let bestCost = representationCost(items.map(item => item.row), existing, inlineCosts);
  let best;
  const compare = (rows, entries) => {
    if (rows.includes(undefined)) return;
    const cost = representationCost(rows, entries, inlineCosts);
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
    const name = resolveName(first, reusable, definitions, definitionKeys);
    const rows = partition.map(item => referenceRow(item, name, {}));
    const entry = [name, first.value];
    const inlines = partition.map(item => item.inline);
    if (!inlines.includes(undefined) &&
        representationCost(rows, [entry], inlineCosts) >= representationCost(inlines, [], inlineCosts)) continue;
    available.delete(name);
    exactDefinitions.push(entry);
    partition.forEach(({index}, offset) => exactRows.set(index, rows[offset]));
  }
  if (exactDefinitions.length) compare(items.map(({index}, offset) => exactRows.get(index) ?? inline[offset]), exactDefinitions);

  const [first] = mostRepeated;
  const name = resolveName(first, names, definitions, definitionKeys);
  if (partitions.size === 1) {
    compare(items.map(item => referenceRow(item, name, {})), [[name, first.value]]);
  } else {
    const variants = [...partitions.values()].map(([item]) => item.value);
    const common = variants.reduce(sharedFields);
    const cache = new WeakMap();
    const representative = sharedRows(items, name, first.value, cache);
    if (representative.includes(undefined)) compare(sharedRows(items, name, common, cache), [[name, common]]);
    else compare(representative, [[name, first.value]]);

    const subgroups = repeatedVariation(partitions, items, common);
    if (subgroups) {
      const byIndex = new Map();
      const entries = [];
      const reusable = new Set(names);
      for (const subgroup of subgroups.values()) {
        if (subgroup.length < 2) continue;
        const [sample] = subgroup;
        const localNames = [...new Set(subgroup.map(item => item.row.definition).filter(id => reusable.has(id)))];
        const name = resolveName(sample, localNames, definitions, definitionKeys);
        const rows = sharedRows(subgroup, name, sample.value, cache);
        const inlines = subgroup.map(item => item.inline);
        const entry = [name, sample.value];
        if (rows.includes(undefined) ||
            (!inlines.includes(undefined) &&
             representationCost(rows, [entry], inlineCosts) >= representationCost(inlines, [], inlineCosts))) continue;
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
  const collected = collectGroups(appearance, definitions);
  if (!collected) return document;
  const {groups, used} = collected;
  const definitionKeys = new WeakMap();
  let changed = false;
  for (const items of groups.values()) {
    if (items.length === 1 && items[0].row.definition === undefined) continue;
    const selected = chooseRepresentation(items, definitions, definitionKeys);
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
  // Re-encoding preserves the number of bindings across passes.
  if (exceedsBindingLimit(document.appearance)) return document;
  let current = document;
  let currentSize = size(document);
  if (currentSize > maxDocumentBytes) return document;
  for (let pass = 0; pass <= maxPasses; pass++) {
    const candidate = compactOnce(current);
    if (candidate === current) return current;
    const candidateSize = size(candidate);
    if (candidateSize >= currentSize) return current;
    if (pass === maxPasses) return document;
    current = candidate;
    currentSize = candidateSize;
  }
  return document;
}
