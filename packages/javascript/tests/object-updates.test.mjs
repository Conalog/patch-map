import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createDocumentCore} from '../src/core.mjs';

const fixture = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url)));
const small = () => {
  return createDocumentCore(fixture('small'));
};

test('object updates atomically publish all fields and independently invalidate the same object', () => {
  const core = small(), changes = [];
  core.subscribe(change => {
    changes.push(change);
    assert.equal(core.elementValues('I1').fill.frame.heightFraction, .5);
    assert.equal(core.visible('I1'), false);
    assert.equal(core.structure.get('I1').placement.x, 300);
    assert.equal(core.structure.get('I1').bounds.width, 60);
  });
  const patch = {elements:{update: [{id:"fill",frame:{heightFraction:.5}}]}, visible: false, placement: {x: 300}, bounds: {width: 60, height: 70}};
  core.objects.update('I1', patch);
  assert.deepEqual(changes, [{reason: 'objects', revision: 1, ids: ['I1', 'R1'],
    keys: new Map([['I1', ['fill']]]), geometryIds: new Set(['I1', 'R1']), visibilityIds: new Set(['I1']),
    heightActions: new Map([['I1', 'fill']])}]);
  patch.elements.update[0].frame.heightFraction = 1;
  patch.placement.x = -1;
  patch.bounds.width = 1;
  assert.equal(core.elementValues('I1').fill.frame.heightFraction, .5);
  assert.equal(core.object('I1').x, 300);
  assert.equal(core.object('I1').width, 60);
});

test('ID and row batches merge repeated nested patches in order and notify unique affected IDs', () => {
  const core = small(), changes = [];
  core.subscribe(change => changes.push(change));
  core.objects.updateMany(['I1', 'E1', 'I1'], {elements:{update: [{id:"fill",frame:{heightFraction:0}},{id:"value",text:'zero'}]}});
  assert.deepEqual(changes[0].ids, ['I1', 'E1']);
  core.objects.updateMany([
    {objectId: 'I1', elements:{update: [{id:"fill",frame:{heightFraction:.8}},{id:"status",visible:false}]}, placement: {x: 300}, bounds: {width: 30, height: 40}},
    {objectId: 'E1', placement: {x: 600}},
    {objectId: 'I1', elements:{update: [{id:"fill",frame:{heightFraction:null}},{id:"value",text:''}]}, placement: {y: 200}, bounds: {width: 50, height: 60}},
  ]);
  assert.equal(core.elementValues('I1').value.text, '');
  assert.equal(core.elementValues('I1').status.visible, false);
  assert.equal(core.elementValues('E1').fill.frame.heightFraction, 0);
  assert.equal(core.elementValues('E1').value.text, 'zero');
  assert.equal(core.object('I1').x, 300);
  assert.equal(core.object('I1').y, 200);
  assert.equal(core.object('I1').width, 50);
  assert.deepEqual(changes[1].geometryIds, new Set(['I1', 'R1', 'E1']));
  assert.equal(changes[1].ids.length, new Set(changes[1].ids).size);
  assert.deepEqual(changes[1].keys.get('I1'), ['status', 'value']);
  assert.equal(core.revision, 2);
});

test('rejected final rows preserve every state category, revision and notifications', () => {
  const invalidRows = [
    null, {}, {objectId: 'missing', elements:{update: []}}, {objectId: 'I1', id: 'renamed'},
    {objectId: 'I1', elements:{update: [{id:"fill",frame:{heightFraction:undefined}}]}}, {objectId: 'I1', elements:{update: [{id:"fill",frame:{heightFraction:Infinity}}]}},
    {objectId: 'I1', inputs: []}, {objectId: 'I1', visible: 0},
    {objectId: 'I1', placement: {scaleX: 2}}, {objectId: 'I1', placement: {x: NaN}},
    {objectId: 'I1', bounds: {width: 1}}, {objectId: 'I1', bounds: {width: 1, height: 0}},
    {objectId: 'I1', bounds: {width: 1, height: 1, x: 0}},
    {objectId: 'G1.0.0', placement: {x: 1}}, {objectId: 'I1', animate: 'false'},
  ];
  for (const invalid of invalidRows) {
    const core = small(), original = core.object('I1'), changes = [];
    core.subscribe(change => changes.push(change));
    assert.throws(() => core.objects.updateMany([
      {objectId: 'I1', elements:{update: [{id:"fill",frame:{heightFraction:.9}}]}, visible: false, placement: {x: 300}, bounds: {width: 60, height: 70}},
      invalid,
    ]));
    assert.deepEqual(core.object('I1'), original);
    assert.equal(core.elementValues('I1').fill.frame.heightFraction, 0);
    assert.equal(core.visible('I1'), true);
    assert.equal(core.revision, 0);
    assert.deepEqual(changes, []);
  }
  const core = small();
  assert.throws(() => core.objects.updateMany(['I1', 'missing'], {elements:{update: [{id:"fill",frame:{heightFraction:1}}]}}));
  assert.equal(core.elementValues('I1').fill.frame.heightFraction, 0);
  for (const patch of [null, [], {objectId: 'I1'}, {geometry: {}}, {inputs:{removed:NaN}},
    {visible: 1}, {placement: {x: Infinity}}, {bounds: {width: 1}}]) {
    assert.throws(() => core.objects.updateMany([], patch));
  }
  assert.throws(() => core.objects.updateMany('I1', {}));
});

