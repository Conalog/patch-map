import assert from 'node:assert/strict';
import test from 'node:test';
import {frameCorners, resizeConstraints, resizeSelection, rotateSelection, selectionFrame} from '../src/editor-transform.mjs';

function object(id, x, y, width, height, angle = 0) {
  return {id, kind: 'object', placement: {x, y, angle}, bounds: {width, height}, frame: {x, y, width, height, angle}};
}

test('a single frame follows object orientation and a group encloses both hulls', () => {
  const rect = object('a', 40, 10, 20, 40, 90);
  const other = object('b', 50, 0, 20, 10);
  assert.deepEqual(selectionFrame([rect]), rect.frame);
  const group = selectionFrame([rect, other]);
  assert.equal(group.angle, 0);
  assert.ok(Math.abs(group.x) < 1e-10);
  assert.equal(group.width, 70);
  assert.ok(Math.abs(group.height - 30) < 1e-10);
  assert.equal(frameCorners(group).length, 4);
});

test('resizing from a side with ratio lock fixes the other side and centers the cross axis', () => {
  const rect = object('a', 10, 20, 20, 10);
  assert.deepEqual(resizeSelection(rect.frame, [rect], ['right', 1, 0], {x: 30, y: 25}, {x: 41, y: 25}, true), [
    {type: 'transform-object', id: 'a', placement: {x: 10, y: 17.25}, bounds: {width: 31, height: 15}},
  ]);
});

test('group resize swaps local dimensions at a quarter turn', () => {
  const first = object('a', 20, 0, 10, 20, 90), second = object('b', 30, 0, 10, 10);
  const targets = [first, second];
  assert.deepEqual(resizeSelection(selectionFrame(targets), targets, ['right', 1, 0],
    {x: 40, y: 5}, {x: 80, y: 5}, false), [
    {type: 'transform-object', id: 'a', placement: {x: 40, y: 0}, bounds: {width: 10, height: 40}},
    {type: 'transform-object', id: 'b', placement: {x: 60, y: 0}, bounds: {width: 20, height: 10}},
  ]);
});

test('Shift rotation snaps the absolute angle across the wrap using the first eligible object', () => {
  const rect = object('a', 10, 20, 20, 10, 7);
  const group = {x: 0, y: 0, width: 40, height: 40, angle: 0};
  const point = deg => ({x: 20 + 30 * Math.cos(deg * Math.PI / 180),
    y: 20 + 30 * Math.sin(deg * Math.PI / 180)});
  const [result] = rotateSelection(group, [rect], point(175), point(-175), true);
  assert.equal(result.placement.angle, 15);
  assert.ok(Math.abs(result.placement.x - (20 - 10 * Math.cos(8 * Math.PI / 180))) < 1e-10);
});

test('automatic axes follow quarter turns and oblique groups keep one exact scale', () => {
  const targets = [object('a', 0, 0, 11, 17, 90), object('b', 20, 0, 10, 20)];
  targets[0].autoX = true;
  const frame = selectionFrame(targets);
  assert.deepEqual(resizeConstraints(frame, targets), {autoX: false, autoY: true, uniform: false});
  targets[0].placement.angle = 33;
  assert.deepEqual(resizeConstraints(frame, targets), {autoX: true, autoY: true, uniform: true});
  targets[0].autoX = false;
  const [{bounds}] = resizeSelection(frame, targets, ['right', 1, 0], {x: 0, y: 0}, {x: 8, y: 0}, false);
  assert.ok(Math.abs(bounds.width / 11 - bounds.height / 17) < 1e-10);
});
