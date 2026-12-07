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
  input.metadata = {editor: {selected: ['roof']}};
  const result = snapshotDocument(input);
  assert.deepEqual(result, input);
  result.appearance.layoutView.scene.reverse();
  result.metadata.editor.selected.push('other');
  assert.deepEqual(input.metadata.editor.selected, ['roof']);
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

test('mounted snapshots accept arrays and records parsed in another realm', () => {
  const input = {...storedDocument(), metadata: {labels: ['roof', {name: 'east'}]}};
  const foreign = runInNewContext('JSON.parse(source)', {source: JSON.stringify(input)});
  const core = createDocumentCore(foreign, 'layoutView', undefined, undefined, true);
  try {
    const [plain, compressed] = snapshots(core);
    assert.deepEqual(plain, input);
    assert.deepEqual(compressed, compact(input));
  } finally {
    core.dispose();
  }
});

test('opening a document does not make non-JSON metadata safe to snapshot', () => {
  const invalid = runInNewContext('[new Date(NaN), [undefined], new (class Record {})(), new (class List extends Array {})(1, 2)]');
  for (const value of invalid) {
    const core = createDocumentCore({...storedDocument(), metadata: {value}}, 'layoutView', undefined, undefined, true);
    try {
      assert.ok(core.objects.get('inv'));
      assert.throws(() => core.readStoredDocument(), /INVALID_SNAPSHOT_JSON/);
    } finally {
      core.dispose();
    }
  }
});

