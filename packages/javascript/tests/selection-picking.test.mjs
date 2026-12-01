import test from 'node:test';
import assert from 'node:assert/strict';
import {transformPoint} from '../src/structure.mjs';
import {projectElement} from '../src/element-geometry.mjs';
import {createSelectionPicker} from '../src/selection-picking.mjs';
import {worldRectangle, rectangleContainedByBox, rectangleIntersectsBox, rectangleSegmentEntry} from '../src/selection-region.mjs';

const point = (x, y) => ({x, y});
function node(id, placement = {}, extra = {}) {
  return {selectionId: id, placement: {x: 0, y: 0, width: 10, height: 10, ...placement},
    visible: true, interactive: true, hitElements: null, ...extra};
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

test('point, box and paint use the submitted extension when structural bounds are missing', () => {
  const label = node('label', {width: undefined, height: undefined});
  const other = node('empty', {height: undefined});
  const mesh = meshFor({x: 25, y: 15, angle: 0, width: 10, height: 8});
  label.hitElements = [{mesh}];
  for (const extra of [[], Array.from({length: 129}, (_, i) => node(`distant${i}`, {x: i + 200, y: 200}))]) {
    const picker = createSelectionPicker([label, other, ...extra], () => 0, 0);
    assert.equal(picker.point(point(25, 15)), 'label');
    assert.deepEqual(picker.box(point(10, 0), point(40, 30), false), ['label']);
    assert.deepEqual(picker.box(point(10, 0), point(25, 30), true), ['label']);
    assert.deepEqual(picker.box(point(10, 0), point(25, 30), false), []);
    assert.deepEqual(picker.stroke(point(10, 15), point(35, 15), 0, new Set()), ['label']);
    assert.deepEqual(picker.box(point(-100, -100), point(400, 400), false), ['label', ...extra.map(node => node.selectionId)]);
    mesh.visible = false;
    assert.deepEqual(picker.box(point(-10, -10), point(40, 30), false), []);
    mesh.visible = true;
  }
});

// Keep the pre-index traversal as an oracle: geometry, filters and aliases are
// evaluated in painter order for boxes and reverse painter order for strokes.
function linearPicker(order, frameTime = () => 0, duration = 200) {
  function regions(target) {
    const result = [worldRectangle(target.placement)];
    for (const {mesh} of target.hitElements ?? []) {
      if (!mesh.visible) continue;
      const pose = {x: mesh.position.x, y: mesh.position.y, angle: mesh.rotation.z,
        width: mesh.scale.x, height: -mesh.scale.y};
      const motion = mesh.userData.heightMotion;
      if (motion) {
        const fraction = Math.max(0, Math.min(1, (frameTime() - motion.start) / duration));
        const t = 1 - (1 - fraction) ** 2;
        pose.height += (motion.height - pose.height) * t;
        pose.x -= Math.sin(pose.angle) * motion.shiftY * t;
        pose.y += Math.cos(pose.angle) * motion.shiftY * t;
      }
      if (pose.width && pose.height) result.push(worldRectangle(target.placement, pose));
    }
    return result;
  }
  return {
    box(a, b, partial, filter) {
      const box = {minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y),
        maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y)};
      const ids = new Set();
      for (const target of order) {
        if (!target.visible || !target.interactive || ids.has(target.selectionId)) continue;
        const footprints = regions(target);
        const matches = partial ? footprints.some(region => rectangleIntersectsBox(region, box))
          : footprints.every(region => rectangleContainedByBox(region, box));
        if (matches && (!filter || filter(target.selectionId))) ids.add(target.selectionId);
      }
      return [...ids];
    },
    stroke(a, b, radius, visited, filter, yScale = 1) {
      const hits = [];
      for (let i = order.length - 1; i >= 0; i--) {
        const target = order[i];
        if (!target.visible || !target.interactive || visited.has(target.selectionId)) continue;
        const t = Math.min(...regions(target).map(region => rectangleSegmentEntry(region, a, b, radius, yScale)));
        if (Number.isFinite(t) && (!filter || filter(target.selectionId))) hits.push({t, id: target.selectionId});
      }
      const ids = [];
      for (const {id} of hits.sort((a, b) => a.t - b.t)) {
        if (!visited.has(id)) { visited.add(id); ids.push(id); }
      }
      return ids;
    },
  };
}

