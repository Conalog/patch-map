import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createDocumentCore, createStructure} from '@conalog/patch-map-rebuild/core';

const fixture = () => JSON.parse(readFileSync(new URL('../examples/small.json', import.meta.url), 'utf8'));

test('structure alone preserves cell positions, connection links and inverse lookup', () => {
  const document = fixture();
  const map = createStructure(document);
  const view = createDocumentCore(document);
  assert.equal(map.object('G1.0.1'), undefined);
  assert.deepEqual(map.object('G1.0.2'), view.object('G1.0.2'));
  assert.deepEqual(map.grid('G1').cells, {0: {0: 'G1.0.0', 2: 'G1.0.2'}});
  assert.deepEqual(map.connection('R1').links, document.structure.find(row => row.kind === 'connection').links);
  assert.deepEqual(map.connectionsOf('G1.0.2'), ['R1']);
  assert.deepEqual(map.connectionsOf('missing'), []);
  assert.equal(map.grid('missing'), undefined);
  assert.equal(map.connection('missing'), undefined);
  document.structure.find(row => row.kind === 'grid').emptyCells.push([0, 2]);
  map.grid('G1').cells[0][2] = 'other';
  map.connection('R1').links[0].source = 'other';
  assert.equal(map.grid('G1').cells[0][2], 'G1.0.2');
  assert.equal(map.connection('R1').links[0].source, 'G1.0.0');
  view.dispose();
});

test('structure rejects invalid occupancy, duplicate generated ID and missing endpoint', () => {
  for (const [change, expected] of [
    [rows => { rows.find(row => row.kind === 'grid').emptyCells = null; }, /GRID/],
    [rows => { rows[0].id = 'G1.0.0'; }, /DUPLICATE_OR_INVALID_ID/],
    [rows => { rows.find(row => row.kind === 'connection').links[0].source = 'missing'; }, /UNKNOWN_ENDPOINT/],
  ]) {
    const input = fixture();
    change(input.structure);
    assert.throws(() => createStructure(input), expected);
  }
});

test('live structural queries use current placements and return detached records', () => {
  const document = fixture();
  const standalone = createStructure(document);
  const core = createDocumentCore(document);
  const live = core.structure;
  assert.ok(Object.isFrozen(live));
  assert.equal(live.object('absent'), undefined);
  assert.equal(live.grid('absent'), undefined);
  assert.equal(live.connection('absent'), undefined);
  assert.deepEqual(live.connectionsOf('absent'), []);
  assert.throws(() => core.object('absent'), /UNKNOWN_OBJECT/);

  core.objects.update('I1', {placement: {x: 900}});
  live.object('I1').x = 10;
  live.grid('G1').cells[0][2] = 'other';
  live.connection('R1').links[0].target = 'other';
  live.connectionsOf('I1').pop();
  assert.equal(live.object('I1').x, 900);
  assert.equal(standalone.object('I1').x, 180);
  assert.equal(live.grid('G1').cells[0][2], 'G1.0.2');
  assert.equal(live.connection('R1').links[0].target, 'I1');
  assert.deepEqual(live.connectionsOf('I1'), ['R1']);
  core.dispose();
  for (const query of Object.values(live)) assert.throws(() => query('I1'), /DISPOSED/);
  assert.equal(standalone.object('I1').x, 180);
});

test('package root and core subpath expose the same v1-only creators', async () => {
  const root = await import('@conalog/patch-map-rebuild');
  const core = await import('@conalog/patch-map-rebuild/core');
  assert.equal(root.createDocumentCore, core.createDocumentCore);
  assert.equal(root.createStructure, core.createStructure);
  assert.equal(typeof root.createViewer, 'function');
  assert.deepEqual(Object.keys(root), ['createDocumentCore', 'createStructure', 'createViewer']);
  assert.deepEqual(Object.keys(core), ['createDocumentCore', 'createStructure']);
  const host = {appendChild: () => assert.fail('a rejected document mounted a canvas')};
  const unversioned = {structure: {objects: []}, appearance: {scene: []}};
  const document = fixture();
  for (const options of [document, unversioned, {document: unversioned}, {document: {...unversioned, schemaVersion: 2}}]) {
    assert.throws(() => root.createViewer(host, {...options, pixelRatio: 1}), /UNSUPPORTED_SCHEMA_VERSION/);
  }
  for (const entry of [root, core]) {
    const admitted = entry.createDocumentCore(document);
    assert.equal(admitted.object('I1').x, 180);
    assert.equal(entry.createStructure(document).object('I1').x, 180);
    admitted.dispose();
    for (const invalid of [
      undefined, null, {}, {structure: []}, {schemaVersion: 0, structure: []},
      {schemaVersion: 2, structure: []}, {schemaVersion: '1', structure: []},
      {schemaVersion: 1.5, structure: []}, document.structure,
    ]) {
      assert.throws(() => entry.createDocumentCore(invalid), /SCHEMA_VERSION/);
      assert.throws(() => entry.createStructure(invalid), /UNSUPPORTED_SCHEMA_VERSION/);
    }
  }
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
    const {createDocumentCore, createStructure} = await import('@conalog/patch-map-rebuild/core');
    const stored = {schemaVersion: 1, structure: [{kind: 'object', id: 'P',
      placement: {x: 3, y: 4}, bounds: {width: 10, height: 20}}],
      appearance: {definitions: {body: {elements: [{id: 'body', kind: 'rect'}]}},
        layoutView: {scene: [{ref: 'P', definition: 'body'}]}}};
    assert.equal(createStructure(stored).object('P').x, 3);
    const core = createDocumentCore(stored);
    assert.equal(core.hit(4, 5), 'P');
    core.dispose();
    await assert.rejects(import('three'), /THREE_BLOCKED/);
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
});
