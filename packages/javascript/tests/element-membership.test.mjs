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
