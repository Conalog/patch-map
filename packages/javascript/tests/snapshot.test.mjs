import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {snapshotDocument} from '../src/snapshot.mjs';
import {cloneSnapshotJSON} from '../src/snapshot-json.mjs';
import {createDocumentCore} from '../src/core.mjs';
import {createDefinitionOverride, overrideDefinition} from '../src/stored-appearance.mjs';

const fixture = new URL('./fixtures/storage-v1.json', import.meta.url);
const storedDocument = () => JSON.parse(readFileSync(fixture, 'utf8'));
const compact = document => snapshotDocument(document, {compactAppearance: true});
const bytes = document => Buffer.byteLength(JSON.stringify(document));

test('snapshots detach the authored document and preserve omitted views', () => {
  const input = storedDocument();
  input.metadata = {editor: {selected: ['matrix']}};
  const result = snapshotDocument(input);
  assert.deepEqual(result, input);
  result.appearance.layoutView.scene.reverse();
  result.metadata.editor.selected.push('other');
  assert.deepEqual(input.metadata.editor.selected, ['matrix']);
  assert.notDeepEqual(result.appearance.layoutView.scene, input.appearance.layoutView.scene);

  for (const omit of ['layoutView', 'treeView']) {
    const single = storedDocument();
    delete single.appearance[omit];
    assert.deepEqual(snapshotDocument(single), single);
  }
});

test('snapshots validate authored elements in both views', () => {
  const input = storedDocument();
  delete input.appearance.treeView.nodes;
  input.appearance.treeView.defaultNode = {
    size: {width: 24, height: 24}, elements: [{id: 'label', kind: 'text', text: 42}],
  };
  assert.throws(() => snapshotDocument(input), /INVALID_TEXT_VALUE/);
  delete input.appearance.layoutView;
  delete input.appearance.treeView;
  assert.throws(() => snapshotDocument(input), /SNAPSHOT_VIEW_REQUIRED/);
});

test('snapshots reject values that cannot be stored as plain JSON', () => {
  const cyclic = {};
  cyclic.self = cyclic;
  const input = storedDocument();
  for (const invalid of [[undefined], Infinity, NaN, 1n, new Date(NaN), new Map(), new Array(1), cyclic]) {
    input.metadata = {invalid};
    assert.throws(() => snapshotDocument(input), /INVALID_SNAPSHOT_JSON/);
  }
});

test('document exports accept arrays and records parsed in another realm', () => {
  const input = {...storedDocument(), metadata: {labels: ['matrix', {name: 'east'}]}};
  const foreign = runInNewContext('JSON.parse(source)', {source: JSON.stringify(input)});
  assert.deepEqual(snapshotDocument(foreign), input);
  assert.deepEqual(compact(foreign), compact(input));
});

test('document exports omit undefined properties and serialize metadata dates', () => {
  const input = storedDocument();
  const element = input.appearance.definitions.node.elements[0];
  element.alpha = undefined;
  input.metadata = {
    createdAt: new Date(0),
    note: undefined,
    events: [{at: runInNewContext('new Date(1000)'), description: undefined}],
  };
  const expected = storedDocument();
  expected.metadata = {
    createdAt: '1970-01-01T00:00:00.000Z',
    events: [{at: '1970-01-01T00:00:01.000Z'}],
  };
  assert.deepEqual(snapshotDocument(input), expected);
  assert.deepEqual(compact(input), compact(expected));
  assert.ok(Object.hasOwn(element, 'alpha'));
  assert.ok(input.metadata.createdAt instanceof Date);
});

