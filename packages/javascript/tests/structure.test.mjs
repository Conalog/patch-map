import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createStructure} from '@conalog/patch-map-rebuild/headless';
import {createDocumentCore} from '../src/core.mjs';

const fixture = () => JSON.parse(readFileSync(new URL('../examples/small.json', import.meta.url), 'utf8'));

test('structure alone preserves cell positions, connection links and inverse lookup', () => {
  const document = fixture();
  const map = createStructure(document);
  const view = createDocumentCore(document);
  assert.equal(map.get('G1.0.1'), undefined);
  assert.deepEqual(map.get('G1.0.2'), view.objects.get('G1.0.2').structure);
  assert.deepEqual(map.cellsOf('G1'), ['G1.0.0', 'G1.0.2']);
  assert.deepEqual(map.get('R1').links, document.structure.find(row => row.kind === 'connection').links);
  assert.deepEqual(map.connectionsOf('G1.0.2'), ['R1']);
  assert.deepEqual(map.connectionsOf('missing'), []);
  assert.equal(map.get('missing'), undefined);
  document.structure.find(row => row.kind === 'grid').emptyCells.push([0, 2]);
  map.cellsOf('G1')[1] = 'other';
  map.get('R1').links[0].source = 'other';
  assert.equal(map.cellsOf('G1')[1], 'G1.0.2');
  assert.equal(map.get('R1').links[0].source, 'G1.0.0');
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
  assert.equal(live.get('absent'), undefined);
  assert.deepEqual(live.connectionsOf('absent'), []);
  assert.throws(() => core.object('absent'), /UNKNOWN_OBJECT/);

  core.objects.update('I1', {placement: {x: 900}});
  live.get('I1').placement.x = 10;
  live.cellsOf('G1')[1] = 'other';
  live.get('R1').links[0].target = 'other';
  live.connectionsOf('I1').pop();
  assert.equal(live.get('I1').placement.x, 900);
  assert.equal(standalone.get('I1').placement.x, 180);
  assert.equal(live.cellsOf('G1')[1], 'G1.0.2');
  assert.equal(live.get('R1').links[0].target, 'I1');
  assert.deepEqual(live.connectionsOf('I1'), ['R1']);
  core.dispose();
  for (const query of Object.values(live)) assert.throws(() => query('I1'), /DISPOSED/);
  assert.equal(standalone.get('I1').placement.x, 180);
});

test('viewer and headless package entries expose their v1 factories', async () => {
  const root = await import('@conalog/patch-map-rebuild');
  const headless = await import('@conalog/patch-map-rebuild/headless');
  assert.deepEqual(Object.keys(root), ['createViewer']);
  assert.deepEqual(Object.keys(headless), ['createStructure']);
  await assert.rejects(import('@conalog/patch-map-rebuild/core'), {code: 'ERR_PACKAGE_PATH_NOT_EXPORTED'});
  const host = {appendChild: () => assert.fail('a rejected document mounted a canvas')};
  const unversioned = {structure: {objects: []}, appearance: {scene: []}};
  const document = fixture();
  for (const options of [document, unversioned, {document: unversioned}, {document: {...unversioned, schemaVersion: 2}}]) {
    assert.throws(() => root.createViewer(host, {...options, pixelRatio: 1}), /UNSUPPORTED_SCHEMA_VERSION/);
  }
  for (const invalid of [
    undefined, null, {}, {structure: []}, {schemaVersion: 0, structure: []},
    {schemaVersion: 2, structure: []}, {schemaVersion: '1', structure: []},
    {schemaVersion: 1.5, structure: []}, document.structure,
  ]) {
    assert.throws(() => createStructure(invalid), /UNSUPPORTED_SCHEMA_VERSION/);
  }
});

test('headless reads structure without DOM, Three.js, a view runtime or appearance', () => {
  const script = `
    import assert from 'node:assert/strict';
    import {registerHooks} from 'node:module';
    const viewModules = ['core.mjs', 'stored-appearance.mjs', 'tree-view.mjs', 'three-viewer.mjs'];
    registerHooks({resolve(specifier, context, next) {
      if (specifier === 'three' || specifier.startsWith('three/')) assert.fail(specifier);
      const result = next(specifier, context);
      if (viewModules.some(name => result.url.endsWith('/src/' + name))) assert.fail(result.url);
      return result;
    }});
    assert.equal(typeof document, 'undefined');
    const {createStructure} = await import('@conalog/patch-map-rebuild/headless');
    const stored = {schemaVersion: 1, structure: [{kind: 'object', id: 'P',
      placement: {x: 3, y: 4}, bounds: {width: 10, height: 20}}]};
    assert.equal(createStructure(stored).get('P').placement.x, 3);
    const structure = createStructure({...stored, get appearance() { assert.fail('appearance was read'); }});
    assert.deepEqual(Object.keys(structure).sort(),
      ['cellsOf', 'childrenOf', 'connectionsOf', 'get', 'parentOf', 'serialMembersOf']);
    assert.deepEqual(structure.get('P').bounds, {width: 10, height: 20});
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
});
