import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createReader} from '../src/blueprint-reader.mjs';
const load = (name) =>
  JSON.parse(readFileSync(new URL('../../../verification/fixtures/blueprint/' + name + '.json', import.meta.url)));
test('portable layout, lazy appearance, physical bounds and ordered self-link', () => {
  const input = load('mixed'),
    expected = load('mixed.expected');
  const reader = createReader(input);
  assert.deepEqual(reader.objects.get('marker').layout, expected.marker.layout);
  assert.deepEqual(reader.spatial.getBounds('marker'), expected.marker.physicalBounds);
  assert.deepEqual(reader.structure.cellsOf('grid'), expected.grid.cells);
  assert.deepEqual(reader.structure.serialMembersOf('single'), ['grid.0.0']);
  assert.equal(reader.objects.get('area').appearance.elements[0].heightFraction, 0.5);
  assert.equal(reader.objects.get('title').layout.width, undefined);
  assert.throws(() => reader.spatial.toGeoJSON());
  assert.deepEqual(input, load('mixed'));
});
test('registration and eligibility use authored geometry', () => {
  const reader = createReader(load('example'));
  assert.deepEqual(
    reader.spatial.toGeoJSON().features.map((f) => f.id),
    ['a', 'g.0.0', 'g.0.1']
  );
  assert.equal(reader.spatial.getBounds('note'), undefined);
});
test('reject annotation endpoints and oversized dense grids before allocation', () => {
  const input = load('mixed');
  input.structure[3].links[0].target = 'title';
  assert.throws(() => createReader(input), /UNKNOWN_ENDPOINT/);
  const grid = input.structure[2];
  grid.rows = 1e9;
  delete grid.filledCells;
  assert.throws(() => createReader(input), /GRID_EXPANSION_LIMIT/);
});

test('reader rejects non-JSON attributes before spatial export', () => {
  for (const v of [1n, NaN, Infinity, undefined, new Date()]) {
    const input = load('example');
    input.structure[0].attributes = {nested: [v]};
    assert.throws(() => createReader(input), /INVALID_SNAPSHOT_JSON/);
  }
});

for (const {name, geometry, error, rings} of load('geometry-cases')) {
  test('portable geometry: ' + name, () => {
    const input = load('example');
    input.structure.push({id: 'geometry', kind: 'entity', geometry});
    for (const includeAppearance of [false, true]) {
      const run = () => createReader(input).spatial.toGeoJSON({includeAppearance});
      if (error) assert.throws(run, new RegExp(error));
      else assert.equal(run().features.at(-1).geometry.coordinates.length, rings);
    }
  });
}
