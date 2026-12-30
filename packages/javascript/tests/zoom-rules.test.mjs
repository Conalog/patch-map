import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileZoomRules, resolveZoomStyle} from '../src/zoom-rules.mjs';
const resolve = (compiled, zoom, kind = 'rect', object = 'a', element = 'x') => resolveZoomStyle(compiled.at(zoom), kind, object, element);
test('ranges, per-property specificity, ties and stable bands', () => {
  const compiled = compileZoomRules([
    {target: {kind: 'rect'}, set: {fill: 'base', border: {color: 'edge'}}},
    {target: {kind: 'rect', objectId: 'a'}, maxZoom: 1, set: {fill: 'object', alpha: 0.5}},
    {target: {kind: 'rect', elementId: 'x'}, maxZoom: 1, set: {fill: 'element'}},
    {target: {kind: 'rect', objectId: 'a', elementId: 'x'}, minZoom: 0.5, maxZoom: 1, set: {visible: false}},
  ]);
  assert.deepEqual(resolve(compiled, 0.49), {fill: 'element', borderColor: 'edge', alpha: 0.5});
  const band = compiled.at(0.5);
  assert.equal(compiled.at(0.9), band);
  assert.equal(band.rules.size, 4);
  assert.deepEqual(resolve(compiled, 0.5), {fill: 'element', borderColor: 'edge', alpha: 0.5, visible: false});
  assert.deepEqual(resolve(compiled, 1), {fill: 'base', borderColor: 'edge'});
  assert.equal(resolve(compiled, 1, 'text'), undefined);
});
test('snapshots inputs and accepts literal values', () => {
  const rules = [{target: {kind: 'image', elementId: 'icon'}, set: {tint: 0xffffff, alpha: 0}}];
  const compiled = compileZoomRules(rules);
  rules[0].target.elementId = 'changed'; rules[0].set.tint = 0;
  assert.deepEqual(resolve(compiled, 1, 'image', 'a', 'icon'), {tint: 0xffffff, alpha: 0});
  assert.equal(resolve(compiled, 1, 'image', 'a', 'changed'), undefined);
});
test('rejects invalid complete rule lists', () => {
  const invalid = [null, {}, [null], [{target: {kind: 'line', elementId: 'x'}, set: {color: 'red'}}],
    [{target: {kind: 'rect'}, set: {}}], [{target: {kind: 'rect'}, set: {border: {}}}],
    [{target: {kind: 'rect'}, set: {fill: {token: 'x'}}}], [{target: {kind: 'image'}, set: {tint: 'red'}}],
    [{target: {kind: 'text'}, minZoom: 0, set: {visible: true}}],
    [{target: {kind: 'text'}, minZoom: 1, maxZoom: 1, set: {visible: true}}],
    [{target: {kind: 'text'}, set: {alpha: NaN}}], [{target: {kind: 'text'}, set: {fill: null}}],
    [{target: {kind: 'text', objectId: ''}, set: {fill: 'red'}}],
    [{target: {kind: 'text'}, set: {fill: 'red'}, extra: true}]];
  for (const input of invalid) assert.throws(() => compileZoomRules(input), TypeError);
  assert.equal(compileZoomRules([]).at(1).rules.size, 0);
});

test('single selector reuses its effective style across matching objects', () => {
  const compiled = compileZoomRules([{target: {kind: 'text'}, set: {fill: 'gray'}}]);
  const band = compiled.at(1);
  const first = resolveZoomStyle(band, 'text', 'a', 'label');
  assert.equal(resolveZoomStyle(band, 'text', 'b', 'other'), first);
  assert.equal(resolveZoomStyle(band, 'image', 'a', 'label'), undefined);
});
