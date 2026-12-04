import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {snapshotDocument} from '../src/snapshot.mjs';
import {readSnapshotDefinitionSharing} from '../src/snapshot-sharing.mjs';
import {createDocumentCore} from '../src/core.mjs';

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
  for (const invalid of [undefined, Infinity, NaN, 1n, new Date(), new Map(), new Array(1), cyclic]) {
    input.metadata = {invalid};
    assert.throws(() => snapshotDocument(input), /INVALID_SNAPSHOT_JSON/);
  }
});

test('the stored JSON retains the distinction between linked and storage-only definitions', () => {
  const input = storedDocument();
  const [linked, storage] = Object.keys(input.appearance.definitions);
  const absent = readSnapshotDefinitionSharing(input);
  assert.equal(absent, undefined);

  const sharing = {version: 1, linkedDefinitions: [linked], storageDefinitions: [storage]};
  input.metadata = {patchMapEditor: sharing};
  const reopened = JSON.parse(JSON.stringify(snapshotDocument(input)));
  const read = readSnapshotDefinitionSharing(reopened);
  assert.deepEqual(read, sharing);
  read.linkedDefinitions.pop();
  assert.deepEqual(reopened.metadata.patchMapEditor.linkedDefinitions, [linked]);

  for (const invalid of [{...sharing, version: 2}, {...sharing, storageDefinitions: [linked]},
    {...sharing, linkedDefinitions: ['not-a-definition']}]) {
    input.metadata.patchMapEditor = invalid;
    assert.equal(readSnapshotDefinitionSharing(input), undefined);
    assert.deepEqual(snapshotDocument(input).metadata.patchMapEditor, invalid);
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
  const [name] = readSnapshotDefinitionSharing(result).storageDefinitions;
  assert.equal(Object.keys(result.appearance.definitions).length, 1);
  assert.deepEqual(result.appearance.definitions[name].elements[0].fill, {token: 'black'});
  assert.ok(result.appearance.layoutView.scene.every(row => row.definition === name));
  const reopened = assertLayoutEquals(input, result);
  reopened.objects.update('label-1', {elements: {update: [{id: 'caption', text: '한 객체만 수정'}]}});
  assert.equal(reopened.objects.get('label-1').appearance.elements[0].text, '한 객체만 수정');
  assert.equal(reopened.objects.get('label-2').appearance.elements[0].text, 'label-2');
  assert.equal(JSON.stringify(compact(JSON.parse(JSON.stringify(result)))), JSON.stringify(result));
});

test('exact variants compete with text overrides and different fonts stay separate', () => {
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

test('known storage definitions are reused, merged or inlined after the edits', () => {
  const input = textDocument();
  const {appearance} = input;
  const names = ['first', 'second', 'single', 'unused'];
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
  input.metadata = {patchMapEditor: {version: 1, linkedDefinitions: [], storageDefinitions: names}};
  const result = compact(input);
  assert.deepEqual(readSnapshotDefinitionSharing(result).storageDefinitions, ['first']);
  assert.deepEqual(Object.keys(result.appearance.definitions), ['first']);
  assert.equal(result.appearance.layoutView.scene.at(-1).elements[0].font.size, 48);
  assertLayoutEquals(input, result);
  assert.deepEqual(compact(result), result);
});

test('image asset variations preserve both views and protect authored references', () => {
  const input = textDocument(16);
  const {appearance} = input;
  const rows = appearance.layoutView.scene;
  for (const [index, row] of rows.entries()) {
    row.elements.push({id: 'icon', kind: 'image', asset: `/images/${index}.svg`, frame: {width: 18, height: 18, inset: 2}});
  }
  appearance.definitions = {};
  for (const name of ['linked', 'tree', 'unknown', 'd4']) {
    const row = rows[Object.keys(appearance.definitions).length];
    appearance.definitions[name] = {elements: row.elements};
    delete row.elements;
    row.definition = name;
  }
  // The first generated name would otherwise overlap an existing definition.
  appearance.definitions.d5 = {elements: [{id: 'reserved', kind: 'text'}]};
  appearance.treeView = {roots: ['label-0'], defaultNode: {definition: 'tree', size: {width: 80, height: 40}}};
  input.metadata = {otherEditorData: 'preserved', patchMapEditor: {version: 1, linkedDefinitions: ['linked'], storageDefinitions: ['tree']}};
  const result = compact(input);
  assert.ok(bytes(result) < bytes(input));
  assert.deepEqual(result.appearance.treeView, appearance.treeView);
  assert.deepEqual(result.appearance.layoutView.scene.slice(0, 4), rows.slice(0, 4));
  for (const name of Object.keys(appearance.definitions)) assert.deepEqual(result.appearance.definitions[name], appearance.definitions[name]);
  assert.equal(result.metadata.otherEditorData, 'preserved');
  assert.deepEqual(readSnapshotDefinitionSharing(result).linkedDefinitions, ['linked']);
  assert.deepEqual(readSnapshotDefinitionSharing(result).storageDefinitions, ['tree', 'd5_2']);
  assertLayoutEquals(input, result);
  assert.deepEqual(compact(result), result);
});

test('no gain and unknown metadata keep the authored representation', () => {
  const input = textDocument(2);
  assert.deepEqual(compact(input), input);
  const future = textDocument();
  future.metadata = {patchMapEditor: {version: 2, linkedDefinitions: [], storageDefinitions: []}};
  assert.deepEqual(compact(future), future);
});

test('definitions referenced by a grid or direct cell binding keep their authored encoding', () => {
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
  input.metadata = {patchMapEditor: {version: 1, linkedDefinitions: [], storageDefinitions: ['guarded', 'flagged', 'line']}};
  assert.deepEqual(compact(input), input);
});

test('large expanded storage definitions return the already validated original encoding', () => {
  const input = textDocument(34);
  const {appearance} = input;
  appearance.definitions = {large: {elements: [
    {kind: 'text', id: 'caption', text: 'x'.repeat(1024 * 1024)},
  ]}, unused: {elements: [{kind: 'text', id: 'caption', text: 'unused'}]}};
  for (const row of appearance.layoutView.scene) {
    delete row.elements;
    row.definition = 'large';
  }
  input.metadata = {patchMapEditor: {version: 1, linkedDefinitions: [], storageDefinitions: ['large', 'unused']}};
  assert.deepEqual(compact(input), input);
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
