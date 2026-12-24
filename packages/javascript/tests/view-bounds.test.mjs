import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createDocumentCore} from '../src/core.mjs';
import {createViewBounds} from '../src/view-bounds.mjs';

const fixture = () => JSON.parse(readFileSync(new URL('./fixtures/storage-v1.json', import.meta.url)));
const body = {elements: [{id: 'body', kind: 'rect', fill: '#123456'}]};
const rectangle = (id, x, y, width, height, extra = {}) => ({kind: 'object', id,
  placement: {x, y, ...extra}, bounds: {width, height}});
const document = (structure, scene) => ({structure,
  appearance: {definitions: {body, wire: {kind: 'line'}}, layoutView: {scene}}});
function close(actual, expected) {
  assert.ok(actual);
  for (const key of ['left', 'top', 'right', 'bottom']) {
    assert.ok(Math.abs(actual[key] - expected[key]) < 1e-9, `${key}: ${actual[key]} != ${expected[key]}`);
  }
}
function union(objects) {
  return {left: Math.min(...objects.map(o => o.x)), top: Math.min(...objects.map(o => o.y)),
    right: Math.max(...objects.map(o => o.x + o.width)), bottom: Math.max(...objects.map(o => o.y + o.height))};
}

test('whole-scene defaults preserve stored document extents, including hidden geometry', () => {
  const core = createDocumentCore(fixture());
  assert.deepEqual(core.viewBounds(), {left: 15, top: 18, right: 242, bottom: 162});
  core.objects.update('hub', {visible: false});
  assert.deepEqual(core.viewBounds(), {left: 15, top: 18, right: 242, bottom: 162});
  core.dispose();
  const small = JSON.parse(readFileSync(new URL('./fixtures/small.json', import.meta.url)));
  const sample = createDocumentCore(small);
  const radians = 25 * Math.PI / 180;
  close(sample.viewBounds(), {left: 20 - 80 * Math.sin(radians), top: 20, right: 340,
    bottom: 20 + 128 * Math.sin(radians) + 80 * Math.cos(radians)});
  const hidden = sample.viewBounds({targets: 'G1.0.2'});
  assert.ok(hidden);
  assert.equal(sample.viewBounds({targets: 'G1.0.2', filter: target => target.visible}), null);
  sample.dispose();
});

test('object targets support ID/ref/list forms, partial unknowns, empty results and current placements', () => {
  const core = createDocumentCore(fixture());
  const expected = {left: 186, top: 40, right: 242, bottom: 110};
  for (const targets of ['hub', {id: 'hub'}, ['absent', {id: 'hub'}, 'hub']]) {
    assert.deepEqual(core.viewBounds({targets}), expected);
  }
  for (const targets of [[], 'absent', ['absent'], 'branch']) assert.equal(core.viewBounds({targets}), null);
  assert.equal(core.viewBounds({filter: () => false}), null);
  core.objects.update('hub', {placement: {x: 200, y: 50}});
  assert.deepEqual(core.viewBounds({targets: 'hub'}), {left: 200, top: 50, right: 256, bottom: 120});
  core.dispose();
  assert.throws(() => core.viewBounds(), /DISPOSED/);
});

test('bounds transform actual structural corners through rotation, placement and camera angles', () => {
  const core = createDocumentCore(document([
    rectangle('rotated', 10, 20, 4, 2, {angle: 90}),
    rectangle('diagonal', 0, 0, 10, 20, {angle: 45}),
  ], [{ref: 'rotated', definition: 'body'}, {ref: 'diagonal', definition: 'body'}]));
  close(core.viewBounds({targets: 'rotated'}), {left: 8, top: 20, right: 10, bottom: 24});
  close(core.viewBounds({targets: 'rotated'}, 90), {left: -24, top: 8, right: -20, bottom: 10});
  close(core.viewBounds({targets: 'rotated'}, 360_000_090), {left: -24, top: 8, right: -20, bottom: 10});
  core.objects.update('rotated', {placement: {x: 12}, bounds: {width: 8, height: 3}});
  close(core.viewBounds({targets: 'rotated'}), {left: 9, top: 20, right: 12, bottom: 28});
  assert.equal(core.hit(10, 21), 'rotated');
  close(core.viewBounds({targets: 'diagonal'}, -45), {left: 0, top: 0, right: 10, bottom: 20});
  core.dispose();
});

test('grid targets aggregate represented cells, retain hidden cells, and omit empty/unrepresented cells', () => {
  const source = fixture();
  source.appearance.layoutView.scene = [{ref: 'matrix', children: [
    {ref: 'matrix.0.0', definition: 'tile', visible: false},
    {ref: 'matrix.0.2', definition: 'tile'},
  ]}];
  const core = createDocumentCore(source);
  const expected = {left: 18, top: 18, right: 154, bottom: 74};
  assert.deepEqual(core.viewBounds({targets: 'matrix'}), expected);
  assert.equal(core.viewBounds({targets: 'matrix.0.1'}), null);
  // A directly addressed layout object has structural bounds even without an appearance binding.
  assert.deepEqual(core.viewBounds({targets: 'matrix.1.0'}), {left: 18, top: 80, right: 58, bottom: 136});
  const calls = [];
  assert.deepEqual(core.viewBounds({targets: 'matrix', filter: candidate => {
    calls.push(candidate); return true;
  }}), expected);
  assert.deepEqual(calls, [{id: 'matrix', kind: 'grid', visible: true}]);
  core.dispose();
});

