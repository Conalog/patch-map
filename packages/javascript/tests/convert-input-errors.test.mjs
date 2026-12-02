import assert from 'node:assert/strict';
import test from 'node:test';
import {convertBlueprint} from '../src/convert.mjs';
import {createDocumentCore} from '../src/core.mjs';

test('invalid polyline points are converter input TypeErrors', () => {
  for (const points of [undefined, null, [], [[0, 0]], [[0, 0], [1]], [[0, 0], null],
    [[0, 0], [1, '2']], [[0, 0], [Infinity, 1]], [[0, 0], [NaN, 1]]]) {
    assert.throws(() => convertBlueprint([{id: 'line', type: 'polyline', points}]),
      {name: 'TypeError', message: 'INVALID_POLYLINE_POINTS'});
  }
});

test('unsupported component placements are converter input TypeErrors', () => {
  for (const type of ['text', 'bar', 'icon', 'background']) {
    assert.throws(() => convertBlueprint([{id: 'object', type: 'item', size: 40,
      components: [{type, placement: 'middle'}]}]),
    {name: 'TypeError', message: 'Unsupported blueprint placement: middle'});
  }
});

test('valid paths and placements remain readable after conversion', () => {
  const converted = convertBlueprint([
    {id: 'line', type: 'polyline', points: [[0, 0], [10, 20]]},
    {id: 'object', type: 'item', size: 40, components: [
      {type: 'text', text: 'Label', placement: 'top'},
      {type: 'bar', placement: 'bottom', size: '50%'},
    ]},
  ]);
  const core = createDocumentCore(converted);
  try {
    assert.deepEqual(core.structure.get('line').points, [[0, 0], [10, 20]]);
    assert.equal(core.objects.get('object').appearance.elements.length, 2);
  } finally {core.dispose();}
});

test('converter preserves unexpected runtime errors from input accessors', () => {
  const error = new Error('unexpected input accessor failure');
  const polyline = {id: 'line', type: 'polyline', get points() {throw error;}};
  const component = {type: 'text', get placement() {throw error;}};
  for (const input of [[polyline], [{id: 'object', type: 'item', components: [component]}]]) {
    assert.throws(() => convertBlueprint(input), actual => actual === error);
  }
});
