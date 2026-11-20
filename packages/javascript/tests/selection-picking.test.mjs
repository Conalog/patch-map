import test from 'node:test';
import assert from 'node:assert/strict';
import {transformPoint} from '../src/core.mjs';
import {projectElement} from '../src/element-geometry.mjs';
import {createSelectionPicker} from '../src/selection-picking.mjs';

const point = (x, y) => ({x, y});
function node(id, placement = {}, extra = {}) {
  return {selectionId: id, placement: {x: 0, y: 0, width: 10, height: 10, ...placement},
    visible: true, selectable: true, hitElements: null, ...extra};
}
function meshFor(pose, extra = {}) {
  return {visible: true, position: {x: pose.x, y: pose.y}, rotation: {z: pose.angle},
    scale: {x: pose.width, y: -pose.height}, userData: {}, ...extra};
}
function poseCenter(object, pose) {
  const angle = (object.angle ?? 0) * Math.PI / 180;
  return point(object.x + pose.x * Math.cos(angle) - pose.y * Math.sin(angle),
    object.y + pose.x * Math.sin(angle) + pose.y * Math.cos(angle));
}
function around(p, radius = .05) {
  return [point(p.x - radius, p.y - radius), point(p.x + radius, p.y + radius)];
}

test('point, box and sparse stroke honor rotated/reflected owner bounds', () => {
  for (const angle of [45, 135]) for (const scaleX of [-1, 1]) for (const scaleY of [-1, 1]) {
    const target = node('owner', {x: 30, y: 40, width: 20, height: 8, angle, scaleX, scaleY});
    const picker = createSelectionPicker([target], () => 0, 200);
    const center = transformPoint(target.placement, 10, 4);
    const outside = transformPoint(target.placement, 21, 4);
    assert.equal(picker.point(center), 'owner');
    assert.equal(picker.point(outside), null);
    assert.deepEqual(picker.box(...around(center), true), ['owner']);
    assert.deepEqual(picker.box(...around(center), false), []);
    assert.deepEqual(picker.box(point(0, 0), point(100, 100), false), ['owner']);
    const start = transformPoint(target.placement, -20, 4);
    const end = transformPoint(target.placement, 40, 4);
    assert.deepEqual(picker.stroke(start, end, 0, new Set()), ['owner']);
    assert.deepEqual(picker.stroke(end, start, 0, new Set()), ['owner']);
  }
});

test('rotated partial box selection rejects overlap only in the world AABB corner', () => {
  const target = node('diamond', {width: 4, height: 4, angle: 45});
  const picker = createSelectionPicker([target], () => 0, 200);
  assert.deepEqual(picker.box(point(2, .1), point(2.7, .7), true), []);
  assert.deepEqual(picker.stroke(point(2, .1), point(2.7, .7), 0, new Set()), []);
});

test('follow/readable extended elements participate in point, partial/full box and paint', () => {
  for (const angle of [45, 135]) for (const scaleX of [-1, 1]) for (const orientation of ['follow', 'readable']) {
    const target = node('owner', {x: 30, y: 40, angle, scaleX, scaleY: -1});
    const pose = projectElement(target.placement, {orientation}, {x: 30, y: 0, width: 10, height: 8});
    const mesh = meshFor(pose);
    target.hitElements = [{mesh}];
    const picker = createSelectionPicker([target], () => 0, 200);
    const extended = poseCenter(target.placement, pose);
    const body = transformPoint(target.placement, 5, 5);
    assert.equal(picker.point(extended), 'owner');
    assert.deepEqual(picker.box(...around(extended), true), ['owner']);
    assert.deepEqual(picker.stroke(...around(extended), 0, new Set()), ['owner']);
    // A box around only the body cannot fully contain the enabled extension.
    assert.deepEqual(picker.box(...around(body, 8), false), []);
    assert.deepEqual(picker.box(point(-100, -100), point(100, 100), false), ['owner']);
    mesh.visible = false;
    assert.equal(picker.point(extended), null);
    assert.deepEqual(picker.box(...around(extended), true), []);
    assert.deepEqual(picker.stroke(...around(extended), 0, new Set()), []);
    assert.deepEqual(picker.box(...around(body, 8), false), ['owner']);
  }
});

