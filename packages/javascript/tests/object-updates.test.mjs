import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createDocumentCore} from '../src/core.mjs';

const fixture = name => JSON.parse(readFileSync(new URL(`../examples/${name}.json`, import.meta.url)));
const small = () => {
  return createDocumentCore(fixture('small'));
};

test('object updates atomically publish all fields and independently invalidate the same object', () => {
  const core = small(), changes = [];
  core.subscribe(change => {
    changes.push(change);
    assert.equal(core.values('I1').level, .5);
    assert.equal(core.visible('I1'), false);
    assert.equal(core.structure.get('I1').placement.x, 300);
    assert.equal(core.structure.get('I1').bounds.width, 60);
  });
  const patch = {inputs: {level: .5}, visible: false, placement: {x: 300}, bounds: {width: 60, height: 70}};
  core.objects.update('I1', patch);
  assert.deepEqual(changes, [{reason: 'objects', revision: 1, ids: ['I1', 'R1'],
    keys: new Map([['I1', ['level']]]), geometryIds: new Set(['I1', 'R1']), visibilityIds: new Set(['I1'])}]);
  patch.inputs.level = 1;
  patch.placement.x = -1;
  patch.bounds.width = 1;
  assert.equal(core.values('I1').level, .5);
  assert.equal(core.object('I1').x, 300);
  assert.equal(core.object('I1').width, 60);
});

test('ID and row batches merge repeated nested patches in order and notify unique affected IDs', () => {
  const core = small(), changes = [];
  core.subscribe(change => changes.push(change));
  core.objects.updateMany(['I1', 'E1', 'I1'], {inputs: {level: 0, label: 'zero'}});
  assert.deepEqual(changes[0].ids, ['I1', 'E1']);
  core.objects.updateMany([
    {objectId: 'I1', inputs: {level: .8, flag: false}, placement: {x: 300}, bounds: {width: 30, height: 40}},
    {objectId: 'E1', placement: {x: 600}},
    {objectId: 'I1', inputs: {level: null, label: ''}, placement: {y: 200}, bounds: {width: 50, height: 60}},
  ]);
  assert.deepEqual(core.values('I1'), {label: '', flag: false});
  assert.deepEqual(core.values('E1'), {level: 0, label: 'zero'});
  assert.equal(core.object('I1').x, 300);
  assert.equal(core.object('I1').y, 200);
  assert.equal(core.object('I1').width, 50);
  assert.deepEqual(changes[1].geometryIds, new Set(['I1', 'R1', 'E1']));
  assert.equal(changes[1].ids.length, new Set(changes[1].ids).size);
  assert.deepEqual(changes[1].keys.get('I1'), ['level', 'flag', 'label']);
  assert.equal(core.revision, 2);
});

test('rejected final rows preserve every state category, revision and notifications', () => {
  const invalidRows = [
    null, {}, {objectId: 'missing', inputs: {}}, {objectId: 'I1', id: 'renamed'},
    {objectId: 'I1', inputs: {level: undefined}}, {objectId: 'I1', inputs: {level: Infinity}},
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
      {objectId: 'I1', inputs: {level: .9}, visible: false, placement: {x: 300}, bounds: {width: 60, height: 70}},
      invalid,
    ]));
    assert.deepEqual(core.object('I1'), original);
    assert.deepEqual(core.values('I1'), {});
    assert.equal(core.visible('I1'), true);
    assert.equal(core.revision, 0);
    assert.deepEqual(changes, []);
  }
  const core = small();
  assert.throws(() => core.objects.updateMany(['I1', 'missing'], {inputs: {level: 1}}));
  assert.deepEqual(core.values('I1'), {});
  for (const patch of [null, [], {objectId: 'I1'}, {geometry: {}}, {inputs: {level: NaN}},
    {visible: 1}, {placement: {x: Infinity}}, {bounds: {width: 1}}]) {
    assert.throws(() => core.objects.updateMany([], patch));
  }
  assert.throws(() => core.objects.updateMany('I1', {}));
});

