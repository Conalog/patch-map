import test from 'node:test';
import assert from 'node:assert/strict';
import {containsElement, projectElement} from '../src/element-geometry.mjs';
import {worldRectangle, rectangleIntersectsBox, rectangleContainedByBox, rectangleSegmentEntry} from '../src/selection-region.mjs';

const rectangle = {cx: 0, cy: 0, width: 10, height: 4, angle: 0};
const box = (minX, minY, maxX, maxY) => ({minX, minY, maxX, maxY});
const point = (x, y) => ({x, y});


const segmentHits = (...args) => Number.isFinite(rectangleSegmentEntry(...args));

// Independent, deliberately simple polygon/distance oracle. Allocations here
// keep the test readable; production uses scalar clipping and analytic entry.
function segmentHitOracle(region, start, end, radius) {
  const c = Math.cos(region.angle), s = Math.sin(region.angle);
  const local = point => {
    const x = point.x - region.cx, y = point.y - region.cy;
    return {x: x * c + y * s, y: -x * s + y * c};
  };
  const a = local(start), b = local(end);
  const hx = Math.abs(region.width) / 2, hy = Math.abs(region.height) / 2;
  if ([a, b].some(p => Math.abs(p.x) <= hx && Math.abs(p.y) <= hy)) return true;
  const corners = [point(-hx, -hy), point(hx, -hy), point(hx, hy), point(-hx, hy)];
  const distance = (p, a, b) => {
    const dx = b.x - a.x, dy = b.y - a.y;
    const length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0;
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
  };
  for (let i = 0; i < 4; i++) {
    const p = corners[i], q = corners[(i + 1) % 4];
    const dx = b.x - a.x, dy = b.y - a.y, ex = q.x - p.x, ey = q.y - p.y;
    const determinant = dx * ey - dy * ex;
    if (determinant) {
      const t = ((p.x - a.x) * ey - (p.y - a.y) * ex) / determinant;
      const u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / determinant;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return true;
    }
    if (Math.min(distance(a, p, q), distance(b, p, q), distance(p, a, b), distance(q, a, b)) <= radius + 1e-12) return true;
  }
  return false;
}

test('box intersection includes edges and containment requires all corners', () => {
  assert.equal(rectangleIntersectsBox(rectangle, box(5, 2, 8, 3)), true);
  assert.equal(rectangleIntersectsBox(rectangle, box(5.001, 2, 8, 3)), false);
  assert.equal(rectangleIntersectsBox(rectangle, box(-1, -1, 1, 1)), true);
  assert.equal(rectangleContainedByBox(rectangle, box(-1, -1, 1, 1)), false);
  assert.equal(rectangleContainedByBox(rectangle, box(-5, -2, 5, 2)), true);
  assert.equal(rectangleContainedByBox(rectangle, box(-5, -2, 4.999, 2)), false);
});

test('rotated box intersection rejects an AABB-only overlap', () => {
  const diamond = {cx: 0, cy: 0, width: 4, height: 4, angle: Math.PI / 4};
  assert.equal(rectangleIntersectsBox(diamond, box(2, 2, 3, 3)), false);
  assert.equal(rectangleIntersectsBox(diamond, box(1, 1, 2, 2)), true);
  const extent = Math.SQRT2 * 2;
  assert.equal(rectangleContainedByBox(diamond, box(-extent, -extent, extent, extent)), true);
  assert.equal(rectangleContainedByBox(diamond, box(-2, -2, 2, 2)), false);
  // Degenerate drag boxes still intersect a corner or an interior line.
  assert.equal(rectangleIntersectsBox(diamond, box(extent, 0, extent, 0)), true);
  assert.equal(rectangleIntersectsBox(diamond, box(-4, 0, 4, 0)), true);
});

test('sparse paint events select the intervening segment, in both directions', () => {
  assert.equal(segmentHits(rectangle, point(-100, 0), point(100, 0)), true);
  assert.equal(segmentHits(rectangle, point(100, 0), point(-100, 0)), true);
  assert.equal(segmentHits(rectangle, point(-100, 3), point(100, 3)), false);
  assert.equal(segmentHits(rectangle, point(5, 2), point(10, 7)), true);
  assert.equal(segmentHits(rectangle, point(-100, 3), point(100, 3), 1), true);
  assert.equal(segmentHits(rectangle, point(-100, 3.001), point(100, 3.001), 1), false);
});

test('paint radius has circular caps and rounded corners', () => {
  assert.equal(segmentHits(rectangle, point(6, 2), point(7, 2), 1), true);
  assert.equal(segmentHits(rectangle, point(6, 3), point(7, 4), 1), false);
  assert.equal(segmentHits(rectangle, point(6, 3), point(7, 4), Math.SQRT2), true);
  assert.equal(segmentHits(rectangle, point(0, 0), point(0, 0)), true);
  assert.equal(segmentHits(rectangle, point(5, 3), point(5, 3)), false);
  assert.equal(segmentHits(rectangle, point(5, 3), point(5, 3), 1), true);
});

