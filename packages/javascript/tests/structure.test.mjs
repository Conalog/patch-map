import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createCore, createStructure} from '@conalog/patch-map-rebuild/core';

const fixture = () => JSON.parse(readFileSync(new URL('../examples/small.json', import.meta.url), 'utf8'));

test('structure alone preserves cell positions, relation links and inverse lookup', () => {
  const {structure, appearance} = fixture();
  const map = createStructure(structure);
  const view = createCore(structure, appearance);
  assert.equal(map.object('G1.0.1'), undefined);
  assert.deepEqual(map.object('G1.0.2'), view.object('G1.0.2'));
  assert.deepEqual(map.grid('G1').cells, [['G1.0.0', null, 'G1.0.2']]);
  assert.deepEqual(map.relation('R1').links, structure.relations[0].links);
  assert.deepEqual(map.relatedRelationIds('G1.0.2'), ['R1']);
  assert.deepEqual(map.relatedRelationIds('missing'), []);
  assert.equal(map.grid('missing'), undefined);
  assert.equal(map.relation('missing'), undefined);
  structure.grids[0].cells[0][2] = 'other';
  map.grid('G1').cells[0][2] = 'other';
  map.relation('R1').links[0].source = 'other';
  assert.equal(map.grid('G1').cells[0][2], 'G1.0.2');
  assert.equal(map.relation('R1').links[0].source, 'G1.0.0');
});

test('structure rejects invalid grid, duplicate ID and missing endpoint', () => {
  const {structure} = fixture();
  for (const [change, expected] of [
    [map => { map.grids[0].cells = [null]; }, /GRID_CELLS_REQUIRED/],
    [map => { map.grids[0].cells[0][2] = map.objects[0].id; }, /DUPLICATE_OR_INVALID_ID/],
    [map => { map.relations[0].links[0].source = 'missing'; }, /UNKNOWN_ENDPOINT/],
  ]) {
    const input = structuredClone(structure);
    change(input);
    assert.throws(() => createStructure(input), expected);
  }
});

test('live structural queries use current placements and return detached records', () => {
  const {structure, appearance} = fixture();
  const standalone = createStructure(structure);
  const core = createCore(structure, appearance);
  const live = core.structure;
  assert.ok(Object.isFrozen(live));
  assert.equal(live.object('absent'), undefined);
  assert.equal(live.grid('absent'), undefined);
  assert.equal(live.relation('absent'), undefined);
  assert.deepEqual(live.relatedRelationIds('absent'), []);
  assert.throws(() => core.object('absent'), /UNKNOWN_OBJECT/);

  core.setPlacement('I1', {x: 900});
  live.object('I1').x = 10;
  live.grid('G1').cells[0][2] = 'other';
  live.relation('R1').links[0].target = 'other';
  live.relatedRelationIds('I1').pop();
  assert.equal(live.object('I1').x, 900);
  assert.equal(standalone.object('I1').x, 180);
  assert.equal(live.grid('G1').cells[0][2], 'G1.0.2');
  assert.equal(live.relation('R1').links[0].target, 'I1');
  assert.deepEqual(live.relatedRelationIds('I1'), ['R1']);
  core.dispose();
  for (const query of Object.values(live)) assert.throws(() => query('I1'), /DISPOSED/);
  assert.equal(standalone.object('I1').x, 180);
});

test('the actual package core export works with Three imports rejected', () => {
  const script = `
    import assert from 'node:assert/strict';
    import {registerHooks} from 'node:module';
    registerHooks({resolve(specifier, context, next) {
      if (specifier === 'three' || specifier.startsWith('three/')) throw new Error('THREE_BLOCKED');
      return next(specifier, context);
    }});
    assert.equal(typeof document, 'undefined');
    const {createStructure} = await import('@conalog/patch-map-rebuild/core');
    assert.equal(createStructure({}).object('missing'), undefined);
    await assert.rejects(import('three'), /THREE_BLOCKED/);
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
});
