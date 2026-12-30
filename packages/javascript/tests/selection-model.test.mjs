import test from 'node:test';
import assert from 'node:assert/strict';
import {createSelectionModel} from '../src/selection-model.mjs';

function fixture(options = {}) {
  const invalidations = [];
  const model = createSelectionModel({
    isSelectableId: id => ['A', 'B', 'C', 'hidden', 'matrix.0.2'].includes(id),
    invalidate: (added, removed) => invalidations.push({added, removed}),
    ...options,
  });
  return {model, selection: model.api, invalidations};
}

test('selection is viewer-local with unique stable logical IDs and detached reads', () => {
  const {model, selection} = fixture();
  const other = fixture();
  const ids = ['matrix.0.2', 'hidden', 'matrix.0.2'];
  assert.equal(selection.set(ids), true);
  ids.push('C');
  const read = selection.get();
  read.reverse();
  read.push('B');
  assert.deepEqual(selection.get(), ['matrix.0.2', 'hidden']);
  assert.deepEqual(other.selection.get(), []);
  assert.equal(model.has('matrix.0.2'), true);
  assert.equal(model.has('missing'), false);
  assert.equal(model.primary(), 'hidden');
});

test('named operations publish one coherent delta in deterministic selection order', () => {
  const {model, selection, invalidations} = fixture();
  const events = [];
  model.subscribe(event => events.push(event));
  selection.set(['B', 'A', 'B']);
  selection.add(['A', 'C', 'C']);
  selection.remove(['A', 'hidden']);
  selection.toggle(['B', 'A', 'A']);
  selection.set(['hidden', 'C']);
  selection.clear();
  assert.deepEqual(events, [
    {selected: ['B', 'A'], added: ['B', 'A'], removed: [], source: 'api', gesture: null},
    {selected: ['B', 'A', 'C'], added: ['C'], removed: [], source: 'api', gesture: null},
    {selected: ['B', 'C'], added: [], removed: ['A'], source: 'api', gesture: null},
    {selected: ['C', 'A'], added: ['A'], removed: ['B'], source: 'api', gesture: null},
    {selected: ['hidden', 'C'], added: ['hidden'], removed: ['A'], source: 'api', gesture: null},
    {selected: [], added: [], removed: ['hidden', 'C'], source: 'api', gesture: null},
  ]);
  assert.deepEqual(invalidations, events.map(({added, removed}) => ({added, removed})));
  assert.equal(model.primary(), null);
});

test('unchanged membership neither invalidates nor notifies and preserves order', () => {
  const {model, selection, invalidations} = fixture();
  const events = [];
  model.subscribe(event => events.push(event));
  assert.equal(selection.clear(), false);
  selection.set(['B', 'A']);
  assert.equal(selection.set(['A', 'B']), false);
  assert.equal(selection.add(['B', 'A']), false);
  assert.equal(selection.remove(['C']), false);
  assert.equal(selection.toggle([]), false);
  assert.deepEqual(selection.get(), ['B', 'A']);
  assert.equal(events.length, 1);
  assert.equal(invalidations.length, 1);
});

test('invalid lists, IDs and operations reject atomically before mutation or publication', () => {
  const {model, selection, invalidations} = fixture();
  assert.equal(selection.canSelect('hidden'), true);
  assert.equal(selection.canSelect('missing'), false);
  assert.equal(selection.canSelect(''), false);
  selection.set(['A']);
  for (const action of [
    () => selection.set(['B', 'missing']),
    () => selection.add(['B', 'missing']),
    () => selection.remove(['A', 'missing']),
    () => selection.toggle(['A', 'missing']),
    ...[null, 'A', new Set(['A']), [1], [''], ['B', null]].map(ids => () => selection.set(ids)),
    () => model.commit(['B'], 'invalid', 'point'),
    () => model.commit(['B'], 'add', 'invalid'),
    () => model.commit(['B'], 'add', null),
    () => model.commit(['B', 'missing'], 'replace', 'box'),
  ]) {
    assert.throws(action, /SELECTION/);
    assert.deepEqual(selection.get(), ['A']);
    assert.equal(model.primary(), 'A');
    assert.equal(invalidations.length, 1);
  }
});

test('selection changes report the input source and committed pointer gesture', () => {
  const {model, selection} = fixture();
  const all = [], pointer = [];
  model.subscribe(event => all.push(event));
  model.subscribe(event => { if (event.source === 'pointer') pointer.push(event); });
  selection.set(['hidden']);
  model.commit(['A'], 'replace', 'point');
  model.commit(['B', 'C', 'B'], 'add', 'box');
  model.commit(['A', 'B'], 'remove', 'paint');
  assert.equal(model.commit(['C'], 'replace', 'point'), false);
  assert.equal(all.length, 4);
  assert.deepEqual(pointer.map(({selected, source, gesture}) => ({selected, source, gesture})), [
    {selected: ['A'], source: 'pointer', gesture: 'point'},
    {selected: ['A', 'B', 'C'], source: 'pointer', gesture: 'box'},
    {selected: ['C'], source: 'pointer', gesture: 'paint'},
  ]);
  assert.equal(all[1], pointer[0]);
});

test('event snapshots are immutable, detached and shared safely among observers', () => {
  const {model, selection, invalidations} = fixture();
  const events = [];
  model.subscribe(event => {
    for (const key of ['selected', 'added', 'removed']) {
      assert.ok(Object.isFrozen(event[key]));
      assert.throws(() => event[key].push('C'), TypeError);
    }
    assert.throws(() => { event.source = 'pointer'; }, TypeError);
  });
  model.subscribe(event => events.push(event));
  selection.set(['A']);
  selection.add(['B']);
  assert.deepEqual(events[0].selected, ['A']);
  assert.deepEqual(events[1].selected, ['A', 'B']);
  assert.ok(Object.isFrozen(invalidations[0].added));
});