test('snapshot cloning defers undefined only in stored binding overrides', () => {
  const binding = {overrides: {elements: [{id: 'body', fill: undefined}]}};
  const source = {
    structure: [{attributes: {optional: undefined, overrides: {color: undefined}}}],
    appearance: {
      assets: {icon: {source: '/icon.svg', note: undefined}},
      definitions: {style: {elements: [{id: 'body', fill: undefined}]}},
      layoutView: {scene: [binding, {children: [binding], cellOverrides: [binding]}]},
      treeView: {defaultNode: binding, nodes: [binding]},
    },
    metadata: {note: undefined},
  };
  const undefinedOverrides = [];
  const result = cloneSnapshotJSON(source, {forExport: true, undefinedOverrides});
  const {assets, definitions, layoutView, treeView} = result.appearance;
  const [row, grid] = layoutView.scene;
  const bindings = [row, grid.children[0], grid.cellOverrides[0], treeView.defaultNode, treeView.nodes[0]];

  assert.deepEqual(result.structure[0].attributes, {overrides: {}});
  assert.deepEqual(result.metadata, {});
  assert.deepEqual(assets.icon, {source: '/icon.svg'});
  assert.deepEqual(definitions.style.elements, [{id: 'body'}]);
  assert.equal(undefinedOverrides.length, bindings.length);
  for (const [index, [record, key]] of undefinedOverrides.entries()) {
    assert.equal(record, bindings[index].overrides.elements[0]);
    assert.equal(key, 'fill');
  }
});

test('a record shared with metadata cannot carry a date into other document fields', () => {
  const shared = {createdAt: new Date(0)};
  const input = {metadata: {shared}, ...storedDocument()};
  input.structure.find(row => row.kind === 'object').attributes = shared;
  assert.throws(() => snapshotDocument(input), /INVALID_SNAPSHOT_JSON/);
});

function textDocument(count = 10) {
  const structure = Array.from({length: count}, (_, index) => ({
    id: `label-${index}`, kind: 'object', placement: {x: index * 80, y: 0}, bounds: {width: 80, height: 40},
  }));
  const scene = structure.map(({id}) => ({
    ref: id, elements: [{id: 'caption', kind: 'text', text: id, fill: {token: 'black'}, font: {size: 24, weight: 400},
      frame: {width: '100%', height: '100%'}, align: 'left-top', wrap: 'word'}],
  }));
  return {structure, appearance: {palette: {black: '#000000'}, layoutView: {scene}}};
}

function assertLayoutEquals(original, compacted) {
  const expected = createDocumentCore(original, 'layoutView');
  const reopened = createDocumentCore(JSON.parse(JSON.stringify(compacted)), 'layoutView');
  for (const {id} of original.structure) assert.deepEqual(reopened.objects.get(id), expected.objects.get(id));
  return reopened;
}

test('text variations share an authored style and reopen with independent updates', () => {
  const input = textDocument();
  const original = structuredClone(input);
  const result = compact(input);
  assert.deepEqual(input, original);
  assert.ok(bytes(result) < bytes(input));
  const [name] = Object.keys(result.appearance.definitions);
  assert.equal(Object.keys(result.appearance.definitions).length, 1);
  assert.equal(Object.hasOwn(result, 'metadata'), false);
  assert.deepEqual(result.appearance.definitions[name].elements[0].fill, {token: 'black'});
  assert.ok(result.appearance.layoutView.scene.every(row => row.definition === name));
  const reopened = assertLayoutEquals(input, result);
  reopened.objects.update('label-1', {elements: {update: [{id: 'caption', text: '한 객체만 수정'}]}});
  assert.equal(reopened.objects.get('label-1').appearance.elements[0].text, '한 객체만 수정');
  assert.equal(reopened.objects.get('label-2').appearance.elements[0].text, 'label-2');
  assert.equal(JSON.stringify(compact(JSON.parse(JSON.stringify(result)))), JSON.stringify(result));
});

test('editing a returned compact override leaves other rows independent', () => {
  const texts = ['a', 'a', 'a', 'b', 'b', 'c', 'd', 'e'];
  const input = textDocument(texts.length);
  input.appearance.layoutView.scene.forEach(({elements}, index) => { elements[0].text = texts[index]; });
  const saved = compact(input);
  assert.ok(bytes(saved) < bytes(input));
  const first = saved.appearance.layoutView.scene[3];
  const second = saved.appearance.layoutView.scene[4];
  assert.equal(first.definition, second.definition);
  const originalOverride = {elements: [{id: 'caption', text: 'b'}]};
  assert.deepEqual(first.overrides, originalOverride);
  assert.deepEqual(second.overrides, originalOverride);
  first.overrides.elements[0].text = 'edited';
  assert.deepEqual(second.overrides, originalOverride);
  assert.equal(input.appearance.layoutView.scene[3].elements[0].text, 'b');
});

