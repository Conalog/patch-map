import assert from 'node:assert/strict';
import test from 'node:test';
import {createEditorSession} from '../src/editor.mjs';
import {projectGridVacancies} from './project-vacancies.mjs';
import {createDocumentCore} from '../src/core.mjs';

function document(entry) {
  return {
    structure: [{id: 'grid', kind: 'grid', rows: 1, columns: 2, filledCells: [[0, 0]],
      placement: {x: 0, y: 0}, cellBounds: {width: 20, height: 20}}],
    appearance: {definitions: {panel: {elements: [{id: 'panel', kind: 'rect', fill: '#123456'}]}},
      layoutView: {scene: entry ? [entry] : []}},
  };
}
const cell = occupied => ({type: 'set-cell', gridId: 'grid', cell: [0, 1], occupied});
function rendered(document) {
  const core = createDocumentCore(document, 'layoutView', () => ({width: 1, height: 1}));
  try { return core.objects.get('grid.0.1')?.appearance; } finally { core.dispose(); }
}

for (const [name, entry] of [
  ['definition children', {ref: 'grid', children: [{ref: 'grid.0.0', definition: 'panel'}]}],
  ['hidden children', {ref: 'grid', children: [{ref: 'grid.0.0', definition: 'panel', visible: false}]}],
  ['empty children', {ref: 'grid', children: []}],
  ['no layer', undefined],
]) {
  test(`activating ${name} shares vacancy appearance and survives off/on and history`, () => {
    const input = document(entry);
    const preview = rendered(projectGridVacancies(input, 'grid'));
    const editor = createEditorSession(input);
    assert.equal(editor.transaction([cell(true)]), true);
    const first = editor.export();
    assert.equal(rendered(first).visible, true);
    assert.deepEqual(rendered(first).elements, preview.elements);
    assert.equal(editor.transaction([cell(false)]), true);
    assert.equal(rendered(editor.export()), undefined);
    assert.equal(editor.transaction([cell(true)]), true);
    assert.deepEqual(rendered(editor.export()), rendered(first));
    editor.undo();
    assert.equal(rendered(editor.export()), undefined);
    editor.redo();
    assert.deepEqual(rendered(editor.export()), rendered(first));
    editor.dispose();
  });
}

test('activation prefers a visible sibling over earlier hidden bindings', () => {
  const input = document({ref: 'grid', children: [
    {ref: 'grid.0.0', elements: [{id: 'hidden', kind: 'rect', fill: '#000000'}], visible: false},
    {ref: 'grid.0.2', definition: 'panel'},
  ]});
  input.structure[0].columns = 3;
  input.structure[0].filledCells.push([0, 2]);
  const editor = createEditorSession(input);
  editor.transaction([cell(true)]);
  assert.equal(rendered(editor.export()).elements[0].id, 'panel');
  editor.dispose();
});

test('activation leaves shared bindings unchanged', () => {
  const editor = createEditorSession(document({ref: 'grid', children: [
    {ref: 'grid.0.0', definition: 'panel', visible: false},
  ]}));
  editor.transaction([cell(true)]);
  assert.equal(editor.appearance.get('grid.0.1').visible, true);
  editor.dispose();
  const shared = {ref: 'grid', definition: 'panel'};
  const other = createEditorSession(document(shared));
  other.transaction([cell(true)]);
  assert.deepEqual(other.export().appearance.layoutView.scene, [shared]);
  assert.equal(rendered(other.export()).visible, true);
  other.dispose();
});

test('bulk removal drops hierarchy and tree references and undo restores exact data', () => {
  const input = document({ref: 'grid', definition: 'panel'});
  delete input.structure[0].filledCells;
  input.structure.push({kind: 'hierarchy', id: 'h', source: 'grid.0.0', target: 'grid.0.1'});
  input.appearance.treeView = {roots: ['grid.0.0'], nodes: [{ref: 'grid.0.0', definition: 'panel'}],
    defaultNode: {definition: 'panel', size: {width: 10, height: 10}}};
  const editor = createEditorSession(input);
  editor.transaction([{type: 'set-cells', gridId: 'grid', cells: [[0, 0], [0, 1], [0, 0]], occupied: false}]);
  const result = editor.export();
  assert.equal(result.structure.length, 1);
  assert.deepEqual(result.structure[0].emptyCells, [[0, 0], [0, 1]]);
  assert.deepEqual(result.appearance.treeView.roots, []);
  assert.deepEqual(result.appearance.treeView.nodes, []);
  editor.undo();
  assert.deepEqual(editor.export(), input);
  editor.dispose();
});
