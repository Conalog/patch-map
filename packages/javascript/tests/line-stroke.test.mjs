import assert from 'node:assert/strict';
import test from 'node:test';
import {appendLineStroke, connectionStrokePaths} from '../src/line-stroke.mjs';

function stroke(points, style = {}, closed) {
  const quads = [];
  appendLineStroke(quads, points, {width: 8, ...style}, closed);
  assert(quads.every(Number.isFinite));
  return quads;
}

function coverageAt(quads, probe) {
  let coverage = 0;
  for (let i = 0; i < quads.length; i += 8) {
    const p = Array.from({length:4}, (_, j) => quads.slice(i + j * 2, i + j * 2 + 2));
    // The two triangles follow Three's unit plane, including repeated
    // corners used to encode a single triangle.
    for (const triangle of [[p[0],p[3],p[1]],[p[3],p[2],p[1]]]) {
      const sides = triangle.map(([x,y], j) => {
        const [nextX,nextY] = triangle[(j + 1) % 3];
        return (nextX-x) * (probe[1]-y) - (nextY-y) * (probe[0]-x);
      });
      if (sides.every(value => value > 1e-10) || sides.every(value => value < -1e-10)) coverage++;
    }
  }
  return coverage;
}

test('connection rendering follows shared endpoints and keeps caps at branch points', () => {
  const links = pairs => pairs.map(([source, target]) => ({source, target}));
  assert.deepEqual(connectionStrokePaths(links([['b','c'], ['b','a']])), [{ids:['c','b','a'], closed:false}]);
  assert.deepEqual(connectionStrokePaths(links([['a','b'], ['b','c'], ['c','a']])), [{ids:['a','b','c','a'], closed:true}]);
  assert.deepEqual(connectionStrokePaths(links([['a','b'], ['b','c'], ['c','a'], ['a','d']])),
    [{ids:['a','b','c','a'], closed:false}, {ids:['a','d'], closed:false}]);
  assert.deepEqual(connectionStrokePaths(links([['a','a'], ['a','b'], ['a','b']])),
    [{ids:['a','a'], closed:false}, {ids:['a','b','a'], closed:false}]);
});

test('miter limit falls back to bevel for acute and reversing turns', () => {
  for (const points of [
    [[0,0],[40,0],[0,5]],
    [[0,0],[1,0],[0,0]],
  ]) {
    assert.deepEqual(stroke(points, {join:'miter'}, false), stroke(points, {join:'bevel'}, false));
    assert(stroke(points, {join:'round'}, false).length > stroke(points, {join:'bevel'}, false).length);
  }
  const rightAngle = [[0,0],[40,0],[40,40]];
  assert.deepEqual(stroke(rightAngle), stroke(rightAngle, {join:'miter'}));
  assert.notDeepEqual(stroke(rightAngle, {join:'miter'}), stroke(rightAngle, {join:'bevel'}));
  const repeated = [[0,0],[40,0],[40,0],[40,40]];
  assert.deepEqual(stroke(repeated, {join:'round'}), stroke(rightAngle, {join:'round'}));
});

test('unplaced endpoints break paths and a closed stroke has no terminal caps', () => {
  const a = [0,0], b = [20,0], c = [20,20], d = [0,20];
  assert.deepEqual(stroke([a,null,c,d,a], {join:'round', cap:'square'}, true),
    stroke([c,d,a], {join:'round', cap:'square'}, false));
  assert.deepEqual(stroke([a,b,c,d,a], {join:'round', cap:'round'}), stroke([a,b,c,d,a], {join:'round', cap:'butt'}));
  assert.deepEqual(stroke([a,a,a]), []);
});

test('short turns keep the inner stroke covered once even when the strips overlap', () => {
  const points = [[0,0],[1,0],[1,1]];
  for (const join of ['round','miter','bevel']) {
    for (const width of [1.5,4]) {
      assert.equal(coverageAt(stroke(points, {width, join}), [0.61,0.43]), 1, join + ' at width ' + width);
    }
  }
});

test('moving a distant endpoint preserves single coverage at a self-crossing', () => {
  for (const join of ['round','miter','bevel']) {
    for (const lastY of [10,-9.8]) {
      const points = [[-10,-10],[10,10],[-10,10],[10,-10],[20,-10],[20,lastY]];
      assert.equal(coverageAt(stroke(points, {width:1, join}), [0.1,0]), 1);
    }
  }
});

test('indexed strokes keep separated runs and cover overlapping turns once', () => {
  const points = [[-10,-10],[10,10],[-10,10],[10,-10],[50,-10]];
  for (let row = 0; row < 64; row++) {
    const x = row % 2 === 0 ? 50 : 100_000;
    const y = 20 + row * 8;
    points.push([x,y],[100_050 - x,y]);
  }
  for (const join of ['round','miter','bevel']) {
    const quads = stroke(points, {width:2, join});
    assert.equal(coverageAt(quads,[0.15,0.1]),1);
    assert.equal(coverageAt(quads,[500.1,20.25]),1);
    assert.equal(coverageAt(quads,[500.1,24.25]),0);
    assert.equal(coverageAt(quads,[500.1,524.25]),1);
  }
});
