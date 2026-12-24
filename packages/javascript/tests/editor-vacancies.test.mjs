import assert from 'node:assert/strict';
import test from 'node:test';
import {projectGridVacancyRecords} from '../src/editor.mjs';

test('vacancy projection reads only the target grid, layer and vacant IDs', () => {
  const grid = {id: 'grid', kind: 'grid', placement: {x: 4, y: 7}, rows: 1, columns: 3,
    cellBounds: {width: 20, height: 30}, filledCells: [[0, 0]]};
  const layer = {ref: 'grid', elements: [{id: 'body', kind: 'rect', fill: '#123456'}]};
  const rows = new Map([['grid', grid], ['grid.0.2', {id: 'grid.0.2', kind: 'object'}]]);
  const reads = [];
  const records = {get(at, key) { reads.push([at, key]); return at === 'layer' ? layer : rows.get(key); }};
  const projected = projectGridVacancyRecords(records, 'grid');
  assert.deepEqual(reads, [['row', 'grid'], ['layer', 'grid'], ['row', 'grid.0.1'], ['row', 'grid.0.2']]);
  assert.deepEqual(projected.row.emptyCells, [[0, 2]]);
  assert.equal(projected.row.filledCells, undefined);
  assert.deepEqual(projected.layer.cellOverrides, [{cell: [0, 1], visible: false}]);
  assert.deepEqual(grid.filledCells, [[0, 0]]);
  assert.equal(layer.cellOverrides, undefined);
});

test('dense grids preserve authored records and do not enumerate cells', () => {
  const row = {id: 'grid', kind: 'grid', rows: 100, columns: 240};
  const layer = {ref: 'grid'};
  let reads = 0;
  const projected = projectGridVacancyRecords({get(at) { reads++; return at === 'row' ? row : layer; }}, 'grid');
  assert.equal(projected.row, row);
  assert.equal(projected.layer, layer);
  assert.equal(reads, 2);
});

test('a scoped vacancy layer disposes its unrelated object overrides as well', async () => {
  const {createDocumentCore} = await import('../src/core.mjs');
  const {createEditorPreview} = await import('../src/editor-preview.mjs');
  const core = createDocumentCore({structure: [
    {kind: 'grid', id: 'grid', rows: 1, columns: 1, placement: {x: 0, y: 0}, cellBounds: {width: 10, height: 10}},
    {kind: 'object', id: 'text', placement: {x: 0, y: 0}, bounds: {width: 10, height: 10}},
  ], appearance: {layoutView: {scene: [
    {ref: 'grid', elements: [{id: 'body', kind: 'rect', fill: '#fff'}]},
    {ref: 'text', elements: [{id: 'label', kind: 'text', text: 'authored', fill: '#000'}]},
  ]}}});
  const projections = [];
  const preview = createEditorPreview({core: () => core, alive() {},
    projectVacancies(ids) { projections.push([...ids]); }, vacancyRows: () => []});
  const scope = preview.create();
  scope.updateMany([{objectId: 'text', elements: [{id: 'label', text: 'temporary'}]}]);
  scope.setGridVacancies('grid');
  scope.setGridVacancies('grid');
  assert.equal(core.objects.get('text').appearance.elements[0].text, 'temporary');
  scope.dispose();
  assert.equal(core.objects.get('text').appearance.elements[0].text, 'authored');
  assert.deepEqual(projections, [['grid'], ['grid']]);
  core.dispose();
});
