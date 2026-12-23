import {createReader} from '@conalog/patch-map/headless';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createDocumentCore} from '../src/core.mjs';
import {createEditorSession} from '../src/editor.mjs';

test('detached layout queries match committed queries and isolate both sides', () => {
  const input = JSON.parse(readFileSync(new URL('./fixtures/storage-v1.json', import.meta.url), 'utf8'));
  const reader = createReader(input);
  const editor = createEditorSession(input);
  const cell = 'roof.0.0';
  const expected = editor.appearance.get(cell);
  assert.deepEqual(reader.appearance.get(cell), expected);
  reader.appearance.get(cell).elements.length = 0;
  input.structure[0].placement.x = -1;
  assert.deepEqual(reader.appearance.get(cell), expected);
  assert.equal(reader.structure.get('roof').placement.x, 18);
  assert.equal(reader.appearance.get('missing'), undefined);
  editor.dispose();
});

test('structure does not touch appearance and combined queries reuse the layout index', () => {
  const input = JSON.parse(readFileSync(new URL('./fixtures/storage-v1.json', import.meta.url), 'utf8'));
  let reads = 0;
  const reader = createReader({
    structure: input.structure,
    get appearance() {
      reads++;
      return {...input.appearance, get treeView() { assert.fail('tree was read'); }};
    },
  });
  const id = 'roof.0.0';
  const row = reader.structure.get(id);
  assert.equal(reader.objects.get('missing'), undefined);
  assert.equal(reads, 0);
  const object = reader.objects.get(id);
  assert.deepEqual(object, {structure: row, appearance: reader.appearance.get(id)});
  assert.equal(reads, 1);
  const bare = createReader({structure: input.structure});
  assert.deepEqual(bare.objects.get(id), {structure: row, appearance: undefined});
});

test('viewer and editor agree on locked, hidden grids and independent cell activity', () => {
  const input = JSON.parse(readFileSync(new URL('./fixtures/storage-v1.json', import.meta.url), 'utf8'));
  const grid = input.appearance.layoutView.scene.find(entry => entry.ref === 'roof');
  grid.visible = grid.interactive = false;
  const viewer = createDocumentCore(input);
  const editor = createEditorSession(input);
  try {
    for (const id of ['roof', 'roof.0.0', 'roof.0.1', 'inv', 'string']) {
      assert.deepEqual(viewer.appearance.get(id), editor.appearance.get(id), id);
    }
    assert.equal(viewer.appearance.get('roof.0.0').active, true);
    assert.equal(viewer.appearance.get('roof.0.0').visible, false);
    assert.equal(viewer.appearance.get('roof.0.0').interactive, false);
  } finally {
    viewer.dispose();
    editor.dispose();
  }
});