test('immediate writes apply per input key in batch order, including an unchanged target', () => {
  const core = small(), changes = [];
  core.subscribe(change => changes.push(change));
  core.objects.update('I1', {inputs: {level: .5}});
  core.objects.updateMany([
    {objectId: 'I1', inputs: {level: .5, alternate: .6}, animate: false},
    {objectId: 'I1', inputs: {alternate: .8}},
    {objectId: 'E1', inputs: {level: .4}},
  ]);
  assert.deepEqual(changes[1].keys, new Map([['I1', ['level', 'alternate']], ['E1', ['level']]]));
  assert.deepEqual(changes[1].immediate, new Map([['I1', new Set(['level'])]]));
  core.objects.update('I1', {inputs: {level: .7}});
  assert.equal(changes[2].immediate, undefined);
});

test('actual categories control event reasons and no-op input revisions remain observable', () => {
  const core = small(), changes = [];
  core.subscribe(change => changes.push(change));
  core.objects.update('I1', {inputs: {level: .5}});
  core.objects.update('I1', {placement: {x: 300}});
  core.objects.update('I1', {inputs: {}, visible: false});
  core.objects.updateMany([{objectId: 'I1', placement: {x: 400}}, {objectId: 'E1', placement: {x: 500}}]);
  assert.deepEqual(changes.map(change => change.reason), ['values', 'placement', 'visibility', 'placement']);
  assert.deepEqual(changes[3].ids, ['I1', 'R1', 'E1']);
  core.objects.update('I1', {visible: false, placement: {x: 400}});
  core.objects.updateMany([{objectId: 'I1', placement: {x: 100}}, {objectId: 'I1', placement: {x: 400}}]);
  core.objects.update('I1', {});
  assert.equal(core.revision, 4);
  core.objects.update('I1', {inputs: {level: .5}});
  core.objects.updateMany([]);
  assert.equal(core.revision, 6);
  assert.deepEqual(changes.slice(4).map(({reason, ids, keys}) => ({reason, ids, keys})),
    Array.from({length: 2}, () => ({reason: 'values', ids: [], keys: new Map()})));
});

test('moving an owner with identical supplied inputs retains the signal to consume its queued values', () => {
  const core = small(), changes = [];
  core.subscribe(change => changes.push(change));
  core.objects.update('I1', {inputs: {title: 'pending'}});
  core.objects.update('I1', {inputs: {title: 'pending'}, placement: {x: 300}});
  assert.deepEqual(changes[1], {reason: 'objects', revision: 2, ids: ['I1', 'R1'],
    keys: new Map([['I1', []]]), geometryIds: new Set(['I1', 'R1'])});
  core.objects.update('I1', {inputs: {title: 'pending'}, placement: {x: 300}});
  assert.deepEqual(changes[2], {reason: 'values', revision: 3, ids: [], keys: new Map()});
});

test('tree occurrences share logical inputs and visibility, and notifications cannot mutate projection IDs', () => {
  const doc = fixture('storage-v1');
  doc.structure.push({kind: 'connection', id: 'second', links: [{source: 'roof.0.2', target: 'roof.1.2'}]});
  doc.appearance.treeView.roots.push('second');
  const core = createDocumentCore(doc, 'treeView');
  const copies = core.sequence().filter(entry => entry.type === 'object' && core.selectionId(entry.id) === 'roof.0.2').map(entry => entry.id);
  assert.equal(copies.length, 2);
  const changes = [];
  const stop = core.subscribe(change => {
    changes.push(structuredClone(change));
    change.ids.length = 0;
    change.keys?.clear();
    change.visibilityIds?.clear();
  });
  core.objects.update('roof.0.2', {inputs: {power: 7}, visible: false});
  for (const id of copies) {
    assert.deepEqual(core.values(id), {power: 7});
    assert.equal(core.visible(id), false);
    assert.deepEqual(changes[0].keys.get(id), ['power']);
  }
  stop();
  core.objects.update('roof.0.2', {visible: true});
  for (const id of copies) assert.equal(core.visible(id), true);
  const alias = copies.find(id => id !== 'roof.0.2');
  const revision = core.revision;
  assert.throws(() => core.objects.updateMany(['roof.0.2', alias], {visible: false}), /UNKNOWN_OBJECT/);
  assert.equal(core.revision, revision);
  for (const id of copies) assert.equal(core.visible(id), true);
  assert.throws(() => core.objects.update('inv', {inputs: {power: 9}, placement: {x: 1}}), /VIEW_PLACEMENT_UNSUPPORTED/);
  assert.deepEqual(core.values('inv'), {});
});