test('immediate writes apply per element ID in batch order, including an unchanged target', () => {
  const core = small(), changes = [];
  core.subscribe(change => changes.push(change));
  core.objects.update('I1', {elements:{update: [{id:"fill",frame:{heightFraction:.5}}]}});
  core.objects.updateMany([
    {objectId: 'I1', elements:{update: [{id:"fill",frame:{heightFraction:.5}},{id:"status",alpha:.6}]}, animate: false},
    {objectId: 'I1', elements:{update: [{id:"status",alpha:.8}]}},
    {objectId: 'E1', elements:{update: [{id:"fill",frame:{heightFraction:.4}}]}},
  ]);
  assert.deepEqual(changes[1].keys, new Map([['I1', ['fill','status']], ['E1', ['fill']]]));
  assert.deepEqual(changes[1].heightActions, new Map([['I1', new Map([['fill', false]])], ['E1', 'fill']]));
  core.objects.update('I1', {elements:{update: [{id:"fill",frame:{heightFraction:.5}}]}});
  assert.deepEqual(changes[2].ids, []);
  assert.deepEqual(changes[2].heightActions, new Map([['I1', 'fill']]));
});

test('single height actions expand only when an owner has multiple or immediate actions', () => {
  const core = small(), changes = [];
  core.subscribe(change => changes.push(change));
  const height = (id, heightFraction) => ({id, frame: {heightFraction}});
  core.objects.updateMany(['I1', 'E1', 'I1'], {elements: {update: [height('fill', .4)]}});
  assert.deepEqual(changes[0].heightActions, new Map([['I1', 'fill'], ['E1', 'fill']]));
  core.objects.updateMany([
    {objectId: 'I1', elements: {update: [height('fill', .4)]}},
    {objectId: 'E1', elements: {update: [height('fill', .2)]}},
    {objectId: 'I1', animate: false, elements: {update: [height('fill', .4), height('frame', .5)]}},
    {objectId: 'I1', elements: {update: [height('fill', .4), {id: 'frame', alpha: .5}]}},
  ]);
  assert.deepEqual(changes[1].heightActions, new Map([['I1', new Map([['fill', true], ['frame', false]])], ['E1', 'fill']]));
  assert.deepEqual(changes[1].keys, new Map([['I1', ['frame']], ['E1', ['fill']]]));
});

test('same-height writes retain their policy in a batch with unrelated geometry or visibility', () => {
  const core = small(), changes = [];
  core.subscribe(change => changes.push(change));
  const height = {objectId: 'I1', elements: {update: [{id: 'fill', frame: {heightFraction: 0}}]}};
  core.objects.updateMany([height, {objectId: 'E1', placement: {x: 300}}]);
  core.objects.updateMany([height, {objectId: 'E1', visible: false}]);
  for (const [index, reason] of ['placement', 'visibility'].entries()) {
    assert.equal(changes[index].reason, reason);
    assert.ok(!changes[index].ids.includes('I1'));
    assert.deepEqual(changes[index].heightActions, new Map([['I1', 'fill']]));
  }
});