function indexedScene() {
  const order = Array.from({length: 256}, (_, i) => {
    const target = node(`owner${i % 117}`, {x: (i % 16) * 30, y: Math.floor(i / 16) * 20,
      width: 8 + i % 5, height: 5 + i % 3, angle: [0, 45, 135, -15][i % 4]},
    {visible: i % 13 !== 0, interactive: i % 17 !== 0});
    if (i % 19 === 0) { target.visible = false; target.placement = {placement: null}; }
    else if (i % 7 === 0) {
      target.hitElements = [{mesh: meshFor({x: 60, y: -20, angle: .2, width: 12, height: 6})}];
      if (i % 2 === 0) target.hitElements[0].mesh.userData.heightMotion = {height: 40, shiftY: 17, start: 100};
    }
    return target;
  });
  return order;
}

test('point, box and sparse stroke honor rotated owner bounds', () => {
  for (const angle of [45, 135]) {
    const target = node('owner', {x: 30, y: 40, width: 20, height: 8, angle});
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
  for (const angle of [45, 135]) for (const orientation of ['follow', 'readable']) {
    const target = node('owner', {x: 30, y: 40, angle});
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
    const target = node('animated', {x: 30, y: 40, angle: 135});
    const definition = {kind: 'rect', orientation, frame: {heightFraction: 0, anchor: 'top'}};
    const initial = projectElement(target.placement, definition, {x: 30, y: 0, width: 10, height: 4});
    const halfway = projectElement(target.placement, definition, {x: 30, y: 0, width: 10, height: 10});
    const complete = projectElement(target.placement, definition, {x: 30, y: 0, width: 10, height: 16});
    const mesh = meshFor(initial);
    mesh.userData.heightMotion = {height: complete.height, shiftY: (16 - 4) / 2, start: 100};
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
    node('locked', {}, {interactive: false}), node('filtered')];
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

test('nonuniform paint retains CSS-disk contact around rotated extended footprints', () => {
  const radius = 2;
  for (const angle of [45, 135]) {
    for (const orientation of ['follow', 'readable']) for (const yScale of [.25, 4]) {
      const target = node('owner', {x: 30, y: 40, angle});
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
            offset < radius ? ['owner'] : [], `edge ${angle}/${orientation}/${yScale}/${i}`);
        }
        const previous = normals[(i + 3) % 4];
        const length = Math.hypot(n.x + previous.x, n.y + previous.y);
        for (const offset of [radius - .025, radius + .025]) {
          const at = point(p.x + (n.x + previous.x) / length * offset,
            (p.y + (n.y + previous.y) / length * offset) / yScale);
          assert.deepEqual(picker.stroke(at, at, radius, new Set(), undefined, yScale),
            offset < radius ? ['owner'] : [], `corner ${angle}/${orientation}/${yScale}/${i}`);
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

test('indexed regions match linear geometry, alias order and filter calls across transformed footprints', () => {
  const order = indexedScene();
  let time = 50;
  const picker = createSelectionPicker(order, () => time, 200);
  const linear = linearPicker(order, () => time, 200);
  let seed = 94731;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  for (let i = 0; i < 90; i++) {
    time = [50, 200, 500][i % 3];
    const a = point(random() * 700 - 100, random() * 500 - 100);
    const b = i % 9 === 0 ? a : point(random() * 700 - 100, random() * 500 - 100);
    const actualCalls = [], expectedCalls = [];
    const actualFilter = id => { actualCalls.push(id); return Number(id.slice(5)) % 3 !== 0; };
    const expectedFilter = id => { expectedCalls.push(id); return Number(id.slice(5)) % 3 !== 0; };
    for (const partial of [true, false]) {
      assert.deepEqual(picker.box(a, b, partial), linear.box(a, b, partial));
      assert.deepEqual(picker.box(a, b, partial, actualFilter), linear.box(a, b, partial, expectedFilter));
      assert.deepEqual(actualCalls, expectedCalls);
    }
    const visited = new Set(['owner11', 'owner41']), expectedVisited = new Set(visited);
    const radius = [0, .1, 3, 15][i % 4], yScale = [1, .25, 4][i % 3];
    assert.deepEqual(picker.stroke(a, b, radius, new Set(visited), undefined, yScale),
      linear.stroke(a, b, radius, new Set(visited), undefined, yScale));
    assert.deepEqual(picker.stroke(a, b, radius, visited, actualFilter, yScale),
      linear.stroke(a, b, radius, expectedVisited, expectedFilter, yScale));
    assert.deepEqual(visited, expectedVisited);
    assert.deepEqual(actualCalls, expectedCalls);
  }
  assert.deepEqual(picker.box(point(-1000, -1000), point(2000, 2000), false),
    linear.box(point(-1000, -1000), point(2000, 2000), false));
});

test('indexed groups retain long-segment roundoff and anisotropic boundary hits', () => {
  const order = Array.from({length: 160}, (_, i) => node(`owner${i}`, {x: -1, y: -1, width: 2, height: 2}));
  const picker = createSelectionPicker(order, () => 0, 200), linear = linearPicker(order);
  const a = point(-1e6, 1 + 1e-10), b = point(1e6, 1 + 1e-10);
  assert.equal(linear.stroke(a, b, 0, new Set()).length, order.length);
  assert.deepEqual(picker.stroke(a, b, 0, new Set()), linear.stroke(a, b, 0, new Set()));
  for (const yScale of [.001, .25, 4, 1000]) {
    for (const side of [-1, 1]) {
      const at = point(0, side * (1 + 2 / yScale));
      assert.deepEqual(picker.stroke(at, at, 2, new Set(), undefined, yScale),
        linear.stroke(at, at, 2, new Set(), undefined, yScale));
      assert.equal(picker.stroke(at, at, 2, new Set(), undefined, yScale).length, order.length);
    }
  }
  for (const angle of [45, 135]) {
    for (const target of order) { target.placement = {...target.placement, angle}; picker.invalidate(target); }
    for (const delta of [-1e-14, 0, 1e-14]) {
      const at = point(1 + delta, 0);
      for (const partial of [true, false]) assert.deepEqual(picker.box(at, at, partial), linear.box(at, at, partial));
    }
  }
});

test('groups are lazy, skip distant exact tests and refresh only invalidated placement groups', () => {
  let reads = 0;
  const order = Array.from({length: 256}, (_, i) => {
    const target = node(`owner${i}`, {x: i * 20, y: 0});
    let placement = target.placement;
    Object.defineProperty(target, 'placement', {get() { reads++; return placement; }, set(value) { placement = value; }});
    return target;
  });
  const picker = createSelectionPicker(order, () => 0, 200);
  for (const target of order) picker.invalidate(target);
  assert.equal(reads, 0, 'no index preparation for views without region input');
  assert.equal(picker.point(point(5105, 5)), 'owner255');
  assert.equal(reads, 1, 'point retains its direct topmost scan');
  reads = 0;
  assert.deepEqual(picker.box(point(-1000, -1000), point(-900, -900), true), []);
  assert.equal(reads, order.length, 'first region query builds bounds without per-body cache allocation');
  reads = 0;
  assert.deepEqual(picker.box(point(-1000, -1000), point(-900, -900), true), []);
  assert.deepEqual(picker.stroke(point(-1000, -1000), point(-900, -900), 2, new Set()), []);
  assert.equal(reads, 0, 'cached distant groups do not visit owners');
  assert.equal(picker.box(point(-100, -100), point(10000, 100), false).length, order.length);
  assert.equal(reads, 0, 'whole-group containment bypasses per-owner exact geometry');
  const filterCalls = [];
  assert.equal(picker.box(point(-100, -100), point(10000, 100), false, id => {
    filterCalls.push(id);
    return true;
  }).length, order.length);
  assert.deepEqual(filterCalls, order.map(item => item.selectionId));
  assert.equal(reads, 0, 'stable host filters retain the whole-group geometry shortcut');
  const target = order[5];
  target.placement = {x: -950, y: -950, width: 10, height: 10};
  for (let i = 0; i < 1000; i++) picker.invalidate(target);
  assert.deepEqual(picker.box(point(-1000, -1000), point(-900, -900), true), ['owner5']);
  assert.ok(reads <= 64, `one dirty group refresh plus at most one exact group, got ${reads}`);
  reads = 0;
  target.visible = false;
  assert.deepEqual(picker.box(point(-1000, -1000), point(-900, -900), true), []);
  target.visible = true;
  assert.deepEqual(picker.box(point(-1000, -1000), point(-900, -900), true), ['owner5']);
  assert.ok(reads <= 64, 'visibility alone does not rebuild bounds');
  reads = 0;
  for (const item of order) {
    item.placement = {...item.placement, y: 200};
    picker.invalidate(item);
  }
  reads = 0;
  assert.deepEqual(picker.box(point(-1000, -1000), point(-900, -900), true), []);
  assert.equal(reads, order.length, 'a batched placement replacement refreshes each group once');
  picker.dispose();
  reads = 0;
  picker.box(point(-1000, -1000), point(-900, -900), true);
  assert.equal(reads, order.length, 'dispose released the previous group cache');
});

test('indexed extended hits remain live after warmup, visibility changes and submitted animation time', () => {
  const order = Array.from({length: 160}, (_, i) => node(`owner${i}`, {x: i * 20, y: 1000}));
  const target = order[10];
  const mesh = meshFor({x: 0, y: -1000, angle: 0, width: 10, height: 2});
  target.hitElements = [{mesh}];
  let time = 0;
  const picker = createSelectionPicker(order, () => time, 200), linear = linearPicker(order, () => time, 200);
  const a = point(199, -4), b = point(201, -3);
  assert.deepEqual(picker.box(a, b, true), []);
  mesh.userData.heightMotion = {height: 20, shiftY: 0, start: 0};
  time = 100;
  assert.deepEqual(picker.box(a, b, true), ['owner10']);
  assert.deepEqual(picker.stroke(a, b, 0, new Set()), ['owner10']);
  for (const visible of [false, true]) {
    mesh.visible = visible;
    assert.deepEqual(picker.box(a, b, true), linear.box(a, b, true));
    assert.deepEqual(picker.stroke(a, b, 2, new Set(), undefined, .25),
      linear.stroke(a, b, 2, new Set(), undefined, .25));
  }
  target.placement = {...target.placement, x: 500};
  picker.invalidate(target);
  assert.deepEqual(picker.box(a, b, true), []);
  assert.deepEqual(picker.box(point(499, -4), point(501, -3), true), ['owner10']);
});

test('indexed filters preserve alias rejection, exceptions and nested region queries', () => {
  const order = Array.from({length: 160}, (_, i) => node(`owner${i % 3}`, {x: i % 8 * 2}));
  const picker = createSelectionPicker(order, () => 0, 200), linear = linearPicker(order);
  const a = point(-10, -10), b = point(30, 30);
  for (const method of ['box', 'stroke']) {
    const actualCalls = [], expectedCalls = [];
    const invoke = (subject, filter, visited = new Set()) => method === 'box'
      ? subject.box(a, b, true, filter) : subject.stroke(a, b, 0, visited, filter);
    const filter = trace => id => {
      trace.push(id);
      assert.deepEqual(picker.box(point(-100, -100), point(-50, -50), true), []);
      return id !== 'owner1';
    };
    assert.deepEqual(invoke(picker, filter(actualCalls)), invoke(linear, filter(expectedCalls)));
    assert.deepEqual(actualCalls, expectedCalls);
    const sentinel = new Error('filter failed'), visited = new Set(['already']);
    let calls = 0;
    assert.throws(() => invoke(picker, () => { if (++calls === 2) throw sentinel; return true; }, visited), error => error === sentinel);
    assert.deepEqual([...visited], ['already'], 'stroke commits visited only after all filters succeed');
  }
});

test('filter publication can move later static owners within and across dynamic groups', () => {
  for (const method of ['box', 'stroke']) {
    const order = Array.from({length: 160}, (_, i) => node(`owner${i}`, {x: 1000 + i * 20, y: 1000}));
    const extensionIndex = method === 'box' ? 0 : 159;
    const targetIndex = method === 'box' ? 1 : 158;
    const laterIndex = 64;
    const extension = order[extensionIndex];
    extension.hitElements = [{mesh: meshFor({x: -extension.placement.x + 5, y: -995, angle: 0, width: 4, height: 4})}];
    const picker = createSelectionPicker(order, () => 0, 200);
    picker.box(point(-100, -100), point(-50, -50), true);
    const calls = [];
    const filter = id => {
      calls.push(id);
      if (id === extension.selectionId) {
        for (const index of [targetIndex, laterIndex]) {
          order[index].placement = {x: 0, y: 0, width: 10, height: 10};
          picker.invalidate(order[index]);
        }
        assert.ok(picker.box(point(-1, -1), point(11, 11), true).includes(order[targetIndex].selectionId));
      }
      return true;
    };
    const result = method === 'box' ? picker.box(point(-1, -1), point(11, 11), true, filter)
      : picker.stroke(point(-1, 5), point(11, 5), 0, new Set(), filter);
    assert.ok(result.includes(order[targetIndex].selectionId));
    assert.ok(result.includes(order[laterIndex].selectionId));
    assert.deepEqual(calls, [extension.selectionId, order[targetIndex].selectionId, order[laterIndex].selectionId]);
  }
});

test('disposing from a region filter stops both group traversals without retaining the index', () => {
  for (const method of ['box', 'stroke']) {
    const order = Array.from({length: 160}, (_, i) => node(`owner${i}`));
    const picker = createSelectionPicker(order, () => 0, 200);
    let calls = 0;
    const filter = () => {
      calls++;
      picker.dispose();
      order.length = 0;
      return true;
    };
    assert.doesNotThrow(() => method === 'box' ? picker.box(point(-1, -1), point(11, 11), true, filter)
      : picker.stroke(point(-1, 5), point(11, 5), 0, new Set(), filter));
    assert.equal(calls, 1);
    assert.deepEqual(picker.box(point(-1, -1), point(11, 11), true), []);
    assert.deepEqual(picker.stroke(point(-1, 5), point(11, 5), 0, new Set()), []);
  }
});

test('non-finite derived group bounds fail open and recover after placement publication', () => {
  const extremePlacements = [
    {x: 1000, y: 1000, width: 10, height: 10, angle: 1e308},
    {x: 1e308, y: 1000, width: 1e308, height: 10},
    {x: 1000, y: 1e308, width: 10, height: 1e308},
  ];
  for (const extreme of extremePlacements) {
    const order = Array.from({length: 160}, (_, i) => node(`owner${i}`, {x: 1000 + i * 20, y: 1000}));
    const invalid = order[0], neighbour = order[1];
    invalid.visible = false;
    neighbour.placement = {x: 0, y: 0, width: 10, height: 10};
    const picker = createSelectionPicker(order, () => 0, 200), linear = linearPicker(order);
    const check = () => {
      for (const partial of [false, true]) {
        assert.deepEqual(picker.box(point(-1, -1), point(11, 11), partial), ['owner1']);
        assert.deepEqual(picker.box(point(-1, -1), point(11, 11), partial),
          linear.box(point(-1, -1), point(11, 11), partial));
      }
      assert.deepEqual(picker.stroke(point(-1, 5), point(11, 5), 0, new Set()), ['owner1']);
      assert.deepEqual(picker.stroke(point(-1, 5), point(11, 5), 2, new Set(), undefined, .25),
        linear.stroke(point(-1, 5), point(11, 5), 2, new Set(), undefined, .25));
    };
    check(); // Warm normal group bounds.
    invalid.placement = extreme;
    picker.invalidate(invalid);
    check();
    // A large containing box must also avoid the whole-group acceptance shortcut.
    invalid.visible = true;
    for (const partial of [false, true]) assert.deepEqual(
      picker.box(point(-1e6, -1e6), point(1e6, 1e6), partial),
      linear.box(point(-1e6, -1e6), point(1e6, 1e6), partial));
    invalid.visible = false;
    invalid.placement = {x: 1000, y: 1000, width: 10, height: 10};
    picker.invalidate(invalid);
    check();
    // Recovery must not retain a fail-open marker or the old extreme bounds.
    invalid.placement = {...neighbour.placement};
    invalid.visible = true;
    picker.invalidate(invalid);
    assert.deepEqual(picker.box(point(-1, -1), point(11, 11), false), ['owner0', 'owner1']);
    assert.deepEqual(picker.stroke(point(-1, 5), point(11, 5), 0, new Set()), ['owner1', 'owner0']);
    // Also exercise an initially degenerate, cold group.
    invalid.visible = false;
    invalid.placement = extreme;
    picker.dispose();
    check();
  }
});

test('extreme queries and distant finite coordinates retain linear arithmetic results', () => {
  const order = Array.from({length: 160}, (_, i) => node(`owner${i}`, {x: 1000 + i * 20, y: 1000}, {visible: i === 1}));
  const target = order[1];
  target.placement = {x: 0, y: 0, width: 10, height: 10};
  const picker = createSelectionPicker(order, () => 0, 200), linear = linearPicker(order);
  const compareBox = (a, b) => {
    for (const partial of [false, true]) {
      const expected = linear.box(a, b, partial);
      assert.deepEqual(picker.box(a, b, partial), expected);
      assert.deepEqual(picker.box(a, b, partial, () => true), expected);
    }
  };
  // The finite endpoints have an infinite span. Partial SAT arithmetic returns
  // no hit, while whole-group containment would incorrectly accept the owner.
  assert.deepEqual(linear.box(point(-1e308, -10), point(1e308, 11), true), []);
  compareBox(point(-1e308, -10), point(1e308, 11));
  compareBox(point(-10, -1e308), point(11, 1e308));
  compareBox(point(-1e308, -1e308), point(1e308, 1e308));
  // A zero-width query still overflows dx against a distant finite rectangle.
  // Preserve the precise function's Infinity roundoff behavior too.
  target.placement = {x: 1e308, y: 0, width: 10, height: 10, angle: 45};
  picker.invalidate(target);
  assert.deepEqual(linear.box(point(-1e308, 0), point(-1e308, 0), true), ['owner1']);
  compareBox(point(-1e308, 0), point(-1e308, 0));
  compareBox(point(0, -1), point(1, 1));
  for (const placement of [target.placement, {x: 1e80, y: -1e80, width: 1e80, height: 1e80, angle: 135}]) {
    target.placement = placement;
    picker.invalidate(target);
    for (const [a, b] of [
      [point(-1e308, 0), point(1e308, 0)],
      [point(-1e308, -1e308), point(1e308, 1e308)],
      [point(-1, 0), point(11, 0)],
    ]) for (const radius of [0, 2, 1e80]) for (const yScale of [1, .25, 4, 1e80, 1e-80]) {
      assert.deepEqual(picker.stroke(a, b, radius, new Set(), undefined, yScale),
        linear.stroke(a, b, radius, new Set(), undefined, yScale));
    }
  }
});

test('extreme query guards avoid preparing the region index', () => {
  let reads = 0;
  const order = Array.from({length: 160}, (_, i) => {
    const target = node(`owner${i}`, {}, {visible: i === 1});
    const placement = target.placement;
    Object.defineProperty(target, 'placement', {get() { reads++; return placement; }});
    return target;
  });
  const picker = createSelectionPicker(order, () => 0, 200);
  picker.box(point(-1e308, -10), point(1e308, 11), true);
  assert.equal(reads, 1);
  for (const [a, b, radius, yScale] of [
    [point(-1e308, 0), point(1e308, 0), 0, 1],
    [point(-1, 0), point(11, 0), 1e80, 1],
    [point(-1, 0), point(11, 0), 2, 1e80],
    [point(-1, 0), point(11, 0), 2, 1e-80],
  ]) {
    reads = 0;
    picker.stroke(a, b, radius, new Set(), undefined, yScale);
    assert.equal(reads, 1);
  }
});

test('filtered whole-group containment stops trusting bounds after nested publication clears dirty state', () => {
  for (const partial of [false, true]) for (const nested of [false, true]) {
    const run = factory => {
      const order = Array.from({length: 160}, (_, i) => node(`owner${i}`));
      const picker = factory(order, () => 0, 200);
      picker.box(point(-1, -1), point(11, 11), partial);
      const calls = [];
      const ids = picker.box(point(-1, -1), point(11, 11), partial, id => {
        calls.push(id);
        if (id === 'owner0') {
          order[1].placement = {x: 1000, y: 1000, width: 10, height: 10};
          picker.invalidate?.(order[1]);
          if (nested) assert.deepEqual(picker.box(point(999, 999), point(1011, 1011), false), ['owner1']);
        }
        return true;
      });
      return {ids, calls};
    };
    const actual = run(createSelectionPicker), expected = run(linearPicker);
    assert.equal(expected.ids.length, 159);
    assert.ok(!expected.calls.includes('owner1'));
    assert.deepEqual(actual, expected, `partial=${partial}, nested=${nested}`);
  }
});

test('camera-axis box and anisotropic paint match independently rotated placements, filters and alias order', () => {
  const order = indexedScene();
  let time = 0;
  const picker = createSelectionPicker(order, () => time, 200);
  for (const angle of [-135, -45, 30, 90, 180, 270]) {
    const c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180);
    const camera = {angle, cos: c, sin: s};
    const transformed = order.map(target => ({...target, placement: {...target.placement,
      x: c * target.placement.x - s * target.placement.y,
      y: s * target.placement.x + c * target.placement.y, angle: (target.placement.angle ?? 0) + angle}}));
    const expected = linearPicker(transformed, () => time, 200);
    for (let i = 0; i < 36; i++) {
      time = [0, 100, 300][i % 3];
      const a = point(Math.sin(i * 3) * 500, Math.cos(i * 7) * 350);
      const b = i % 9 ? point(Math.cos(i * 5) * 500, Math.sin(i * 11) * 350) : a;
      const actualCalls = [], expectedCalls = [];
      const filter = calls => id => { calls.push(id); return Number(id.slice(5)) % 3 !== 0; };
      for (const partial of [true, false]) {
        assert.deepEqual(picker.box(a, b, partial, filter(actualCalls), camera),
          expected.box(a, b, partial, filter(expectedCalls)), `box ${angle}/${i}/${partial}`);
        assert.deepEqual(actualCalls, expectedCalls);
      }
      const radius = [0, .1, 3, 15][i % 4], yScale = [.25, 1, 4][i % 3];
      const visited = new Set(['owner11', 'owner41']), expectedVisited = new Set(visited);
      assert.deepEqual(picker.stroke(a, b, radius, visited, filter(actualCalls), yScale, camera),
        expected.stroke(a, b, radius, expectedVisited, filter(expectedCalls), yScale), `stroke ${angle}/${i}`);
      assert.deepEqual(visited, expectedVisited);
      assert.deepEqual(actualCalls, expectedCalls);
    }
  }
});

test('rotated box rejects camera AABB-only overlap and distinguishes full containment', () => {
  const picker = createSelectionPicker([node('diamond', {x: -2, y: -2, width: 4, height: 4})], () => 0, 200);
  const camera = {angle: 45};
  assert.deepEqual(picker.box(point(2, 2), point(3, 3), true, undefined, camera), []);
  assert.deepEqual(picker.box(point(1, 1), point(2, 2), true, undefined, camera), ['diamond']);
  assert.deepEqual(picker.box(point(-2, -2), point(2, 2), false, undefined, camera), []);
  assert.deepEqual(picker.box(point(-3, -3), point(3, 3), false, undefined, camera), ['diamond']);
});

test('rotated queries reuse world groups and broadphase skips distant geometry without camera rebuilds', () => {
  let reads = 0;
  const order = Array.from({length: 256}, (_, i) => {
    const target = node(`owner${i}`, {x: i * 20, y: 0});
    const placement = target.placement;
    Object.defineProperty(target, 'placement', {get() { reads++; return placement; }});
    return target;
  });
  const picker = createSelectionPicker(order, () => 0, 200);
  picker.box(point(-1000, -1000), point(-900, -900), true);
  reads = 0;
  for (const angle of [30, 60, 90, 120, 180, 270]) {
    const camera = {angle};
    assert.deepEqual(picker.box(point(-10000, -10000), point(-9900, -9900), true, undefined, camera), []);
    assert.deepEqual(picker.stroke(point(-10000, -10000), point(-9900, -9900), 2, new Set(), undefined, .25, camera), []);
  }
  assert.equal(reads, 0, 'camera queries neither rebuild world groups nor traverse distant owners');
  assert.deepEqual(picker.box(point(-11, -1), point(1, 11), false, undefined, {angle: 90}), ['owner0']);
  assert.ok(reads <= 32, 'near queries visit only the intersecting world group');
});

test('box and paint use bounded effective rotations for extreme finite and multi-turn cameras', () => {
  const order = Array.from({length: 160}, (_, i) => node(`owner${i}`, {x: 1000 + i * 20, y: 1000}));
  order[0].placement = {x: 20, y: 30, width: 10, height: 10};
  const picker = createSelectionPicker(order, () => 0, 200);
  for (const angle of [Number.MAX_VALUE, -Number.MAX_VALUE, 810, -630, 360, 720, 0]) {
    const radians = (angle % 360) * Math.PI / 180;
    const c = Math.cos(radians), s = Math.sin(radians), camera = {angle, cos: c, sin: s};
    const center = point(25 * c - 35 * s, 25 * s + 35 * c);
    assert.deepEqual(picker.box(...around(center), true, undefined, camera), ['owner0'], `partial ${angle}`);
    assert.deepEqual(picker.box(...around(center, 15), false, undefined, camera), ['owner0'], `contained ${angle}`);
    assert.deepEqual(picker.stroke(point(center.x - 20, center.y), point(center.x + 20, center.y),
      2, new Set(), undefined, .25, camera), ['owner0'], `paint ${angle}`);
  }
});
