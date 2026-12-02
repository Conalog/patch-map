import test from 'node:test';
import assert from 'node:assert/strict';
import {createDocumentCore} from '../src/core.mjs';

const document = () => ({
  structure: ['left', 'right', 'empty'].map((id, i) => ({id, kind: 'object',
    placement: {x: i * 20, y: 0}, bounds: {width: 20, height: 20}})),
  appearance: {
    palette: {blue: {base: '#0570c0'}},
    definitions: {base: {elements: [{id: 'base', kind: 'rect', fill: '#ffffff'}]}},
    layoutView: {scene: [
      {ref: 'left', definition: 'base'}, {ref: 'right', definition: 'base'},
      {ref: 'empty', elements: [], visible: false},
    ]},
  },
});

test('element additions append per object and establish an independent reset baseline', () => {
  const input = document();
  const core = createDocumentCore(input);
  const changes = [];
  core.subscribe(change => changes.push(change));
  const bar = {id: 'bar', kind: 'rect', fill: {token: 'blue.base'}, frame: {heightFraction: .2, inset: 3}};
  core.objects.updateMany(['left', 'empty'], {elements: {add: [bar]}});
  assert.deepEqual(changes[0].ids, ['left', 'empty']);
  assert.deepEqual(core.objects.get('left').appearance.elements.map(({id}) => id), ['base', 'bar']);
  assert.deepEqual(core.objects.get('right').appearance.elements.map(({id}) => id), ['base']);
  assert.equal(core.objects.get('empty').appearance.visible, false);
  assert.equal(core.elementValues('empty').bar.frame.heightFraction, .2);
  bar.frame.heightFraction = 1;
  core.objects.update('left', {elements: {update: [{id: 'bar', fill: '#ff0000', frame: {heightFraction: .9}}]}});
  core.objects.update('left', {elements: {update: [{id: 'bar', fill: null, frame: null}]}});
  const resolved = core.elementValues('left').bar;
  assert.equal(resolved.fill, '#0570c0');
  assert.deepEqual(resolved.frame, {heightFraction: .2, inset: 3});
  assert.deepEqual(input, document());
});

test('rows replace a removed ID in order and roll back on a late invalid row', () => {
  const core = createDocumentCore(document());
  const before = core.objects.get('left');
  const changes = [];
  core.subscribe(change => changes.push(change));
  const rows = [
    {objectId: 'left', placement: {x: 4}, elements: {remove: ['base', 'base', 'absent']}},
    {objectId: 'left', visible: false, elements: {add: [{id: 'base', kind: 'text', text: 'new'}]}},
    {objectId: 'left', elements: {update: [{id: 'base', text: 'updated'}]}},
  ];
  assert.throws(() => core.objects.updateMany([...rows,
    {objectId: 'right', elements: {add: [{id: 'base', kind: 'rect'}]}}]), /DUPLICATE_ELEMENT/);
  assert.throws(() => core.objects.update('left', {elements: {add: [{id: 'base', kind: 'rect'}], remove: ['base']}}),
    /CONFLICTING_ELEMENT_OPERATIONS/);
  assert.throws(() => core.objects.update('left', {elements: [{id: 'base', fill: '#000000'}]}), /use elements.update/);
  assert.deepEqual(core.objects.get('left'), before);
  assert.deepEqual(changes, []);
  assert.equal(core.revision, 0);
  core.objects.updateMany(rows);
  const current = core.objects.get('left');
  assert.equal(current.structure.placement.x, 4);
  assert.equal(current.appearance.visible, false);
  assert.deepEqual(current.appearance.elements, [{id: 'base', kind: 'text', text: 'updated'}]);
  assert.deepEqual(changes[0].ids, ['left']);
  core.objects.update('left', {elements: {remove: ['absent']}});
  assert.deepEqual(changes[1].ids, []);
});