test('two differently sized captions can share one definition without metadata', () => {
  const input = textDocument(2);
  input.appearance.layoutView.scene[1].elements[0].font.size = 32;
  const result = compact(input);
  const [first, second] = result.appearance.layoutView.scene;
  assert.ok(first.definition);
  assert.equal(second.definition, first.definition);
  assert.equal(second.overrides.elements[0].font.size, 32);
  assert.equal(Object.hasOwn(result, 'metadata'), false);
  assert.ok(bytes(result) < bytes(input));
  assertLayoutEquals(input, result);
  assert.deepEqual(compact(result), result);
});

test('exact definition matches compete with shared definitions and overrides', () => {
  const input = textDocument(16);
  input.appearance.layoutView.scene.forEach((row, index) => {
    const element = row.elements[0];
    element.font.size = index < 8 ? 24 : 36;
    element.text = index % 8 < 4 ? '테스트 도형 제목 A' : '테스트 도형 제목 B';
  });
  const result = compact(input);
  assert.ok(bytes(result) < bytes(input));
  assert.equal(Object.keys(result.appearance.definitions).length, 4);
  assert.ok(result.appearance.layoutView.scene.every(row => row.definition && !row.overrides));
  assertLayoutEquals(input, result);
  assert.deepEqual(compact(result), result);
});

test('recurring field values can split a shape with unique text into smaller shared definitions', () => {
  const input = textDocument(30);
  input.appearance.layoutView.scene.forEach((row, index) => {
    row.elements.push({kind: 'rect', id: 'body', fill: index % 2 ? '#442266' : '#006644',
      frame: {width: 20, height: 10}, radius: 3});
  });
  const result = compact(input);
  assert.ok(bytes(result) < bytes(input));
  assert.equal(Object.keys(result.appearance.definitions).length, 2);
  const rows = result.appearance.layoutView.scene;
  assert.equal(rows[0].definition, rows[2].definition);
  assert.notEqual(rows[0].definition, rows[1].definition);
  assertLayoutEquals(input, result);
  assert.deepEqual(compact(result), result);
});

test('definition diffs preserve nested fields and reject deletion by inheritance', () => {
  const base = {elements: [{id: 'body', kind: 'rect', border: {width: 2, color: '#112233'}}]};
  const thinner = {elements: [{id: 'body', kind: 'rect', border: {width: 1, color: '#112233'}}]};
  const uncolored = {elements: [{id: 'body', kind: 'rect', border: {width: 2}}]};
  assert.deepEqual(overrideDefinition(base, createDefinitionOverride(base, thinner)), thinner);
  assert.equal(createDefinitionOverride(base, uncolored), undefined);
});

test('existing definitions are reused, merged or inlined after the edits', () => {
  const input = textDocument();
  const {appearance} = input;
  appearance.definitions = {};
  const rows = appearance.layoutView.scene;
  rows.forEach((row, index) => {
    const name = index < 5 ? 'first' : index < 9 ? 'second' : 'single';
    const element = row.elements[0];
    if (name === 'single') element.font.size = 48;
    appearance.definitions[name] ??= {elements: [element]};
    delete row.elements;
    row.definition = name;
    row.overrides = {elements: [{id: 'caption', text: element.text}]};
  });
  appearance.definitions.unused = {elements: [{id: 'decoration', kind: 'text'}]};
  const result = compact(input);
  assert.deepEqual(Object.keys(result.appearance.definitions), ['first']);
  assert.equal(result.appearance.layoutView.scene.at(-1).overrides.elements[0].font.size, 48);
  assertLayoutEquals(input, result);
  assert.deepEqual(compact(result), result);
});