test('actual categories control event reasons and no-op element revisions remain observable', () => {
  const core = small(), changes = [];
  core.subscribe(change => changes.push(change));
  core.objects.update('I1', {elements:{update: [{id:"fill",frame:{heightFraction:.5}}]}});
  core.objects.update('I1', {placement: {x: 300}});
  core.objects.update('I1', {elements:{update: []}, visible: false});
  core.objects.updateMany([{objectId: 'I1', placement: {x: 400}}, {objectId: 'E1', placement: {x: 500}}]);
  assert.deepEqual(changes.map(change => change.reason), ['values', 'placement', 'visibility', 'placement']);
  assert.deepEqual(changes[3].ids, ['I1', 'R1', 'E1']);
  core.objects.update('I1', {visible: false, placement: {x: 400}});
  core.objects.updateMany([{objectId: 'I1', placement: {x: 100}}, {objectId: 'I1', placement: {x: 400}}]);
  core.objects.update('I1', {});
  assert.equal(core.revision, 4);
  core.objects.update('I1', {elements:{update: [{id:"fill",frame:{heightFraction:.5}}]}});
  core.objects.updateMany([]);
  assert.equal(core.revision, 6);
  assert.deepEqual(changes.slice(4).map(({reason, ids, keys}) => ({reason, ids, keys})),
    Array.from({length: 2}, () => ({reason: 'values', ids: [], keys: new Map()})));
});

test('moving an owner with identical supplied elements retains the signal to consume its queued values', () => {
  const core = small(), changes = [];
  core.subscribe(change => changes.push(change));
  core.objects.update('I1', {elements:{update: [{id:"value",text:'pending'}]}});
  core.objects.update('I1', {elements:{update: [{id:"value",text:'pending'}]}, placement: {x: 300}});
  assert.deepEqual(changes[1], {reason: 'objects', revision: 2, ids: ['I1', 'R1'],
    keys: new Map([['I1', []]]), geometryIds: new Set(['I1', 'R1'])});
  core.objects.update('I1', {elements:{update: [{id:"value",text:'pending'}]}, placement: {x: 300}});
  assert.deepEqual(changes[2], {reason: 'values', revision: 3, ids: [], keys: new Map()});
});

test('tree occurrences share logical elements and visibility, and notifications cannot mutate projection IDs', () => {
  const doc = fixture('storage-v1');
  doc.structure.push({kind: 'connection', id: 'second', links: [{source: 'matrix.0.2', target: 'matrix.1.2'}]});
  doc.appearance.treeView.roots.push('second');
  const core = createDocumentCore(doc, 'treeView');
  const copies = core.sequence().filter(entry => entry.type === 'object' && core.selectionId(entry.id) === 'matrix.0.2').map(entry => entry.id);
  assert.equal(copies.length, 2);
  const changes = [];
  const stop = core.subscribe(change => {
    changes.push(structuredClone(change));
    change.ids.length = 0;
    change.keys?.clear();
    change.visibilityIds?.clear();
  });
  core.objects.update('matrix.0.2', {elements:{update: [{id:'name',text:'7'}]},visible:false});
  for (const id of copies) {
    assert.equal(core.elementValues(id).name.text, '7');
    assert.equal(core.visible(id), false);
    assert.deepEqual(changes[0].keys.get(id), ['name']);
  }
  stop();
  core.objects.update('matrix.0.2', {visible: true});
  for (const id of copies) assert.equal(core.visible(id), true);
  const alias = copies.find(id => id !== 'matrix.0.2');
  const revision = core.revision;
  assert.throws(() => core.objects.updateMany(['matrix.0.2', alias], {visible: false}), /UNKNOWN_OBJECT/);
  assert.equal(core.revision, revision);
  for (const id of copies) assert.equal(core.visible(id), true);
  assert.throws(() => core.objects.update('hub', {elements:{update: [{id:'name',text:'9'}]},placement:{x:1}}), /VIEW_PLACEMENT_UNSUPPORTED/);
  assert.equal(core.elementValues('hub').name.text, 'HUB');
});

test('subscribers receive independent containers while nested writes retain FIFO and error semantics', () => {
  const core = small(), changes = [], failure = new Error('listener');
  core.subscribe(change => {
    if (change.revision !== 1) return;
    core.objects.update('E1', {elements:{update: [{id:"fill",frame:{heightFraction:0}}]}});
    change.ids.length = 0;
    change.keys.get('I1').length = 0;
    change.keys.clear();
    change.geometryIds.clear();
    change.visibilityIds.clear();
    change.reason = 'mutated';
    throw failure;
  });
  core.subscribe(change => changes.push(change));
  assert.throws(() => core.objects.update('I1', {elements:{update: [{id:"fill",frame:{heightFraction:1}}]}, placement: {x: 300}, visible: false}), error => error === failure);
  assert.deepEqual(changes.map(change => [change.reason, change.revision]), [['objects', 1], ['values', 2]]);
  assert.deepEqual(changes[0].ids, ['I1', 'R1']);
  assert.deepEqual(changes[0].keys.get('I1'), ['fill']);
  assert.deepEqual(changes[0].geometryIds, new Set(['I1', 'R1']));
  assert.deepEqual(changes[0].visibilityIds, new Set(['I1']));
  assert.equal(core.elementValues('I1').fill.frame.heightFraction, 1);
  core.subscribe(function () { assert.equal(this, undefined); });
  core.objects.update('E1', {elements:{update: [{id:"fill",frame:{heightFraction:1}}]}});
});