test('animated extensions use the published timestamp, signed height and anchor shift', () => {
  for (const orientation of ['follow', 'readable']) {
    const target = node('animated', {x: 30, y: 40, angle: 135, scaleX: -1, scaleY: -1});
    const definition = {orientation, frame: {heightFraction: {input: 'height'}, anchor: 'top'}};
    const initial = projectElement(target.placement, definition, {x: 30, y: 0, width: 10, height: 4});
    const halfway = projectElement(target.placement, definition, {x: 30, y: 0, width: 10, height: 10});
    const complete = projectElement(target.placement, definition, {x: 30, y: 0, width: 10, height: 16});
    const mesh = meshFor(initial);
    mesh.userData.heightMotion = {height: complete.height, shiftY: (16 - 4) / 2 *
      (orientation === 'readable' ? 1 : -1), start: 100};
    target.hitElements = [{mesh}];
    let submittedTime = 50;
    const picker = createSelectionPicker([target], () => submittedTime, 200);
    const initialCenter = poseCenter(target.placement, initial);
    const halfCenter = poseCenter(target.placement, halfway);
    const finalCenter = poseCenter(target.placement, complete);
    // Centers at height 10/16 lie beyond the initial height-4 top-anchored bar.
    assert.equal(picker.point(initialCenter), 'animated');
    assert.equal(picker.point(halfCenter), null);
    assert.equal(picker.point(finalCenter), null);
    assert.deepEqual(picker.stroke(...around(halfCenter), 0, new Set()), []);
    assert.deepEqual(picker.box(...around(halfCenter), true), []);
    submittedTime = 200;
    assert.equal(picker.point(halfCenter), 'animated');
    assert.deepEqual(picker.stroke(...around(halfCenter), 0, new Set()), ['animated']);
    assert.deepEqual(picker.box(...around(halfCenter), true), ['animated']);
    // A later input target does not change the published timestamp or mesh base.
    target.target = {height: 1};
    const finalTop = {...complete, x: complete.x - Math.sin(complete.angle) * complete.height * .4,
      y: complete.y + Math.cos(complete.angle) * complete.height * .4};
    const finalOnly = poseCenter(target.placement, finalTop);
    assert.equal(picker.point(finalOnly), null);
    submittedTime = 1000;
    assert.equal(picker.point(finalOnly), 'animated');
    assert.deepEqual(picker.box(...around(finalOnly), true), ['animated']);
    assert.deepEqual(picker.stroke(...around(finalOnly), 0, new Set()), ['animated']);
  }
});

test('point projects the raw owner and region selection filters matching owners', () => {
  const order = [node('base'), node('hidden', {}, {visible: false}),
    node('locked', {}, {selectable: false}), node('filtered')];
  const picker = createSelectionPicker(order, () => 0, 200);
  const allow = id => id !== 'filtered';
  assert.equal(picker.point(point(5, 5)), 'filtered');
  assert.deepEqual(picker.box(point(-1, -1), point(11, 11), true, allow), ['base']);
  assert.deepEqual(picker.box(point(-1, -1), point(11, 11), false, allow), ['base']);
  assert.deepEqual(picker.stroke(point(-10, 5), point(20, 5), 0, new Set(), allow), ['base']);
});

test('paint follows physical entry order, reverses direction and deduplicates aliases', () => {
  const order = [node('A', {x: 0}), node('B', {x: 20}), node('A', {x: 40}), node('C', {x: 60})];
  const picker = createSelectionPicker(order, () => 0, 200);
  assert.deepEqual(picker.box(point(-1, -1), point(80, 11), true), ['A', 'B', 'C']);
  assert.deepEqual(picker.box(point(80, 11), point(-1, -1), false), ['A', 'B', 'C']);
  assert.deepEqual(picker.stroke(point(-10, 5), point(80, 5), 0, new Set()), ['A', 'B', 'C']);
  assert.deepEqual(picker.stroke(point(80, 5), point(-10, 5), 0, new Set()), ['C', 'A', 'B']);
  const visited = new Set();
  assert.deepEqual(picker.stroke(point(-10, 5), point(15, 5), 0, visited), ['A']);
  assert.deepEqual(picker.stroke(point(15, 5), point(80, 5), 0, visited), ['B', 'C']);
  assert.deepEqual(picker.stroke(point(80, 5), point(-10, 5), 0, visited), []);
  assert.deepEqual([...visited], ['A', 'B', 'C']);
});

test('point chooses the topmost alias; simultaneous paint contacts keep topmost order', () => {
  const order = [node('A'), node('B'), node('A'), node('C')];
  const picker = createSelectionPicker(order, () => 0, 200);
  assert.equal(picker.point(point(5, 5)), 'C');
  order.pop();
  assert.equal(picker.point(point(5, 5)), 'A');
  order.push(node('C'));
  assert.deepEqual(picker.stroke(point(-10, 5), point(20, 5), 0, new Set()), ['C', 'A', 'B']);
  assert.deepEqual(picker.stroke(point(20, 5), point(-10, 5), 0, new Set()), ['C', 'A', 'B']);
});