test('reentrant API and pointer changes deliver complete events in FIFO order', () => {
  const {model, selection} = fixture();
  const received = [];
  model.subscribe(event => {
    received.push(['first', event.selected]);
    if (event.selected.length === 1) {
      model.commit(['B'], 'add', 'paint');
      selection.add(['C']);
    }
  });
  model.subscribe(event => { if (event.source === 'pointer') received.push(['pointer', event.selected]); });
  model.subscribe(event => received.push(['last', event.selected]));
  selection.set(['A']);
  assert.deepEqual(received, [
    ['first', ['A']], ['last', ['A']],
    ['first', ['A', 'B']], ['pointer', ['A', 'B']], ['last', ['A', 'B']],
    ['first', ['A', 'B', 'C']], ['last', ['A', 'B', 'C']],
  ]);
});

test('replaced subscriptions only observe subsequent commits; releases are idempotent', () => {
  const {model, selection} = fixture();
  const received = [];
  const observer = event => received.push(event.selected);
  model.subscribe(event => {
    if (event.selected.length !== 1) return;
    selection.add(['B']);
    assert.equal(stop(), true);
    assert.equal(stop(), false);
    model.subscribe(observer);
    selection.add(['C']);
  });
  const stop = model.subscribe(observer);
  selection.set(['A']);
  assert.deepEqual(received, [['A', 'B', 'C']]);
});

test('subscriber failures drain queued notifications before propagating and do not replay', () => {
  const {model, selection} = fixture();
  const received = [];
  const failure = new Error('observer failed');
  const stop = model.subscribe(event => {
    if (event.selected.length === 1) {
      selection.add(['B']);
      throw failure;
    }
  });
  model.subscribe(event => received.push(event.selected));
  assert.throws(() => selection.set(['A']), error => error === failure);
  assert.deepEqual(received, [['A'], ['A', 'B']]);
  stop();
  selection.add(['C']);
  assert.deepEqual(received.at(-1), ['A', 'B', 'C']);
  assert.equal(received.length, 3);
});

test('disposal stops current and queued delivery, releases state and rejects further access', () => {
  const {model, selection, invalidations} = fixture();
  const stop = model.subscribe(() => {
    selection.add(['B']);
    model.dispose();
  });
  model.subscribe(() => assert.fail('delivery after disposal'));
  model.commit(['A'], 'replace', 'point');
  model.dispose();
  assert.equal(stop(), false);
  assert.equal(invalidations.length, 1);
  for (const action of [
    () => selection.get(), () => selection.clear(), () => selection.set(['C']),
    () => model.subscribe(() => {}),
    () => model.has('A'), () => model.primary(), () => model.commit([], 'replace', 'point'),
  ]) assert.throws(action, /DISPOSED/);
});

test('membership reads do not revalidate or traverse the bound scene', () => {
  let checks = 0;
  const {model, selection} = fixture({isSelectableId: () => { checks++; return true; }});
  selection.set(['A', 'A', 'B']);
  assert.equal(checks, 2);
  for (let i = 0; i < 1000; i++) {
    assert.equal(model.has('A'), true);
    assert.equal(model.primary(), 'B');
  }
  assert.equal(checks, 2);
});

test('reentrant invalidation queues its delta after the current event and drains failures', () => {
  const received = [];
  const failure = new Error('invalidation failed');
  let selection;
  const {model} = fixture({invalidate(added) {
    received.push(['invalidate', added]);
    if (added[0] === 'A') {
      selection.add(['B']);
      throw failure;
    }
  }});
  selection = model.api;
  model.subscribe(event => received.push(['event', event.selected]));
  assert.throws(() => selection.set(['A']), error => error === failure);
  assert.deepEqual(received, [
    ['invalidate', ['A']], ['event', ['A']],
    ['invalidate', ['B']], ['event', ['A', 'B']],
  ]);
  selection.add(['C']);
  assert.deepEqual(selection.get(), ['A', 'B', 'C']);
});

test('listeners validate, deduplicate and aggregate independent errors', () => {
  const {model, selection} = fixture();
  for (const listener of [null, {}, 'callback']) {
    assert.throws(() => model.subscribe(listener), /INVALID_SELECTION_LISTENER/);
  }
  const events = [];
  const listener = event => events.push(event);
  const stop = model.subscribe(listener);
  const duplicateStop = model.subscribe(listener);
  model.commit(['A'], 'replace', 'point');
  assert.equal(events.length, 1);
  assert.equal(stop(), true);
  assert.equal(duplicateStop(), false);
  const first = new Error('first'), second = new Error('second');
  model.subscribe(() => { throw first; });
  model.subscribe(() => { throw second; });
  assert.throws(() => selection.add(['B']), error =>
    error instanceof AggregateError && error.errors[0] === first && error.errors[1] === second);
  assert.deepEqual(selection.get(), ['A', 'B']);
});

test('restore skips denied and throwing candidates without weakening explicit selection', () => {
  const {model, selection} = fixture({isSelectableId(id) {
    if (id === 'bad') throw new Error('policy');
    return id !== 'denied';
  }});
  assert.equal(model.restore(['A', 'bad', 'denied', 'B']), true);
  assert.deepEqual(selection.get(), ['A', 'B']);
  assert.throws(() => selection.set(['bad']), /policy/);
  assert.deepEqual(selection.get(), ['A', 'B']);
});