test('existing definitions can be consolidated across layout and tree without changing host metadata', () => {
  const input = textDocument(16);
  const {appearance} = input;
  const rows = appearance.layoutView.scene;
  for (const [index, row] of rows.entries()) {
    row.elements.push({id: 'icon', kind: 'image', asset: `/images/${index}.svg`, frame: {width: 18, height: 18, inset: 2}});
  }
  appearance.definitions = {};
  for (const name of ['layout', 'tree', 'extra', 'd4']) {
    const row = rows[Object.keys(appearance.definitions).length];
    appearance.definitions[name] = {elements: row.elements};
    delete row.elements;
    row.definition = name;
  }
  appearance.definitions.d5 = {elements: [{id: 'reserved', kind: 'text'}]};
  appearance.treeView = {roots: ['label-0'], defaultNode: {definition: 'tree', size: {width: 80, height: 40}}};
  input.metadata = {otherEditorData: 'preserved'};
  const result = compact(input);
  assert.ok(bytes(result) < bytes(input));
  assert.deepEqual(result.metadata, input.metadata);
  assert.equal(Object.keys(result.appearance.definitions).length, 1);
  assert.ok(result.appearance.layoutView.scene.every(row => row.definition === result.appearance.treeView.defaultNode.definition));
  assertLayoutEquals(input, result);
  assert.deepEqual(createDocumentCore(result, 'treeView').objects.get('label-0'),
    createDocumentCore(input, 'treeView').objects.get('label-0'));
  assert.deepEqual(compact(result), result);
});

test('no gain keeps the authored representation', () => {
  const input = textDocument(2);
  for (const row of input.appearance.layoutView.scene) row.elements = [{id: 'caption', kind: 'text', text: row.ref}];
  assert.deepEqual(compact(input), input);
});

test('cell bindings and lines participate in compaction while definition flags keep their effect', () => {
  const input = textDocument(2);
  const {appearance} = input;
  const [object, flagged] = appearance.layoutView.scene;
  appearance.definitions = {
    guarded: {elements: object.elements},
    flagged: {visible: false, elements: flagged.elements},
    line: {kind: 'line', color: '#000000'},
  };
  object.definition = 'guarded';
  flagged.definition = 'flagged';
  delete object.elements;
  delete flagged.elements;
  input.structure.push(
    {id: 'grid', kind: 'grid', placement: {x: 200, y: 0}, rows: 1, columns: 2, cellBounds: {width: 80, height: 40}},
    {id: 'edge', kind: 'polyline', points: [[0, 0], [20, 0]]},
  );
  appearance.layoutView.scene.push({ref: 'grid.0.0', definition: 'guarded'}, {ref: 'edge', definition: 'line'});
  const result = compact(input);
  assert.ok(bytes(result) < bytes(input));
  const reopened = assertLayoutEquals(input, result);
  const before = createDocumentCore(input);
  assert.equal(reopened.objects.get('label-1').appearance.visible, false);
  assert.deepEqual(reopened.objects.get('grid.0.0'), before.objects.get('grid.0.0'));
  assert.deepEqual(Object.keys(result.appearance.definitions), ['guarded']);
});

test('many line styles share a definition when nested document encoding is smaller', () => {
  const structure = Array.from({length: 24}, (_, index) => ({
    id: `edge-${index}`, kind: 'polyline', points: [[0, index * 4], [30, index * 4]],
  }));
  const scene = structure.map(({id}, index) => ({
    ref: id, kind: 'line', width: 3, alpha: 0.8, join: 'round', cap: 'square',
    color: index % 2 ? '#99cc33' : '#22ac44', ...(index % 3 ? {} : {visible: false}),
  }));
  const input = {structure, appearance: {layoutView: {scene}}};
  const result = compact(input);
  assert.ok(bytes(result) < bytes(input));
  assert.ok(result.appearance.layoutView.scene.every(row => row.definition));
  assertLayoutEquals(input, result);
  assert.deepEqual(compact(result), result);
});

