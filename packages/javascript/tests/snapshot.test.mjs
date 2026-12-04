import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {readSnapshotDefinitionSharing, snapshotDocument} from '../src/snapshot.mjs';

const fixture = new URL('./fixtures/storage-v1.json', import.meta.url);
const storedDocument = () => JSON.parse(readFileSync(fixture, 'utf8'));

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
