import {readSnapshotDefinitionSharing, sharingKey} from './snapshot-sharing.mjs';
import {overrideDefinition, storedAppearanceKey} from './stored-appearance.mjs';

const encoder = new TextEncoder();
const maxSceneEntries = 25_000;
const maxDocumentBytes = 16 * 1024 * 1024;
const maxExpandedBytes = 32 * 1024 * 1024;
const maxPasses = 4;
const size = value => encoder.encode(JSON.stringify(value)).length;
const varyingFields = {text: 'text', image: 'asset'};
const variantField = element => varyingFields[element.kind];

function compositionKey(elements) {
  return storedAppearanceKey(elements.map(element => {
    const field = variantField(element);
    return field && Object.hasOwn(element, field) ? {...element, [field]: null} : element;
  }));
}

function collectGroups(document, storageNames) {
  const {appearance, structure} = document;
  const {definitions = {}, layoutView, treeView} = appearance;
  const objectIds = new Set(structure.filter(row => row.kind === 'object').map(row => row.id));
  const groups = new Map();
  const groupByName = new Map();
  const retained = new Set();
  const used = new Set();
  const signatures = new WeakMap();
  let expandedBytes = 0;
  function protect(binding) {
    if (binding?.definition === undefined) return;
    retained.add(binding.definition);
    used.add(binding.definition);
  }
  protect(treeView?.defaultNode);
  for (const node of treeView?.nodes ?? []) protect(node);

  for (const [index, row] of layoutView.scene.entries()) {
    for (const child of row.children ?? []) protect(child);
    for (const cell of row.cellOverrides ?? []) protect(cell);
    if (!objectIds.has(row.ref) || row.cellOverrides) {
      protect(row);
      continue;
    }
    const name = row.definition;
    const definition = name === undefined ? undefined : definitions[name];
    const hasSimpleDefinition = storageNames.has(name) && definition.elements && Object.keys(definition).length === 1 &&
      (!row.overrides || Object.keys(row.overrides).every(key => key === 'elements'));
    const elements = row.elements ?? (hasSimpleDefinition ?
      (row.overrides ? overrideDefinition(definition, row.overrides) : definition).elements : undefined);
    if (!elements || elements.some(element => element.kind === 'image' && element.asset === undefined)) {
      protect(row);
      continue;
    }
    let signature = signatures.get(elements);
    if (!signature) {
      signature = {bytes: size(elements)};
      signatures.set(elements, signature);
    }
    expandedBytes += signature.bytes;
    // Stored definitions can expand many times beyond the size of the input.
    if (expandedBytes > maxExpandedBytes) return;
    signature.composition ??= compositionKey(elements);
    signature.exact ??= storedAppearanceKey(elements);
    const key = signature.composition;
    if (name !== undefined) {
      used.add(name);
      if (groupByName.has(name) && groupByName.get(name) !== key) retained.add(name);
      groupByName.set(name, key);
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({index, row, elements, exact: signature.exact});
  }
  return {groups, retained, used};
}

function inlineRow(item) {
  const {definition, overrides, ...row} = item.row;
  return {...row, elements: item.elements};
}

function referenceRow(item, name, base) {
  const {elements, overrides, definition, ...row} = item.row;
  const changes = [];
  for (const [index, element] of item.elements.entries()) {
    const field = variantField(element);
    if (field && element[field] !== base[index][field]) changes.push({id: element.id, [field]: element[field]});
  }
  return {...row, definition: name, ...(changes.length ? {overrides: {elements: changes}} : {})};
}

function representationCost(rows, definitions) {
  let cost = rows.reduce((total, row) => total + size(row), 0);
  for (const [name, definition] of definitions) {
    // One definition entry and one storage metadata entry, including separators.
    cost += size(name) * 2 + size(definition) + 3;
  }
  return cost;
}

function resolveName(item, names, definitions) {
  const match = names.find(name => storedAppearanceKey(definitions[name].elements) === item.exact);
  if (match !== undefined) return match;
  if (names.length) return names[0];
  const base = 'd' + (item.index + 1);
  let name = base;
  let suffix = 2;
  while (Object.hasOwn(definitions, name)) name = base + '_' + suffix++;
  return name;
}

function chooseRepresentation(items, definitions) {
  const names = [...new Set(items.flatMap(({row}) => row.definition === undefined ? [] : [row.definition]))];
  const existing = names.map(name => [name, definitions[name]]);
  const partitions = new Map();
  for (const item of items) {
    if (!partitions.has(item.exact)) partitions.set(item.exact, []);
    partitions.get(item.exact).push(item);
  }

  const inline = items.map(inlineRow);
  let bestCost = representationCost(items.map(item => item.row), existing);
  let best;
  const compare = (rows, entries) => {
    const cost = representationCost(rows, entries);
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
    const sharedBase = partition[0];
    const reusable = [...new Set(partition.map(item => item.row.definition).filter(name => available.has(name)))];
    const name = resolveName(sharedBase, reusable, definitions);
    const rows = partition.map(item => referenceRow(item, name, sharedBase.elements));
    const entry = [name, {elements: sharedBase.elements}];
    if (representationCost(rows, [entry]) >= representationCost(partition.map(inlineRow), [])) continue;
    available.delete(name);
    exactDefinitions.push(entry);
    partition.forEach(({index}, offset) => exactRows.set(index, rows[offset]));
  }
  if (exactDefinitions.length) compare(items.map(({index}, offset) => exactRows.get(index) ?? inline[offset]), exactDefinitions);

  const sharedBase = mostRepeated[0];
  const name = resolveName(sharedBase, names, definitions);
  compare(items.map(item => referenceRow(item, name, sharedBase.elements)), [[name, {elements: sharedBase.elements}]]);
  return best;
}

function compactOnce(document, sharing) {
  const storageNames = new Set(sharing.storageDefinitions);
  const collected = collectGroups(document, storageNames);
  if (!collected) return document;
  const {groups, retained, used} = collected;
  const appearance = document.appearance;
  const definitions = {...appearance.definitions};
  const scene = [...appearance.layoutView.scene];
  let changed = false;
  for (const group of groups.values()) {
    const items = group.filter(item => !retained.has(item.row.definition));
    if (!items.length || (items.length === 1 && items[0].row.definition === undefined)) continue;
    const selected = chooseRepresentation(items, definitions);
    if (!selected) continue;
    changed = true;
    const chosenNames = new Set(selected.entries.map(([name]) => name));
    for (const name of selected.names) {
      if (chosenNames.has(name)) continue;
      delete definitions[name];
      storageNames.delete(name);
    }
    for (const [name, definition] of selected.entries) {
      definitions[name] = definition;
      storageNames.add(name);
      used.add(name);
    }
    items.forEach(({index}, offset) => { scene[index] = selected.rows[offset]; });
  }
  for (const name of storageNames) {
    if (used.has(name)) continue;
    changed = true;
    delete definitions[name];
    storageNames.delete(name);
  }
  if (!changed) return document;

  const nextAppearance = {...appearance, layoutView: {...appearance.layoutView, scene}};
  if (Object.keys(definitions).length) nextAppearance.definitions = definitions;
  else delete nextAppearance.definitions;
  const nextSharing = {...sharing, storageDefinitions: [...storageNames]};
  const metadata = {...document.metadata, [sharingKey]: nextSharing};
  return {...document, appearance: nextAppearance, metadata};
}

export function compactSnapshotAppearance(document) {
  const scene = document.appearance.layoutView?.scene;
  if (!scene || scene.length > maxSceneEntries) return document;
  const hasSharing = Object.hasOwn(document.metadata ?? {}, sharingKey);
  let sharing = readSnapshotDefinitionSharing(document);
  if (hasSharing && !sharing) return document;
  sharing ??= {version: 1, linkedDefinitions: [], storageDefinitions: []};

  let current = document;
  let currentSize = size(document);
  if (currentSize > maxDocumentBytes) return document;
  for (let pass = 0; pass <= maxPasses; pass++) {
    const candidate = compactOnce(current, sharing);
    if (candidate === current) return current;
    const candidateSize = size(candidate);
    if (candidateSize >= currentSize) return current;
    if (pass === maxPasses) return document;
    current = candidate;
    currentSize = candidateSize;
    sharing = current.metadata[sharingKey];
  }
  return document;
}