test('explicit connection targets use all placed endpoint rectangles even with an unplaced neighbor', () => {
  const source = document([rectangle('a', 0, 0, 10, 20), rectangle('b', 100, 100, 20, 10),
    {kind: 'object', id: 'unplaced', placement: null},
    {kind: 'connection', id: 'wire', links: [{source: 'a', target: 'unplaced'}, {source: 'unplaced', target: 'b'}]},
  ], [{ref: 'wire', definition: 'wire'}]);
  const core = createDocumentCore(source);
  assert.equal(core.viewBounds(), null); // Neither segment can be drawn.
  assert.deepEqual(core.viewBounds({targets: 'wire'}), {left: 0, top: 0, right: 120, bottom: 110});
  const onePlaced = structuredClone(source);
  onePlaced.structure[1] = {kind: 'object', id: 'b', placement: null};
  const other = createDocumentCore(onePlaced);
  assert.deepEqual(other.viewBounds({targets: 'wire'}), {left: 0, top: 0, right: 10, bottom: 20});
  core.objects.update('a', {placement: {x: -40}});
  assert.deepEqual(core.viewBounds({targets: 'wire'}), {left: -40, top: 0, right: 120, bottom: 110});
  core.dispose(); other.dispose();
});

test('whole-scene relations retain their rendered center-line bounds while explicit targets use full objects', () => {
  const core = createDocumentCore(document([rectangle('a', 0, 0, 10, 20), rectangle('b', 100, 100, 20, 10),
    {kind: 'connection', id: 'wire', links: [{source: 'a', target: 'b'}]},
  ], [{ref: 'wire', definition: 'wire', visible: false}]));
  assert.deepEqual(core.viewBounds(), {left: 5, top: 10, right: 110, bottom: 105});
  assert.deepEqual(core.viewBounds({targets: 'wire'}), {left: 0, top: 0, right: 120, bottom: 110});
  assert.equal(core.viewBounds({targets: 'wire', filter: candidate => candidate.visible}), null);
  core.dispose();
});

test('filters classify image backgrounds and independent definition/line decorations consistently', () => {
  const source = document([rectangle('a', 0, 0, 10, 20),rectangle('background',-100,-200,500,600),rectangle('title',30,40,10,20)], [
    {ref: 'a', definition: 'body'},
    {ref: 'background', interactive:false, elements:[{id:'content', kind: 'image', asset: 'map'}]},
    {ref: 'title', interactive:false, definition: 'body'},
    {ref: 'guide', kind: 'line', visible: false},
  ]);
  source.structure.push({id: 'guide', kind: 'polyline', points: [[-400, -500], [800, 900]]});
  source.appearance.assets = {map: {source: './map.svg'}};
  const core = createDocumentCore(source), candidates = [];
  assert.deepEqual(core.viewBounds(), {left: -400, top: -500, right: 800, bottom: 900});
  assert.deepEqual(core.viewBounds({filter: candidate => {
    candidates.push(candidate); return candidate.id === 'a';
  }}), {left: 0, top: 0, right: 10, bottom: 20});
  assert.deepEqual(candidates, [{id: 'a', kind: 'object', visible: true},
    {id: 'background', kind: 'object', visible: true}, {id: 'title', kind: 'object', visible: true},
    {id: 'guide', kind: 'decoration', visible: false}]);
  assert.deepEqual(core.viewBounds({targets: {id: 'background'}}), {left: -100, top: -200, right: 400, bottom: 400});
  close(core.viewBounds({targets: 'guide'}, 90), {left: -900, top: -400, right: 500, bottom: 800});
  assert.deepEqual(core.viewBounds({filter: candidate => ['a','title'].includes(candidate.id)}),
    {left: 0, top: 0, right: 40, bottom: 60});
  core.dispose();
});

test('filter receives current logical visibility without depending on interactive state or element inputs', () => {
  const source = fixture();
  source.appearance.layoutView.scene[2].interactive = false;
  const core = createDocumentCore(source), candidates = [];
  const filter = candidate => { candidates.push(candidate); return candidate.visible; };
  assert.ok(core.viewBounds({targets: ['hub', 'hub'], filter}));
  assert.deepEqual(candidates, [{id: 'hub', kind: 'object', visible: true}]);
  core.objects.update('hub', {visible: false});
  assert.equal(core.viewBounds({targets: 'hub', filter}), null);
  assert.deepEqual(candidates.at(-1), {id: 'hub', kind: 'object', visible: false});
  assert.ok(core.viewBounds({targets: 'hub'}));
  assert.deepEqual(core.viewBounds({targets: 'matrix.0.0', filter: candidate => candidate.kind === 'cell'}),
    {left: 18, top: 18, right: 58, bottom: 74});
  core.dispose();
});