test('tree-only documents infer differences in text, frame and rect style without changing node sizes', () => {
  const input = textDocument(18);
  const original = input.appearance.layoutView.scene;
  const nodes = original.map(({ref, elements}, index) => ({ref, size: {width: 80 + index}, elements: [
    {...elements[0], font: {size: 20 + index, weight: 400}},
    {id: 'badge', kind: 'rect', fill: '#f0aa33', border: {width: 1 + index / 10, color: '#122365'},
      frame: {width: 50, height: 20}, extendHitArea: true},
  ]}));
  input.appearance.treeView = {roots: nodes.map(node => node.ref), nodes, defaultNode: {
    size: {width: 80, height: 40}, elements: nodes[0].elements,
  }};
  delete input.appearance.layoutView;
  const result = compact(input);
  assert.ok(bytes(result) < bytes(input));
  assert.equal(result.appearance.layoutView, undefined);
  assert.ok(result.appearance.treeView.nodes.every(node => node.definition));
  const before = createDocumentCore(input, 'treeView');
  const after = createDocumentCore(result, 'treeView');
  for (const {id} of input.structure) assert.deepEqual(after.objects.get(id), before.objects.get(id));
  assert.deepEqual(result.appearance.treeView.nodes.map(node => node.size), nodes.map(node => node.size));
  assert.deepEqual(compact(result), result);
});

test('the grid base, explicit cells and tree defaults participate with inherited exceptions intact', () => {
  const input = textDocument(14);
  const scene = input.appearance.layoutView.scene;
  const template = structuredClone(scene[0].elements);
  input.structure.push({id: 'grid', kind: 'grid', rows: 1, columns: 3, placement: {x: 200, y: 180},
    cellBounds: {width: 80, height: 40}});
  const inherited = {cell: [0, 0], overrides: {elements: [{id: 'caption', text: 'Inherited'}]}};
  const explicit = {cell: [0, 1], elements: structuredClone(template)};
  // The independent inline cell has a different default caption position.
  explicit.elements[0].align = 'center';
  scene.push({ref: 'grid', elements: template, cellOverrides: [inherited, explicit], interactive: false});
  input.appearance.treeView = {roots: ['label-0'], defaultNode: {size: {width: 80, height: 40}, elements: template}};
  const result = compact(input);
  assert.ok(bytes(result) < bytes(input));
  const grid = result.appearance.layoutView.scene.at(-1);
  assert.ok(grid.definition && result.appearance.treeView.defaultNode.definition && grid.cellOverrides[1].definition);
  assert.deepEqual(grid.cellOverrides[0], inherited);
  const reopened = assertLayoutEquals(input, result);
  const before = createDocumentCore(input);
  for (const id of ['grid.0.0', 'grid.0.1', 'grid.0.2']) {
    assert.deepEqual(reopened.objects.get(id), before.objects.get(id));
    assert.equal(reopened.paintPlan().bindings.get(id).interactive, false);
  }
  assert.deepEqual(compact(result), result);
});

test('large shared definitions still compact when fully expanded appearances are large', () => {
  const input = textDocument(34);
  const {appearance} = input;
  appearance.definitions = {large: {elements: [
    {kind: 'text', id: 'caption', text: 'x'.repeat(1024 * 1024)},
  ]}, unused: {elements: [{kind: 'text', id: 'caption', text: 'unused'}]}};
  for (const row of appearance.layoutView.scene) {
    delete row.elements;
    row.definition = 'large';
  }
  const result = compact(input);
  assert.deepEqual(result.appearance.definitions, {large: appearance.definitions.large});
  assert.deepEqual(result.appearance.layoutView.scene, appearance.layoutView.scene);
  assert.ok(bytes(result) < bytes(input));
  assert.deepEqual(compact(result), result);
});

test('document exports reject non-JSON metadata before cloning or invoking accessors', () => {
  let reads = 0;
  const invalid = [
    {get value() { reads++; return 1; }},
    {[Symbol('extra')]: 2},
    Object.defineProperty({}, 'hidden', {value: 3}),
  ];
  for (const metadata of invalid) {
    const input = {...storedDocument(), metadata};
    assert.throws(() => snapshotDocument(input), /INVALID_SNAPSHOT_JSON/);
  }
  assert.equal(reads, 0);
});

test('snapshot metadata preserves JSON keys and detaches repeated records', () => {
  const record = JSON.parse('{"__proto__":{"stored":true},"zero":-0}');
  const input = {...storedDocument(), metadata: {left: record, right: record}};
  const saved = snapshotDocument(input);
  record.__proto__.stored = false;
  const {left, right} = saved.metadata;
  assert.deepEqual(left, JSON.parse('{"__proto__":{"stored":true},"zero":0}'));
  assert.deepEqual(right, left);
  assert.notEqual(left, right);
});