test('signed sizes, rotation and zero-size axes retain exact box and stroke behavior', () => {
  for (const width of [-10, 10]) for (const height of [-4, 4]) {
    const region = {...rectangle, width, height, angle: Math.PI / 2};
    assert.equal(segmentHits(region, point(-10, 0), point(10, 0)), true);
    assert.equal(segmentHits(region, point(-10, 6), point(10, 6)), false);
    assert.equal(rectangleIntersectsBox(region, box(2, 5, 3, 6)), true);
    assert.equal(rectangleContainedByBox(region, box(-2, -5, 2, 5)), true);
  }
  const line = {...rectangle, width: 0};
  assert.equal(segmentHits(line, point(-3, 0), point(3, 0)), true);
  assert.equal(segmentHits(line, point(1, -4), point(1, 4)), false);
  assert.equal(segmentHits(line, point(1, -4), point(1, 4), 1), true);
  assert.equal(rectangleContainedByBox(line, box(0, -2, 0, 2)), true);
  const dot = {...line, height: 0};
  assert.equal(rectangleIntersectsBox(dot, box(0, 0, 0, 0)), true);
  assert.equal(segmentHits(dot, point(-1, -1), point(1, 1)), true);
  assert.equal(segmentHits(dot, point(0, 1), point(0, 1), 1), true);
});

test('world rectangles match element projection for reflected follow/readable poses', () => {
  for (const angle of [0, 45, 90, 135, 270]) for (const scaleX of [-2, 1]) for (const scaleY of [-1, 3]) {
    const object = {x: 30, y: 40, width: 20, height: 30, angle, scaleX, scaleY};
    const local = {x: 45, y: 5, width: 24, height: 8};
    for (const orientation of ['follow', 'readable']) {
      const definition = {orientation};
      const projection = projectElement(object, definition, local);
      const region = worldRectangle(object, projection);
      assert.equal(containsElement(object, definition, local, region.cx, region.cy), true);
      const c = Math.cos(region.angle);
      const s = Math.sin(region.angle);
      const inside = point(region.cx + c * region.width * .49, region.cy + s * region.width * .49);
      const outside = point(region.cx + c * region.width * .51, region.cy + s * region.width * .51);
      assert.equal(segmentHits(region, inside, inside), true);
      assert.equal(segmentHits(region, outside, outside), false);
      assert.equal(containsElement(object, definition, local, inside.x, inside.y), true);
      assert.equal(containsElement(object, definition, local, outside.x, outside.y), false);
    }
    const bounds = worldRectangle(object);
    const projectedBounds = worldRectangle(object, projectElement(object, {}, {x: 0, y: 0, width: 20, height: 30}));
    assert.deepEqual(bounds, projectedBounds);
  }
});

test('segment entry reports directed first contact for sparse or reversed strokes', () => {
  const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);
  close(rectangleSegmentEntry(rectangle, point(-10, 0), point(10, 0)), .25);
  close(rectangleSegmentEntry({...rectangle, cx: 3}, point(-10, 0), point(10, 0)), .4);
  close(rectangleSegmentEntry({...rectangle, cx: 3}, point(10, 0), point(-10, 0)), .1);
  assert.equal(rectangleSegmentEntry(rectangle, point(0, 0), point(0, 0)), 0);
  assert.equal(rectangleSegmentEntry(rectangle, point(10, 0), point(10, 0)), Infinity);
  assert.equal(rectangleSegmentEntry(rectangle, point(-10, 3), point(10, 3)), Infinity);
  close(rectangleSegmentEntry(rectangle, point(-10, 3), point(10, 3), 1), .25);
  close(rectangleSegmentEntry(rectangle, point(-10, 0), point(10, 0), 1), .2);
  // First contact on a rounded corner, rather than its bounding square.
  close(rectangleSegmentEntry(rectangle, point(10, 2.6), point(0, 2.6), 1), .42);
  assert.equal(rectangleSegmentEntry(rectangle, point(6, 3), point(7, 4), 1), Infinity);
  close(rectangleSegmentEntry(rectangle, point(6, 3), point(5, 2), Math.SQRT2), 0);
  const vertical = {...rectangle, angle: Math.PI / 2};
  close(rectangleSegmentEntry(vertical, point(0, -10), point(0, 10)), .25);
  // Long segments must not turn a near-corner miss into a quadratic hit.
  const offset = 7 + Math.SQRT2 + .00001;
  assert.equal(rectangleSegmentEntry(rectangle,
    point(-1e6, 1e6 + offset), point(1e6, -1e6 + offset), 1), Infinity);
});

