import assert from 'node:assert/strict';
import test from 'node:test';
import {createViewHighlight} from '../src/view-highlight.mjs';

function setup() {
  const calls = [];
  const model = createViewHighlight({
    request() { calls.push('request'); },
    setTarget(id, enabled) { calls.push([id, enabled]); },
    setDimMultiplier(value) { calls.push(value); },
  });
  return {model, api: model.api, calls};
}

test('the submitted highlight applies the latest copied set and only updates changed members', () => {
  const {model, api, calls} = setup();
  const options = {dimMultiplier: .32};
  api.set(['unused'], options);
  const ids = ['a', 'b', 'a'];
  api.set(ids, options);
  ids.splice(0, ids.length);
  model.apply();
  assert.deepEqual(calls, ['request', 'request', ['a', true], ['b', true], .32]);
  calls.length = 0;
  api.set(['b', 'a'], options);
  model.apply();
  assert.deepEqual(calls, []);
  api.set(['b', 'c'], {dimMultiplier: 0});
  model.apply();
  assert.deepEqual(calls, ['request', ['a', false], ['c', true], 0]);
  calls.length = 0;
  api.set(['b', 'c'], {dimMultiplier: .6});
  model.apply();
  assert.deepEqual(calls, ['request', .6]);
});

test('invalid highlight requests preserve pending state, and clearing releases it', () => {
  const {model, api, calls} = setup();
  api.set(['keep'], {dimMultiplier: .4});
  for (const ids of [null, 'a', ['a', ''], ['a', 7]]) {
    assert.throws(() => api.set(ids, {dimMultiplier: 1}), /HIGHLIGHT/);
  }
  for (const value of [null, undefined, NaN, Infinity, -.1, 1.1, '0.32']) {
    assert.throws(() => api.set(['a'], {dimMultiplier: value}), /DIM_MULTIPLIER/);
  }
  model.apply();
  assert.deepEqual(calls, ['request', ['keep', true], .4]);
  calls.length = 0;
  api.set([]);
  model.apply();
  api.clear();
  model.apply();
  assert.deepEqual(calls, ['request', ['keep', false], 1]);
  model.dispose();
  assert.throws(() => api.clear(), /DISPOSED/);
  assert.throws(() => api.set(['a'], {dimMultiplier: 1}), /DISPOSED/);
});
