import assert from 'node:assert/strict';
import test from 'node:test';
import {svgRasterSize} from '../src/image-atlas.mjs';
import {isSvgSource} from '../src/image-source.mjs';

test('SVG density follows display size, pixel ratio and the reachable camera range', () => {
  const edge = {width: 32, height: 32};
  assert.deepEqual(svgRasterSize(48, 48, edge, 2, [.1, 8]), {width: 96, height: 96});
  assert.equal(svgRasterSize(48, 48, edge, 1, [.1, 8]), undefined);
  assert.equal(svgRasterSize(48, 48, edge, 2, [.04, 8]), undefined);
  assert.deepEqual(svgRasterSize(16, 16, edge, 2, [.1, 4]), {width: 64, height: 64});
  assert.deepEqual(svgRasterSize(32, 32, {width: 80, height: 80}, 2, [.1, 8]), {width: 144, height: 144});
});

test('non-square SVGs preserve their aspect and both axes fit the mip limit', () => {
  assert.deepEqual(svgRasterSize(48, 32, {width: 48, height: 34}, 2, [.1, 8]), {width: 144, height: 96});
  assert.equal(svgRasterSize(48, 32, {width: 48, height: 8}, 2, [.1, 8]), undefined);
  assert.equal(svgRasterSize(160, 40, {width: 200, height: 50}, 2, [.1, 8]), undefined);
});

test('SVG recognition uses the URL path or the data URL media type', () => {
  for (const source of ['https://host/image.SVG?v=1', '/image.svg#shape', 'data:image/svg+xml;charset=utf-8,...']) {
    assert.equal(isSvgSource(source), true, source);
  }
  for (const source of ['/image.png?name=other.svg', 'data:image/png;base64,svg', 'blob:https://host/id']) {
    assert.equal(isSvgSource(source), false, source);
  }
});