test('moves use staged local IDs and preserve values, reset baselines, and shared definitions', () => {
  const input = document();
  const core = createDocumentCore(input);
  const changes = [];
  core.subscribe(change => changes.push(change));
  const order = () => core.objects.get('left').appearance.elements.map(({id}) => id);
  core.objects.update('left', {elements: {
    add: [{id: 'a', kind: 'rect', fill: '#ff0000'}, {id: 'b', kind: 'rect'}],
    update: [{id: 'base', fill: '#0000ff'}],
    move: [{id: 'a', before: 'b'}, {id: 'b', after: 'base'}, {id: 'a', after: 'base'}],
  }});
  assert.deepEqual(order(), ['base', 'a', 'b']);
  core.objects.updateMany([
    {objectId: 'left', elements: {move: [{id: 'a', after: 'base'}, {id: 'b', after: 'base'}]}},
    {objectId: 'left', elements: {update: [{id: 'a', fill: '#00ff00'}], move: [{id: 'a', before: 'base'}]}},
  ]);
  assert.deepEqual(order(), ['a', 'base', 'b']);
  assert.deepEqual(changes.map(change => change.ids), [['left'], ['left']]);
  assert.equal(core.elementValues('left').a.fill, '#00ff00');
  core.objects.update('left', {elements: {update: [{id: 'a', fill: null}, {id: 'base', fill: null}]}});
  assert.equal(core.elementValues('left').a.fill, '#ff0000');
  assert.equal(core.elementValues('left').base.fill, '#ffffff');
  assert.deepEqual(core.objects.get('right').appearance.elements, input.appearance.definitions.base.elements);
  assert.deepEqual(input, document());

  core.objects.update('left', {elements: {move: [{id: 'a', after: 'b'}, {id: 'a', before: 'base'}]}});
  assert.deepEqual(order(), ['a', 'base', 'b']);
  assert.deepEqual(changes.at(-1).ids, []);
  assert.equal(changes.at(-1).membershipIds, undefined);
  core.objects.updateMany([
    {objectId: 'left', elements: {remove: ['a']}},
    {objectId: 'left', elements: {add: [{id: 'a', kind: 'text', text: 'new'}], move: [{id: 'a', before: 'base'}]}},
  ]);
  assert.deepEqual(order(), ['a', 'base', 'b']);
  assert.deepEqual(core.elementValues('left').a, {id: 'a', kind: 'text', text: 'new'});
  assert.deepEqual(changes.at(-1).ids, ['left']);
});

test('invalid moves roll back both updateMany overloads', () => {
  const core = createDocumentCore(document());
  core.objects.update('left', {elements: {add: [{id: 'a', kind: 'rect'}]}});
  const before = core.objects.get('left');
  const changes = [];
  core.subscribe(change => changes.push(change));
  const move = {id: 'base', after: 'a'};
  assert.throws(() => core.objects.updateMany(['left', 'right'], {elements: {move: [move]}}), /UNKNOWN_ELEMENT:a/);
  assert.throws(() => core.objects.updateMany([
    {objectId: 'left', bounds: {width: 30, height: 30}, elements: {move: [{id: 'a', before: 'base'}]}},
    {objectId: 'left', elements: {remove: ['a'], move: [move]}},
  ]), /UNKNOWN_ELEMENT:a/);
  assert.throws(() => core.objects.updateMany([
    {objectId: 'left', elements: {move: [{id: 'base', before: 'future'}]}},
    {objectId: 'left', elements: {add: [{id: 'future', kind: 'rect'}]}},
  ]), /UNKNOWN_ELEMENT:future/);
  for (const invalid of [null, {id: 'base'}, {id: 'base', after: ''}, {id: 'base', before: 'base'},
    {id: 'base', before: 'a', after: 'a'}, {id: 'base', before: 'a', to: 'front'}]) {
    assert.throws(() => core.objects.update('left', {elements: {move: [invalid]}}), /INVALID_ELEMENT_MOVE/);
  }
  assert.deepEqual(core.objects.get('left'), before);
  assert.equal(core.revision, 1);
  assert.deepEqual(changes, []);

  core.objects.updateMany([
    {objectId: 'left', elements: {add: [{id: 'future', kind: 'rect'}]}},
    {objectId: 'left', elements: {move: [{id: 'future', before: 'base'}]}},
  ]);
  assert.deepEqual(core.objects.get('left').appearance.elements.map(({id}) => id), ['future', 'base', 'a']);
});