test('paint brush radius uses round corners and an extension can be the first contact', () => {
  const early = node('early', {x: 40});
  early.hitElements = [{mesh: meshFor({x: -20, y: 5, angle: 0, width: 10, height: 10})}];
  const picker = createSelectionPicker([node('later', {x: 30}), early], () => 0, 200);
  assert.deepEqual(picker.stroke(point(-10, 5), point(60, 5), 0, new Set()), ['early', 'later']);
  const single = createSelectionPicker([node('owner')], () => 0, 200);
  assert.deepEqual(single.stroke(point(-10, -1), point(20, -1), 1, new Set()), ['owner']);
  assert.deepEqual(single.stroke(point(11, 11), point(12, 12), 1, new Set()), []);
});

test('nonuniform paint retains CSS-disk contact around rotated/reflected extended footprints', () => {
  const radius = 2;
  for (const angle of [45, 135]) for (const scaleX of [-1, 1]) for (const scaleY of [-1, 1]) {
    for (const orientation of ['follow', 'readable']) for (const yScale of [.25, 4]) {
      const target = node('owner', {x: 30, y: 40, angle, scaleX, scaleY});
      const pose = projectElement(target.placement, {orientation}, {x: 200, y: 20, width: 18, height: 8});
      target.hitElements = [{mesh: meshFor(pose)}];
      const picker = createSelectionPicker([target], () => 0, 200);
      const center = poseCenter(target.placement, pose);
      const worldAngle = angle * Math.PI / 180 + pose.angle;
      const c = Math.cos(worldAngle), s = Math.sin(worldAngle);
      // Construct the actual screen corners; stretching a rotated footprint
      // creates a parallelogram whose edge normals differ from its world axes.
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => {
        x *= Math.abs(pose.width) / 2;
        y *= Math.abs(pose.height) / 2;
        return point(center.x + x * c - y * s, (center.y + x * s + y * c) * yScale);
      });
      const normals = corners.map((p, i) => {
        const q = corners[(i + 1) % 4], length = Math.hypot(q.x - p.x, q.y - p.y);
        return point((q.y - p.y) / length, -(q.x - p.x) / length);
      });
      for (let i = 0; i < 4; i++) {
        const p = corners[i], q = corners[(i + 1) % 4], n = normals[i];
        for (const offset of [radius - .025, radius + .025]) {
          const at = point((p.x + q.x) / 2 + n.x * offset, ((p.y + q.y) / 2 + n.y * offset) / yScale);
          assert.deepEqual(picker.stroke(at, at, radius, new Set(), undefined, yScale),
            offset < radius ? ['owner'] : [], `edge ${angle}/${scaleX}/${scaleY}/${orientation}/${yScale}/${i}`);
        }
        const previous = normals[(i + 3) % 4];
        const length = Math.hypot(n.x + previous.x, n.y + previous.y);
        for (const offset of [radius - .025, radius + .025]) {
          const at = point(p.x + (n.x + previous.x) / length * offset,
            (p.y + (n.y + previous.y) / length * offset) / yScale);
          assert.deepEqual(picker.stroke(at, at, radius, new Set(), undefined, yScale),
            offset < radius ? ['owner'] : [], `corner ${angle}/${scaleX}/${scaleY}/${orientation}/${yScale}/${i}`);
        }
      }
    }
  }
});

test('nonuniform paint uses CSS first-contact order for owners and extensions', () => {
  const direct = node('early', {x: 20, y: 8, width: 4, height: 4});
  const extension = node('early', {x: 100, y: 100});
  extension.hitElements = [{mesh: meshFor({x: -78, y: -90, angle: 0, width: 4, height: 4})}];
  for (const early of [direct, extension]) {
    const picker = createSelectionPicker([early, node('later', {x: 22, y: 0, width: 4, height: 4})], () => 0, 200);
    const a = point(0, 0), b = point(50, 0);
    assert.deepEqual(picker.stroke(a, b, 10, new Set(), undefined, .5), ['early', 'later']);
    assert.deepEqual(picker.stroke(b, a, 10, new Set(), undefined, .5), ['later', 'early']);
    const visited = new Set(['early']);
    assert.deepEqual(picker.stroke(a, b, 10, visited, undefined, .5), ['later']);
    assert.deepEqual(picker.stroke(a, b, 10, new Set(), id => id !== 'early', .5), ['later']);
  }
});