test('tree object/connection targets use projected bounds; absent source placements never leak into tree', () => {
  const source = fixture();
  source.structure.push(rectangle('absent', -900, -800, 100, 200));
  source.appearance.treeView.nodes.find(node => node.ref === 'branch').visible = false;
  const core = createDocumentCore(source, 'treeView');
  for (const id of ['branch', 'meter', 'route']) assert.deepEqual(core.viewBounds({targets: id}), union([core.object(id)]));
  assert.equal(core.viewBounds({targets: 'absent'}), null);
  assert.equal(core.viewBounds({targets: 'matrix.1.0'}), null);
  assert.equal(core.viewBounds({targets: 'branch', filter: candidate => candidate.visible}), null);
  assert.deepEqual(core.viewBounds({targets: 'matrix'}), union(['matrix.0.0', 'matrix.0.2', 'matrix.1.2'].map(id => core.object(id))));
  core.dispose();
});

test('an explicitly represented tree grid fits its own node', () => {
  const doc = fixture();
  doc.appearance.treeView.roots.push('matrix');
  const tree = createDocumentCore(doc, 'treeView');
  assert.deepEqual(tree.viewBounds({targets: 'matrix'}), union([tree.object('matrix')]));
  tree.dispose();
});

test('repeated tree occurrences aggregate by logical ref and invoke a filter once', () => {
  const source = fixture();
  source.structure.push({kind: 'connection', id: 'second', links: [{source: 'matrix.0.2', target: 'matrix.1.2'}]});
  source.appearance.treeView.roots.push('second');
  const core = createDocumentCore(source, 'treeView');
  const copies = core.sequence().filter(entry => entry.type === 'object' && core.selectionId(entry.id) === 'matrix.0.2');
  assert.equal(copies.length, 2);
  const expected = union(copies.map(entry => core.object(entry.id))), calls = [];
  assert.deepEqual(core.viewBounds({targets: ['matrix.0.2', copies[1].id], filter: candidate => {
    calls.push(candidate); return true;
  }}), expected);
  assert.deepEqual(calls, [{id: 'matrix.0.2', kind: 'cell', visible: true}]);
  const allCalls = [];
  core.viewBounds({filter: candidate => { allCalls.push(candidate.id); return true; }});
  assert.equal(allCalls.filter(id => id === 'matrix.0.2').length, 1);
  for (const id of allCalls) assert.ok(core.objects.get(id));
  assert.equal(core.viewBounds({targets: copies[1].id}), null);
  core.objects.update('matrix.0.2', {visible: false});
  assert.equal(core.viewBounds({targets: 'matrix.0.2', filter: candidate => candidate.visible}), null);
  assert.deepEqual(core.viewBounds({targets: 'matrix.0.2'}), expected);
  core.dispose();
});

test('known individual targets read core maps without scanning the scene or structural tables', () => {
  class LookupMap extends Map {
    [Symbol.iterator]() { assert.fail('unexpected map traversal'); }
    values() { assert.fail('unexpected map traversal'); }
    entries() { assert.fail('unexpected map traversal'); }
  }
  const objects = new LookupMap([['a', {id: 'a', x: 1, y: 2, width: 3, height: 4}]]);
  const sequence = new Proxy([], {get(target, key, receiver) {
    if (key === Symbol.iterator || key === 'map') assert.fail('unexpected scene traversal');
    return Reflect.get(target, key, receiver);
  }});
  const resolver = createViewBounds({sequence, objects, graph: {objects, grids: new Map(), relations: new Map()},
    bindings: new Map([['a', {}]]), isVisible: () => true, selectedRef: id => id});
  for (let i = 0; i < 10; i++) {
    assert.deepEqual(resolver.measure({targets: 'a', filter: candidate => candidate.visible}),
      {left: 1, top: 2, right: 4, bottom: 6});
  }
  resolver.dispose();
});

test('invalid query shapes and asynchronous filters fail synchronously', () => {
  const core = createDocumentCore(fixture());
  for (const options of [null, 1, [], 'hub']) assert.throws(() => core.viewBounds(options), /INVALID_VIEW_BOUNDS_OPTIONS/);
  for (const targets of [null, 1, '', {}, [null], new Array(1)]) {
    assert.throws(() => core.viewBounds({targets}), /INVALID_CAMERA_TARGET/);
  }
  assert.throws(() => core.viewBounds({filter: true}), /INVALID_CAMERA_FILTER/);
  assert.throws(() => core.viewBounds({filter: async () => true}), /SYNC_CAMERA_FILTER_REQUIRED/);
  assert.throws(() => core.viewBounds({}, Infinity), /FINITE_REQUIRED:angle/);
  core.dispose();
});
