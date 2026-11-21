import test from 'node:test';
import assert from 'node:assert/strict';
import {createDocumentCore} from '../src/core.mjs';
import {contains, transformPoint} from '../src/structure.mjs';
import {containsElement, layout, projectElement} from '../src/element-geometry.mjs';

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} differs from ${expected}`);
}

for (const angle of [45, 135]) {
  for (const scaleX of [1, -1]) {
    test(`readable text and images keep their authored center at ${angle} degrees, scaleX ${scaleX}`, () => {
      const object = {x: 30, y: 40, angle, width: 80, height: 100, scaleX, scaleY: 1};
      const box = {x: 7, y: 9, width: 36, height: 18};
      const follow = projectElement(object, {kind: 'text', orientation: 'follow'}, box);
      const readable = projectElement(object, {kind: 'text', orientation: 'readable'}, box);
      close(follow.x, readable.x);
      close(follow.y, readable.y);
      const radians = angle * Math.PI / 180 + readable.angle;
      assert.ok(Math.cos(radians) > 0);
      close(readable.width, 36);
      close(readable.height, 18);
      close(Math.abs(follow.width), 36);
      assert.equal(Math.sign(follow.width), scaleX);
      const center = transformPoint(object, 25, 18);
      for (const kind of ['text', 'image']) {
        const definition = {kind, orientation: 'readable', frame: {heightFraction: 1}};
        assert.deepEqual(projectElement(object, definition, box), readable);
        assert.ok(containsElement(object, definition, box, center.x, center.y));
      }
    });

    test(`readable bar preserves bottom anchor at ${angle} degrees, scaleX ${scaleX}`, () => {
      const object = {x: 30, y: 40, angle, width: 80, height: 100, scaleX, scaleY: 1};
      const definition = {kind: 'rect', orientation: 'readable', frame: {inset: 10, anchor: 'bottom', heightFraction: {input: 'level'}}};
      const box = layout(definition.frame, object, {level: .25});
      const projection = projectElement(object, definition, box);
      const direction = Math.cos(projection.angle);
      close(projection.x, 40 * scaleX);
      close((projection.y - 50) * direction, 30);
      close(projection.height, 20);
      close(box.height, 20);
      close(layout(definition.frame, object, {level: .5}).height, 40);
      close(layout(definition.frame, object, {level: .25}).height, 20);
    });
  }
}

test('reflected structural bounds and extended element hit retain the owner ID', () => {
  const structure = [{kind: 'object', id: 'panel', placement: {x: 100, y: 100, angle: 135, scaleX: -1}, bounds: {width: 20, height: 30}}];
  const appearance = {definitions: {panel: {elements: [
    {id: 'body', kind: 'rect', fill: '#2563eb'},
    {id: 'name', kind: 'text', text: 'label', orientation: 'readable', extendHitArea: true,
      font: {size:'contain'}, frame: {x: 50, width: 40, height: 20, heightFraction: {input: 'labelHeight'}}},
  ]}}, layoutView: {scene: [{ref: 'panel', definition: 'panel'}]}};
  const core = createDocumentCore({schemaVersion: 1, structure, appearance});
  try {
    const object = core.object('panel');
    const inside = transformPoint(object, 10, 15);
    assert.ok(contains(object, inside.x, inside.y));
    assert.equal(core.hit(inside.x, inside.y), 'panel');
    const outside = transformPoint(object, 60, 15);
    assert.ok(!contains(object, outside.x, outside.y));
    assert.equal(core.hit(outside.x, outside.y), null);
    for (const labelHeight of [1, .5]) {
      core.objects.update('panel', {inputs: {labelHeight}});
      assert.equal(core.hit(outside.x, outside.y), 'panel');
    }
    core.objects.update('panel', {visible: false});
    assert.equal(core.hit(outside.x, outside.y), null);
    assert.equal(core.object('panel').width, 20);
  } finally {
    core.dispose();
  }
});

test('missing and cleared bar values leave the body and name independently available', () => {
  const object = {width: 30, height: 80};
  const frame = {heightFraction: {input: 'level'}, anchor: 'bottom'};
  assert.equal(layout(frame, object).height, 0);
  assert.equal(layout(frame, object, {level: 0}).height, 0);
  assert.equal(layout(frame, object, {level: .5}).height, 40);
  assert.equal(layout({}, object).height, 80);
});

test('public object reads detach nested attributes and placement from live geometry', () => {
  const document = {schemaVersion: 1, structure: [{kind: 'object', id: 'P',
    placement: {x: 20, y: 30}, bounds: {width: 40, height: 50}, attributes: {model: {label: 'original'}}}],
    appearance: {definitions: {panel: {elements: [{id: 'body', kind: 'rect', fill: '#2563eb'}]}},
      layoutView: {scene: [{ref: 'P', definition: 'panel'}]}}};
  const core = createDocumentCore(document);
  try {
    const snapshot = core.object('P');
    snapshot.attributes.model.label = 'changed';
    snapshot.placement.x = 999;
    snapshot.bounds.width = 999;
    assert.equal(core.object('P').attributes.model.label, 'original');
    assert.equal(core.object('P').placement.x, 20);
    assert.equal(core.object('P').width, 40);
    assert.equal(core.hit(30,40), 'P');
  } finally {
    core.dispose();
  }
});
