import {createReader} from '@conalog/patch-map/headless';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createDocumentCore} from '../src/core.mjs';
import {createEditorSession} from '../src/editor.mjs';
import {createEditorPreview} from '../src/editor-preview.mjs';

test('detached layout queries match committed queries and isolate both sides', () => {
  const input = JSON.parse(readFileSync(new URL('./fixtures/storage-v1.json', import.meta.url), 'utf8'));
  const reader = createReader(input);
  const editor = createEditorSession(input);
  const cell = 'matrix.0.0';
  const expected = editor.appearance.get(cell);
  assert.deepEqual(reader.appearance.get(cell), expected);
  reader.appearance.get(cell).elements.length = 0;
  input.structure[0].placement.x = -1;
  assert.deepEqual(reader.appearance.get(cell), expected);
  assert.equal(reader.structure.get('matrix').placement.x, 18);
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
  const id = 'matrix.0.0';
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
  const grid = input.appearance.layoutView.scene.find(entry => entry.ref === 'matrix');
  grid.visible = grid.interactive = false;
  const viewer = createDocumentCore(input);
  const editor = createEditorSession(input);
  try {
    for (const id of ['matrix', 'matrix.0.0', 'matrix.0.1', 'hub', 'route']) {
      assert.deepEqual(viewer.appearance.get(id), editor.appearance.get(id), id);
    }
    assert.equal(viewer.appearance.get('matrix.0.0').active, true);
    assert.equal(viewer.appearance.get('matrix.0.0').visible, false);
    assert.equal(viewer.appearance.get('matrix.0.0').interactive, false);
    const cell = 'matrix.0.0';
    for (const visible of [false, true]) {
      viewer.objects.update(cell, {visible});
      editor.objects.update(cell, {visible});
      assert.deepEqual(viewer.objects.get(cell), editor.objects.get(cell));
      assert.equal(viewer.appearance.get(cell).active, visible);
      assert.equal(viewer.visible(cell), false);
      assert.equal(viewer.paintPlan().bindings.get(cell).visible, false);
    }
    assert.equal(viewer.revision, 2);
    viewer.objects.update(cell, {visible: true});
    assert.equal(viewer.revision, 2);
  } finally {
    viewer.dispose();
    editor.dispose();
  }
});

test('a vacancy preview can reveal a masked cell and restore its original activity', () => {
  const input = JSON.parse(readFileSync(new URL('./fixtures/storage-v1.json', import.meta.url), 'utf8'));
  input.appearance.layoutView.scene.find(entry => entry.ref === 'matrix').visible = false;
  const core = createDocumentCore(input);
  const cell = 'matrix.0.0';
  const before = core.appearance.get(cell);
  const preview = createEditorPreview({core: () => core, alive() {},
    projectVacancies() { preview.refresh(new Set([cell])); },
    vacancyRows: () => [{objectId: cell, visible: true}]});
  const scope = preview.create();
  try {
    scope.setGridVacancies('matrix');
    assert.equal(core.visible(cell), true);
    scope.dispose();
    assert.deepEqual(core.appearance.get(cell), before);
  } finally {
    core.dispose();
  }
});