test('subscribers receive independent containers while nested writes retain FIFO and error semantics', () => {
  const core = small(), changes = [], failure = new Error('listener');
  core.subscribe(change => {
    if (change.revision !== 1) return;
    core.objects.update('E1', {inputs: {level: 0}});
    change.ids.length = 0;
    change.keys.get('I1').length = 0;
    change.keys.clear();
    change.geometryIds.clear();
    change.visibilityIds.clear();
    change.reason = 'mutated';
    throw failure;
  });
  core.subscribe(change => changes.push(change));
  assert.throws(() => core.objects.update('I1', {inputs: {level: 1}, placement: {x: 300}, visible: false}), error => error === failure);
  assert.deepEqual(changes.map(change => [change.reason, change.revision]), [['objects', 1], ['values', 2]]);
  assert.deepEqual(changes[0].ids, ['I1', 'R1']);
  assert.deepEqual(changes[0].keys.get('I1'), ['level']);
  assert.deepEqual(changes[0].geometryIds, new Set(['I1', 'R1']));
  assert.deepEqual(changes[0].visibilityIds, new Set(['I1']));
  assert.equal(core.values('I1').level, 1);
  core.subscribe(function () { assert.equal(this, undefined); });
  core.objects.update('E1', {inputs: {level: 1}});
});

test('stored geometry restrictions and disposal apply to single and batched objects updates', () => {
  const core = createDocumentCore(fixture('storage-v1'));
  const original = core.object('inv');
  for (const id of ['roof', 'roof.0.0', 'mppt', 'string']) {
    assert.throws(() => core.objects.update(id, {placement: {x: 1}}));
    assert.throws(() => core.objects.updateMany(['inv', id], {placement: {x: 1}}));
    assert.deepEqual(core.object('inv'), original);
    assert.equal(core.revision, 0);
  }
  core.objects.update('inv', {placement: {x: 300}, bounds: {width: 60, height: 70}});
  assert.equal(core.structure.get('inv').placement.x, 300);
  assert.deepEqual(core.structure.get('inv').bounds, {width: 60, height: 70});
  core.dispose();
  assert.throws(() => core.objects.update('inv', {}), /DISPOSED/);
  assert.throws(() => core.objects.updateMany([]), /DISPOSED/);
});

test('positioned layout decorations move through objects updates while resizing rejects the whole batch', () => {
  const doc = fixture('storage-v1'), authored = structuredClone(doc);
  const core = createDocumentCore(doc), changes = [];
  const original = core.object('note');
  core.subscribe(change => changes.push(change));
  core.objects.update('note', {placement: {x: 100, angle: 45}});
  assert.deepEqual(core.object('note'), {...original, x: 100, angle: 45});
  assert.equal(core.structure.get('note'), undefined);
  assert.deepEqual(changes[0], {reason: 'placement', revision: 1, ids: ['note']});
  core.objects.updateMany([
    {objectId: 'note', placement: {x: 200}},
    {objectId: 'note', placement: {y: 300}},
  ]);
  const moved = core.object('note'), inv = core.object('inv');
  assert.deepEqual(moved, {...original, x: 200, y: 300, angle: 45});
  for (const change of [
    () => core.objects.update('note', {placement: {x: 1}, bounds: {width: 20, height: 30}}),
    () => core.objects.updateMany(['inv', 'note'], {bounds: {width: 20, height: 30}}),
    () => core.objects.updateMany([{objectId: 'inv', visible: false, inputs: {label: 'pending'}},
      {objectId: 'note', bounds: {width: 20, height: 30}}]),
    () => core.objects.updateMany(['note', 'missing'], {placement: {x: 1}}),
  ]) {
    assert.throws(change);
    assert.deepEqual(core.object('note'), moved);
    assert.deepEqual(core.object('inv'), inv);
    assert.deepEqual(core.values('inv'), {});
    assert.equal(core.visible('inv'), true);
    assert.equal(core.revision, 2);
    assert.equal(changes.length, 2);
  }
  const tree = createDocumentCore(doc, 'treeView'), treeInv = tree.object('inv');
  assert.throws(() => tree.objects.updateMany(['inv', 'roof.0.0'], {placement: {x: 1}}), /VIEW_PLACEMENT_UNSUPPORTED/);
  assert.deepEqual(tree.object('inv'), treeInv);
  assert.equal(tree.revision, 0);
  assert.deepEqual(doc, authored);
});