test('entry existence agrees with exact segment hit across rotated/reflected cases', () => {
  for (let i = 0; i < 2000; i++) {
    const region = {cx: i % 11 - 5, cy: i % 7 - 3, width: -(i % 8), height: i % 5, angle: i * .2};
    const start = point(Math.sin(i * 7) * 15, Math.cos(i * 3) * 15);
    const end = point(Math.cos(i * 11) * 15, Math.sin(i * 5) * 15);
    const radius = i % 3;
    const entry = rectangleSegmentEntry(region, start, end, radius);
    assert.equal(entry !== Infinity, segmentHitOracle(region, start, end, radius));
    if (entry !== Infinity) assert.ok(entry >= 0 && entry <= 1);
  }
});

// The oracle transforms actual world corners into the anisotropically scaled
// screen plane. It does not treat the result as an orthogonal rectangle.
function screenEntryOracle(region, start, end, radius, yScale) {
  const c = Math.cos(region.angle), s = Math.sin(region.angle);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => {
    x *= Math.abs(region.width) / 2;
    y *= Math.abs(region.height) / 2;
    return point(region.cx + x * c - y * s, (region.cy + x * s + y * c) * yScale);
  });
  const a = point(start.x, start.y * yScale), b = point(end.x, end.y * yScale);
  const distance = (p, u, v) => {
    const dx = v.x - u.x, dy = v.y - u.y, length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((p.x - u.x) * dx + (p.y - u.y) * dy) / length)) : 0;
    return Math.hypot(p.x - u.x - t * dx, p.y - u.y - t * dy);
  };
  const contains = p => {
    if (!region.width || !region.height) return false;
    return corners.every((u, i) => {
      const v = corners[(i + 1) % 4];
      return (v.x - u.x) * (p.y - u.y) - (v.y - u.y) * (p.x - u.x) >= -1e-12;
    });
  };
  const hits = end => {
    if (contains(a) || contains(end)) return true;
    for (let i = 0; i < 4; i++) {
      const u = corners[i], v = corners[(i + 1) % 4];
      const dx = end.x - a.x, dy = end.y - a.y, ex = v.x - u.x, ey = v.y - u.y;
      const determinant = dx * ey - dy * ex;
      if (determinant) {
        const t = ((u.x - a.x) * ey - (u.y - a.y) * ex) / determinant;
        const w = ((u.x - a.x) * dy - (u.y - a.y) * dx) / determinant;
        if (t >= 0 && t <= 1 && w >= 0 && w <= 1) return true;
      }
      if (Math.min(distance(a, u, v), distance(end, u, v), distance(u, a, end),
        distance(v, a, end)) <= radius + 1e-12) return true;
    }
    return false;
  };
  if (!hits(b)) return Infinity;
  if (hits(a)) return 0;
  let lower = 0, upper = 1;
  for (let i = 0; i < 50; i++) {
    const t = (lower + upper) / 2;
    if (hits(point(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t))) upper = t;
    else lower = t;
  }
  return upper;
}

test('nonuniform screen scale preserves a circular radius and exact corner entry', () => {
  assert.equal(rectangleSegmentEntry(rectangle, point(-20, 9), point(20, 9), 2, .25) < Infinity, true);
  assert.equal(rectangleSegmentEntry(rectangle, point(-20, 3), point(20, 3), 2, 4), Infinity);
  const entry = rectangleSegmentEntry(rectangle, point(-10, 3), point(10, 3), 3, 2);
  assert.ok(Math.abs(entry - (5 - Math.sqrt(5)) / 20) < 1e-10);
  // With radius zero the affine metric cannot alter a line/footprint contact.
  assert.equal(rectangleSegmentEntry(rectangle, point(-10, 0), point(10, 0), 0, 4),
    rectangleSegmentEntry(rectangle, point(-10, 0), point(10, 0), 0));
  const offset = 9 + Math.SQRT2 + .00001;
  assert.equal(rectangleSegmentEntry(rectangle, point(-1e6, (1e6 + offset) / 2),
    point(1e6, (-1e6 + offset) / 2), 1, 2), Infinity);
});

test('nonuniform entry agrees with the actual screen polygon and disk oracle', () => {
  for (let i = 0; i < 600; i++) {
    const region = {cx: i % 11 - 5, cy: i % 7 - 3, width: -(i % 8), height: i % 5, angle: i * .2};
    const start = point(Math.sin(i * 7) * 15, Math.cos(i * 3) * 15);
    const end = i % 7 ? point(Math.cos(i * 11) * 15, Math.sin(i * 5) * 15) : start;
    const radius = i % 3 + .25;
    const yScale = [.2, .5, 2, 5][i % 4];
    const expected = screenEntryOracle(region, start, end, radius, yScale);
    const actual = rectangleSegmentEntry(region, start, end, radius, yScale);
    if (expected === Infinity) assert.equal(actual, Infinity, `case ${i}`);
    else assert.ok(Math.abs(actual - expected) < 1e-8, `case ${i}: ${actual} != ${expected}`);
  }
});