test('mounted snapshots omit undefined properties and serialize metadata dates', () => {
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

  const core = createDocumentCore(input, 'layoutView', undefined, undefined, true);
  try {
    const [plain, compressed] = snapshots(core);
    assert.deepEqual(plain, expected);
    assert.deepEqual(compressed, compact(expected));
    assert.ok(Object.hasOwn(element, 'alpha'));
    assert.ok(input.metadata.createdAt instanceof Date);
  } finally {
    core.dispose();
  }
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
  const core = createDocumentCore(input, 'layoutView', undefined, undefined, true);
  try {
    assert.throws(() => core.readStoredDocument(), /INVALID_SNAPSHOT_JSON/);
  } finally {
    core.dispose();
  }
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
    element.text = index % 8 < 4 ? '태양광 설비 제목 A' : '태양광 설비 제목 B';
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

test('a mounted layout snapshots the latest accepted edits and retains inactive tree and palette data', () => {
  const input = storedDocument();
  input.metadata = {editor: {name: 'Plant'}};
  input.appearance.palette = {ink: '#222222'};
  input.appearance.definitions.node.elements[0].fill = {token: 'ink'};
  const initial = structuredClone(input);
  const core = createDocumentCore(input, 'layoutView', undefined, {ink: '#111111'}, true);
  assert.deepEqual(snapshotDocument(core.readStoredDocument()), initial);

  input.appearance.treeView.direction = 'top-to-bottom';
  input.metadata.editor.name = 'Caller change';
  core.objects.updateMany([
    {objectId: 'inv', placement: {x: 200}, bounds: {width: 70, height: 80},
      elements: {update: [{id: 'name', text: 'Edited'}]}},
    {objectId: 'roof.0.2', visible: false, elements: {move: [{id: 'bar', before: 'body'}]}},
    {objectId: 'string', style: {color: '#aa3333'}},
  ]);
  assert.throws(() => core.objects.updateMany([
    {objectId: 'inv', placement: {x: 900}}, {objectId: 'missing', placement: {x: 1000}},
  ]), /UNKNOWN_OBJECT/);
  const result = snapshotDocument(core.readStoredDocument());
  assert.equal(result.structure.find(row => row.id === 'inv').placement.x, 200);
  assert.deepEqual(result.appearance.treeView, initial.appearance.treeView);
  assert.deepEqual(result.metadata, initial.metadata);
  assert.deepEqual(result.appearance.definitions.node.elements[0].fill, {token: 'ink'});
  const reopened = createDocumentCore(result, 'layoutView', undefined, {ink: '#111111'});
  for (const id of ['inv', 'roof.0.2', 'roof.0.0', 'string']) {
    assert.deepEqual(reopened.objects.get(id), core.objects.get(id));
  }
  core.dispose();
  assert.throws(() => core.readStoredDocument(), /DISPOSED/);
});

test('a runtime-visible cell can reopen inside a grid authored as hidden', () => {
  const input = storedDocument();
  input.appearance.layoutView.scene[0].visible = false;
  const core = createDocumentCore(input, 'layoutView', undefined, undefined, true);
  core.objects.update('roof.0.2', {visible: true});
  const result = snapshotDocument(core.readStoredDocument());
  const reopened = createDocumentCore(result);
  for (const id of ['roof.0.2', 'roof.0.0', 'roof.1.2']) assert.deepEqual(reopened.objects.get(id), core.objects.get(id));
});

test('tree edits save a logical node and leave layout and structural placement alone', () => {
  const input = storedDocument();
  const core = createDocumentCore(input, 'treeView', undefined, undefined, true);
  core.objects.update('roof.0.2', {elements: {add: [{id: 'tag', kind: 'text', text: 'Tree only'}]}});
  const result = snapshotDocument(core.readStoredDocument());
  assert.deepEqual(result.structure, input.structure);
  assert.deepEqual(result.appearance.layoutView, input.appearance.layoutView);
  assert.equal(result.appearance.treeView.nodes.filter(node => node.ref === 'roof.0.2').length, 1);
  const reopened = createDocumentCore(result, 'treeView');
  assert.deepEqual(reopened.objects.get('roof.0.2'), core.objects.get('roof.0.2'));
});

function placedObject(id = 'a', angle = 0) {
  return {id, kind: 'object', placement: {x: 0, y: 0, angle}, bounds: {width: 20, height: 20}};
}

function snapshots(core) {
  return [snapshotDocument(core.readStoredDocument()), compact(core.readStoredDocument(true))];
}

test('membership edits keep visibility and interaction over hidden grid and tree defaults', () => {
  const body = {id: 'body', kind: 'rect', fill: '#123456'};
  const definitions = {
    shown: {elements: [body], visible: true, interactive: true},
    hidden: {elements: [body], visible: false, interactive: false},
  };
  const grid = {id: 'grid', kind: 'grid', rows: 1, columns: 2, placement: {x: 0, y: 0},
    cellBounds: {width: 20, height: 20}};
  const cases = [
    {view: 'treeView', id: 'a', structure: [placedObject()], appearance: {
      treeView: {roots: ['a'], defaultNode: {definition: 'hidden', size: {width: 20, height: 20}},
        nodes: [{ref: 'a', definition: 'shown'}]},
    }},
    {view: 'layoutView', id: 'grid.0.0', structure: [grid], appearance: {layoutView: {scene: [{
      ref: 'grid', definition: 'hidden', cellOverrides: [{cell: [0, 0], definition: 'shown'}],
    }]}}},
  ];
  for (const {view, id, structure, appearance} of cases) {
    const core = createDocumentCore({structure, appearance: {definitions, ...appearance}}, view, undefined, undefined, true);
    core.objects.update(id, {elements: {add: [{id: 'name', kind: 'text', text: 'Active'}]}});
    assert.equal(core.hit(10, 10), id);
    for (const saved of snapshots(core)) {
      const reopened = createDocumentCore(saved, view);
      assert.deepEqual(reopened.objects.get(id), core.objects.get(id));
      assert.equal(reopened.hit(10, 10), id);
    }
  }
});

test('readable rectangles pivot around the owner before and after editing and saving their height', () => {
  const rect = {id: 'body', kind: 'rect', fill: '#ff0000', orientation: 'readable', extendHitArea: true,
    frame: {anchor: 'none', x: 30, y: 15, width: 10, height: 10}};
  const input = {structure: [placedObject('a', 180)], appearance: {
    definitions: {bar: {elements: [rect]}}, layoutView: {scene: [{ref: 'a', definition: 'bar'}]},
  }};
  const mount = document => createDocumentCore(document, 'layoutView', undefined, undefined, true);
  const resize = (viewer, heightFraction) => viewer.objects.update('a', {elements: {update: [{id: 'body', frame: {heightFraction}}]}});
  const hits = viewer => [viewer.hit(-35, -17.5), viewer.hit(15, -2.5)];
  const core = mount(input);
  assert.deepEqual(hits(core), [null, 'a']);
  resize(core, .5);
  assert.deepEqual(hits(core), [null, 'a']);
  for (const saved of snapshots(core)) {
    const reopened = mount(saved);
    const [element] = reopened.objects.get('a').appearance.elements;
    assert.deepEqual(element, {...rect, frame: {...rect.frame, heightFraction: .5}});
    assert.deepEqual(hits(reopened), hits(core));
    resize(reopened, .75);
    const edited = mount(input);
    resize(edited, .75);
    assert.deepEqual(hits(reopened), hits(edited));
  }
});

test('snapshot retains a replacement literal and untouched tokens with the same resolved color', () => {
  const ink = {token: 'ink'};
  const body = {id: 'body', kind: 'rect', fill: ink};
  const other = {...body, id: 'other'};
  const input = {structure: [placedObject()], appearance: {palette: {ink: '#112233'},
    layoutView: {scene: [{ref: 'a', elements: [body, other]}]},
  }};
  const core = createDocumentCore(input, 'layoutView', undefined, {ink: '#445566'}, true);
  core.objects.update('a', {elements: {remove: ['body']}});
  core.objects.update('a', {elements: {add: [{...body, fill: '#445566'}], move: [{id: 'body', before: 'other'}]}});
  for (const saved of snapshots(core)) {
    const {elements} = saved.appearance.layoutView.scene[0];
    assert.deepEqual(elements.map(({fill}) => fill), ['#445566', ink]);
    const reopened = createDocumentCore(saved);
    assert.deepEqual(reopened.objects.get('a').appearance.elements.map(({fill}) => fill), ['#445566', '#112233']);
  }
});

test('an explicit color that matches the viewer palette survives saving and null restores the token', () => {
  const ink = {token: 'ink'};
  const input = {structure: [placedObject(), {kind: 'polyline', id: 'wire', points: [[0, 0], [20, 20]]}],
    appearance: {palette: {ink: '#112233'}, layoutView: {scene: [
      {ref: 'a', elements: [
        {id: 'body', kind: 'rect', fill: ink, border: {width: 1, color: ink}},
        {id: 'image', kind: 'image', tint: ink, asset: '/icon.svg'},
      ]},
      {ref: 'wire', kind: 'line', color: ink, width: 1},
    ]}},
  };
  const core = createDocumentCore(input, 'layoutView', undefined, {ink: '#445566'}, true);
  const edits = color => [
    {objectId: 'a', elements: {update: [
      {id: 'body', fill: color, border: color === null ? null : {color}},
      {id: 'image', tint: color},
    ]}},
    {objectId: 'wire', style: {color}},
  ];
  const savedColors = () => snapshots(core).map(saved => {
    const reopened = createDocumentCore(saved);
    try {
      const [body, image] = reopened.objects.get('a').appearance.elements;
      return [body.fill, body.border.color, image.tint, reopened.objects.get('wire').appearance.style.color];
    } finally { reopened.dispose(); }
  });
  const expectColors = color => assert.deepEqual(savedColors(), Array.from({length: 2}, () => Array(4).fill(color)));
  try {
    assert.throws(() => core.objects.updateMany([...edits('#445566'), {objectId: 'missing', visible: true}]), /UNKNOWN_OBJECT/);
    expectColors('#112233');
    core.objects.updateMany(edits('#445566'));
    expectColors('#445566');
    core.objects.updateMany([...edits('#778899'), ...edits('#445566')]);
    expectColors('#445566');
    core.objects.updateMany(edits(null));
    expectColors('#112233');
  } finally { core.dispose(); }
});

test('snapshot preserves fields cleared by undefined overrides in both views', () => {
  const erase = {elements: [{id: 'body', fill: undefined, frame: {heightFraction: undefined}}]};
  const source = {structure: [placedObject(),
    {id: 'grid', kind: 'grid', rows: 1, columns: 2, placement: {x: 30, y: 0}, cellBounds: {width: 20, height: 20}},
    {id: 'wire', kind: 'polyline', points: [[0, 0], [20, 20]]},
  ], appearance: {
    definitions: {d: {visible: false, interactive: false, elements: [
      {id: 'body', kind: 'rect', fill: '#123456', frame: {anchor: 'bottom', heightFraction: .2}},
    ]}, wire: {kind: 'line', color: '#123456', width: 2, visible: false}},
    layoutView: {scene: [
      {ref: 'a', definition: 'd', visible: true, overrides: erase},
      {ref: 'grid', definition: 'd', visible: undefined, overrides: erase, cellOverrides: [{cell: [0, 0], visible: true}]},
      {ref: 'wire', definition: 'wire', kind: undefined, visible: undefined, overrides: {color: undefined}},
    ]},
    treeView: {roots: ['a'], defaultNode: {size: {width: 20, height: 20}, definition: 'd', visible: true},
      nodes: [{ref: 'a', overrides: erase}]},
  }};
  const core = createDocumentCore(source, 'layoutView', undefined, undefined, true);
  const read = (mounted, ref) => {
    const {elements, visible} = mounted.objects.get(ref).appearance;
    const [body] = elements;
    return [body.fill, body.frame.heightFraction, body.frame.anchor, visible, mounted.paintPlan().bindings.get(ref).interactive];
  };
  try {
    for (const saved of snapshots(core)) {
      assert.deepEqual(saved, JSON.parse(JSON.stringify(saved)));
      const layout = createDocumentCore(saved);
      const tree = createDocumentCore(saved, 'treeView');
      try {
        assert.deepEqual(read(layout, 'a'), [undefined, undefined, 'bottom', true, false]);
        assert.deepEqual(read(layout, 'grid.0.0'), [undefined, undefined, 'bottom', true, false]);
        assert.deepEqual(read(layout, 'grid.0.1'), [undefined, undefined, 'bottom', false, false]);
        const wire = layout.objects.get('wire').appearance;
        assert.equal(wire.style.color, undefined);
        assert.equal(wire.style.width, 2);
        assert.equal(wire.visible, false);
        assert.deepEqual(read(tree, 'a'), [undefined, undefined, 'bottom', true, false]);
      } finally {
        layout.dispose();
        tree.dispose();
      }
    }
  } finally { core.dispose(); }
});

test('revealing one cell keeps the common template and shows only the edited cell', () => {
  const elements = [{id: 'name', kind: 'text', text: 'x'.repeat(1000)}];
  for (const presentation of [{definition: 'template'}, {elements}]) {
    const input = {structure: [{id: 'grid', kind: 'grid', rows: 1, columns: 70, placement: {x: 0, y: 0},
      cellBounds: {width: 20, height: 20}}],
      appearance: {definitions: {template: {elements, interactive: false}}, layoutView: {scene: [{
        ref: 'grid', ...presentation, visible: false, cellOverrides: [{cell: [0, 2], visible: true}],
      }]}},
    };
    const core = createDocumentCore(input, 'layoutView', undefined, undefined, true);
    core.objects.update('grid.0.1', {visible: true});
    for (const [mode, saved] of snapshots(core).entries()) {
      const [row] = saved.appearance.layoutView.scene;
      assert.equal(row.children, undefined);
      if (mode === 0 && presentation.elements) {
        assert.deepEqual(saved.appearance.definitions, input.appearance.definitions);
        assert.deepEqual(row.elements, elements);
        assert.equal(row.definition, undefined);
        assert.equal(row.visible, undefined);
        assert.equal(row.cellOverrides.length, 69);
        assert.ok(row.cellOverrides.every(entry => entry.cell[1] !== 1 && entry.visible === false));
      } else {
        assert.ok(row.definition);
        assert.equal(row.cellOverrides.length, 2);
        assert.ok(bytes(saved) < bytes(input) + 1200);
      }
      const reopened = createDocumentCore(saved);
      for (const cell of ['grid.0.0', 'grid.0.1', 'grid.0.2', 'grid.0.69']) {
        assert.deepEqual(reopened.objects.get(cell), core.objects.get(cell));
      }
      assert.equal(reopened.hit(30, 10), presentation.elements ? 'grid.0.1' : null);
    }
  }
});

test('plain snapshots omit redundant visibility while keeping required overrides for revealed cells', () => {
  const elements = [{id: 'body', kind: 'rect', fill: '#123456'}];
  const input = {structure: [{id: 'grid', kind: 'grid', rows: 1, columns: 2, placement: {x: 0, y: 0},
    cellBounds: {width: 20, height: 20}}], appearance: {
    definitions: {hidden: {elements, visible: false}},
    layoutView: {scene: [{ref: 'grid', elements, visible: false, cellOverrides: [
      {cell: [0, 0], visible: false},
      {cell: [0, 1], definition: 'hidden'},
    ]}]},
  }};
  const core = createDocumentCore(input, 'layoutView', undefined, undefined, true);
  core.objects.updateMany(['grid.0.0', 'grid.0.1'], {visible: true});
  const saved = snapshotDocument(core.readStoredDocument());
  assert.deepEqual(saved.appearance.definitions, input.appearance.definitions);
  assert.deepEqual(saved.appearance.layoutView.scene, [{ref: 'grid', elements, cellOverrides: [
    {cell: [0, 1], definition: 'hidden', visible: true},
  ]}]);
  const reopened = createDocumentCore(saved);
  for (const id of ['grid.0.0', 'grid.0.1']) assert.equal(reopened.objects.get(id).appearance.visible, true);
});

test('revealing an explicit grid child keeps child order and definition references', () => {
  const fixture = storedDocument();
  fixture.appearance.layoutView.scene[0] = {ref: 'roof', visible: false, children: [
    {ref: 'roof.1.2', definition: 'panel'},
    {ref: 'roof.0.2', definition: 'panel'},
  ]};
  const core = createDocumentCore(fixture, 'layoutView', undefined, undefined, true);
  core.objects.update('roof.0.2', {visible: true});
  const [saved] = snapshots(core);
  assert.deepEqual(saved.appearance.layoutView.scene[0].children, [
    {ref: 'roof.1.2', definition: 'panel', visible: false},
    {ref: 'roof.0.2', definition: 'panel', visible: true},
  ]);
});

test('mounted snapshots reject non-JSON metadata before cloning or invoking accessors', () => {
  let reads = 0;
  const invalid = [
    {get value() { reads++; return 1; }},
    {[Symbol('extra')]: 2},
    Object.defineProperty({}, 'hidden', {value: 3}),
  ];
  for (const metadata of invalid) {
    const input = {...storedDocument(), metadata};
    const core = createDocumentCore(input, 'layoutView', undefined, undefined, true);
    assert.throws(() => snapshots(core), /INVALID_SNAPSHOT_JSON/);
  }
  assert.equal(reads, 0);
});

test('snapshot metadata preserves JSON keys and detaches repeated records', () => {
  const record = JSON.parse('{"__proto__":{"stored":true},"zero":-0}');
  const input = {...storedDocument(), metadata: {left: record, right: record}};
  const core = createDocumentCore(input, 'layoutView', undefined, undefined, true);
  record.__proto__.stored = false;
  const [saved] = snapshots(core);
  const {left, right} = saved.metadata;
  assert.deepEqual(left, JSON.parse('{"__proto__":{"stored":true},"zero":0}'));
  assert.deepEqual(right, left);
  assert.notEqual(left, right);
});
