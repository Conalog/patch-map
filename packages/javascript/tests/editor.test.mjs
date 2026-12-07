import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createEditor} from '@conalog/patch-map';
import {createStructure} from '@conalog/patch-map/headless';
import {createDocumentCore} from '../src/core.mjs';

function inputDocument() {
  const document = JSON.parse(readFileSync(new URL('./fixtures/storage-v1.json', import.meta.url), 'utf8'));
  document.structure.find(row => row.id === 'string').attributes = {display: 'string'};
  document.metadata = {plant: 'roof'};
  return document;
}

const move = (x, y) => ({type: 'move', id: 'inv', x, y});
const members = (...memberIds) => ({type: 'set-string-members', id: 'string', memberIds});

test('notifies UI listeners after commits and history changes with no event for unchanged edits', () => {
  const editor = createEditor(inputDocument());
  const changes = [];
  const off = editor.onChange(event => changes.push(event));
  assert.equal(editor.transaction([move(186, 40)]), false);
  assert.equal(editor.transaction([move(246, 80)]), true);
  assert.equal(editor.undo(), true);
  assert.equal(editor.redo(), true);
  off();
  editor.undo();
  assert.deepEqual(changes, [
    {revision: 1, canUndo: true, canRedo: false},
    {revision: 2, canUndo: false, canRedo: true},
    {revision: 3, canUndo: true, canRedo: false},
  ]);
});

test('moves equipment and edits a string with independent undo and redo steps', () => {
  const input = inputDocument();
  const editor = createEditor(input);
  assert.equal(editor.transaction([move(245, 90)]), true);
  assert.equal(editor.transaction([members('roof.1.2', 'roof.0.2')]), true);

  const document = JSON.parse(JSON.stringify(editor.exportDocument()));
  const structure = createStructure(document);
  assert.deepEqual(structure.get('inv').placement, {x: 245, y: 90, angle: 0});
  assert.deepEqual(structure.serialMembersOf('string'), ['roof.1.2', 'roof.0.2']);
  assert.equal(structure.parentOf('string'), 'mppt');
  assert.deepEqual(document.appearance, input.appearance);
  assert.deepEqual(document.metadata, input.metadata);

  assert.equal(editor.undo(), true);
  assert.deepEqual(createStructure(editor.exportDocument()).get('string'), createStructure(input).get('string'));
  assert.equal(createStructure(editor.exportDocument()).get('inv').placement.x, 245);
  assert.equal(editor.undo(), true);
  assert.deepEqual(editor.exportDocument(), input);
  assert.equal(editor.undo(), false);
  assert.equal(editor.redo(), true);
  assert.equal(editor.redo(), true);
  assert.equal(editor.redo(), false);
  assert.deepEqual(editor.exportDocument(), document);
});

test('removes short strings, preserving panels and unrelated data in both views', () => {
  for (const remaining of [[], ['roof.0.2']]) {
    const input = inputDocument();
    const editor = createEditor(input);
    assert.equal(editor.transaction([members(...remaining)]), true);
    const exported = JSON.parse(JSON.stringify(editor.exportDocument()));
    const before = createStructure(input);
    const structure = createStructure(exported);

    assert.equal(structure.get('string'), undefined);
    assert.equal(structure.parentOf('string'), undefined);
    assert.deepEqual(structure.childrenOf('mppt'), []);
    assert.deepEqual(structure.get('splitWire'), before.get('splitWire'));
    for (const panel of before.cellsOf('roof')) assert.deepEqual(structure.get(panel), before.get(panel));
    assert.equal(exported.appearance.layoutView.scene.some(row => row.ref === 'string'), false);
    assert.equal(exported.appearance.treeView.nodes.some(row => row.ref === 'string'), false);

    for (const view of ['layoutView', 'treeView']) {
      const core = createDocumentCore(exported, view);
      assert.equal(core.objects.get('string'), undefined);
      core.dispose();
    }
    assert.equal(editor.undo(), true);
    assert.deepEqual(editor.exportDocument(), input);
    assert.equal(editor.redo(), true);
    assert.deepEqual(editor.exportDocument(), exported);
  }
});

test('rejects invalid batches and preserves redo across rejected and unchanged edits', () => {
  const input = inputDocument();
  const editor = createEditor(input);
  editor.transaction([move(245, 90)]);
  editor.undo();

  assert.throws(() => editor.transaction([move(200, 50), members('roof.0.0', 'missing')]), /EDITOR_UNKNOWN_ENDPOINT/);
  assert.throws(() => editor.transaction([members('roof.0.0', 'roof.0.0')]), /EDITOR_INVALID_STRING_MEMBERS/);
  assert.throws(() => editor.transaction([{type: 'set-string-members', id: 'splitWire', memberIds: []}]), /EDITOR_STRING_REQUIRED/);
  assert.throws(() => editor.transaction([{type: 'move', id: 'mppt', x: 100, y: 100}]), /EDITOR_PLACED_OBJECT_REQUIRED/);
  assert.equal(editor.transaction([move(200, 50), move(186, 40)]), false);
  assert.equal(editor.transaction([members('roof.0.0', 'roof.0.2', 'roof.1.2')]), false);
  assert.deepEqual(editor.exportDocument(), input);
  assert.equal(editor.undo(), false);
  assert.equal(editor.redo(), true);

  editor.undo();
  assert.equal(editor.transaction([move(222, 70), members('roof.1.2', 'roof.0.2')]), true);
  assert.equal(editor.redo(), false);
  assert.equal(editor.undo(), true);
  assert.deepEqual(editor.exportDocument(), input);
});

test('keeps authored documents detached from caller data and viewer updates', () => {
  const input = inputDocument();
  const editor = createEditor(input);
  input.metadata.plant = 'caller mutation';
  const document = editor.exportDocument();
  const core = createDocumentCore(document, 'layoutView', undefined, undefined, true);
  core.objects.update('inv', {elements: {update: [{id: 'name', text: 'Live reading'}]}});
  assert.equal(core.readStoredDocument().appearance.layoutView.scene.find(row => row.ref === 'inv')
    .overrides.elements.find(element => element.id === 'name').text, 'Live reading');
  document.metadata.plant = 'output mutation';

  editor.transaction([move(245, 90)]);
  const exported = editor.exportDocument();
  assert.equal(exported.appearance.layoutView.scene.find(row => row.ref === 'inv')
    .overrides.elements.find(element => element.id === 'name').text, 'INV');
  assert.deepEqual(exported.metadata, {plant: 'roof'});
  core.dispose();
});