test('stored geometry restrictions and disposal apply to single and batched objects updates', () => {
  const core = createDocumentCore(fixture('storage-v1'));
  const original = core.object('hub');
  const matrix = core.structure.get('matrix');
  assert.throws(() => core.objects.update('matrix', {bounds: {width: 1, height: 1}}));
  assert.throws(() => core.objects.updateMany(['matrix', 'matrix.0.0'], {placement: {x: 1}}));
  assert.deepEqual(core.structure.get('matrix'), matrix);
  for (const id of ['matrix.0.0', 'branch', 'route']) {
    assert.throws(() => core.objects.update(id, {placement: {x: 1}}));
    assert.throws(() => core.objects.updateMany(['hub', id], {placement: {x: 1}}));
    assert.deepEqual(core.object('hub'), original);
    assert.equal(core.revision, 0);
  }
  core.objects.update('hub', {placement: {x: 300}, bounds: {width: 60, height: 70}});
  assert.equal(core.structure.get('hub').placement.x, 300);
  assert.deepEqual(core.structure.get('hub').bounds, {width: 60, height: 70});
  core.dispose();
  assert.throws(() => core.objects.update('hub', {}), /DISPOSED/);
  assert.throws(() => core.objects.updateMany([]), /DISPOSED/);
});

test('standalone objects move and resize through the same atomic object update API', () => {
  const doc = fixture('storage-v1'), authored = structuredClone(doc);
  const core = createDocumentCore(doc), changes = [];
  const original = core.object('note');
  core.subscribe(change => changes.push(change));
  core.objects.update('note', {placement: {x: 100, angle: 45}});
  assert.deepEqual(core.object('note'), {...original, x: 100, angle: 45,placement:{...original.placement,x:100,angle:45}});
  assert.equal(core.structure.get('note').kind, 'object');
  assert.deepEqual(changes[0], {reason: 'placement', revision: 1, ids: ['note']});
  core.objects.updateMany([
    {objectId: 'note', placement: {x: 200}},
    {objectId: 'note', placement: {y: 300}},
  ]);
  const moved = core.object('note'), hub = core.object('hub');
  assert.deepEqual(moved, {...original, x: 200, y: 300, angle: 45,placement:{x:200,y:300,angle:45}});
  for (const change of [
    () => core.objects.update('note', {placement: {x: 1}, bounds: {width: 0, height: 30}}),
    () => core.objects.updateMany(['hub', 'note'], {bounds: {width: 0, height: 30}}),
    () => core.objects.updateMany([{objectId: 'hub', visible: false, elements:{update: [{id:"value",text:'pending'}]}},
      {objectId: 'note', bounds: {width: 0, height: 30}}]),
    () => core.objects.updateMany(['note', 'missing'], {placement: {x: 1}}),
  ]) {
    assert.throws(change);
    assert.deepEqual(core.object('note'), moved);
    assert.deepEqual(core.object('hub'), hub);
    assert.equal(core.elementValues('hub').name.text, 'HUB');
    assert.equal(core.visible('hub'), true);
    assert.equal(core.revision, 2);
    assert.equal(changes.length, 2);
  }
  core.objects.update('note',{bounds:{width:20,height:30}});
  assert.deepEqual(core.structure.get('note').bounds,{width:20,height:30});
  const tree = createDocumentCore(doc, 'treeView'), treeInv = tree.object('hub');
  assert.throws(() => tree.objects.updateMany(['hub', 'matrix.0.0'], {placement: {x: 1}}), /VIEW_PLACEMENT_UNSUPPORTED/);
  assert.deepEqual(tree.object('hub'), treeInv);
  assert.equal(tree.revision, 0);
  assert.deepEqual(doc, authored);
});
