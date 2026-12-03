import test from 'node:test';
import assert from 'node:assert/strict';
import {createPointerObservation} from '../src/pointer-observation.mjs';

const sample = (objectId = 'A', x = 10) => ({objectId, screen: {x, y: 20}, world: {x: x * 2, y: 40},
  pointerId: 1, pointerType: 'mouse', modifiers: {ctrl: false, meta: false, shift: false, alt: false}});

test('no subscribers means no sample reads, validation, projection or contextmenu pin', () => {
  const observation = createPointerObservation();
  const unread = new Proxy({}, {get() { assert.fail('unobserved sample must not be read'); }});
  assert.equal(observation.hasSubscribers(), false);
  observation.move(unread);
  observation.point(unread);
  observation.leave();
  assert.equal(observation.pin(unread), false);
});

test('hover projects entry, movement and old-target leave with detached coordinates', () => {
  const observation = createPointerObservation(), events = [];
  observation.api.onHover(event => events.push(event));
  const first = sample();
  observation.move(first);
  first.screen.x = 999;
  first.modifiers.shift = true;
  observation.move(sample());
  observation.move(sample('A', 11));
  observation.move(sample('B', 12));
  observation.move(sample(null, 13));
  observation.leave();
  assert.deepEqual(events.map(({objectId, phase, screen}) => [objectId, phase, screen.x]), [
    ['A', 'hover', 10], ['A', 'move', 11], ['A', 'leave', 11],
    ['B', 'hover', 12], ['B', 'leave', 12],
  ]);
  assert.equal(events[0].modifiers.shift, false);
  assert.equal(events[0].pinned, undefined);
  for (const value of [events[0], events[0].screen, events[0].world, events[0].modifiers]) assert.ok(Object.isFrozen(value));
  assert.throws(() => { events[0].screen.x = 123; }, TypeError);
});

test('unpinned tooltip follows object and coordinate changes, blanks and canvas leave', () => {
  const observation = createPointerObservation(), events = [];
  observation.api.onTooltip(event => events.push(event));
  observation.move(sample());
  observation.move(sample());
  observation.move(sample('A', 11));
  observation.move(sample('B', 12));
  observation.move(sample(null, 13));
  observation.move(sample(null, 14));
  observation.move(sample('C', 15));
  observation.leave();
  observation.leave();
  assert.deepEqual(events.map(({objectId, phase, pinned}) => [objectId, phase, pinned]), [
    ['A', 'show', false], ['A', 'move', false], ['B', 'show', false], ['B', 'hide', false],
    ['C', 'show', false], ['C', 'hide', false],
  ]);
});

test('pointer leave clears only observations belonging to that pointer', () => {
  const observation = createPointerObservation(), hover = [], tooltips = [];
  observation.api.onHover(e => hover.push([e.phase, e.pointerId]));
  observation.api.onTooltip(e => tooltips.push([e.phase, e.pointerId]));
  observation.move(sample());
  observation.leave(22);
  assert.deepEqual(hover, [['hover', 1]]);
  assert.deepEqual(tooltips, [['show', 1]]);
  observation.point({...sample('B'), pointerId: 22, pointerType: 'pen'});
  observation.leave(1);
  assert.deepEqual(hover.at(-1), ['leave', 1]);
  assert.deepEqual(tooltips.at(-1), ['show', 22]);
  observation.leave(22);
  assert.deepEqual(tooltips.at(-1), ['hide', 22]);
});

test('pin requires tooltip subscriber and object; move/leave retain pin while point replaces or hides', () => {
  const observation = createPointerObservation(), hover = [], tooltip = [];
  observation.api.onHover(event => hover.push(event));
  assert.equal(observation.pin(sample()), false);
  observation.api.onTooltip(event => tooltip.push(event));
  assert.equal(observation.pin(sample(null)), false);
  assert.equal(observation.pin(sample()), true);
  assert.equal(observation.pin(sample()), true);
  observation.move(sample('B', 12));
  observation.leave();
  assert.deepEqual(tooltip.map(({phase, pinned}) => [phase, pinned]), [['pin', true]]);
  observation.point(sample('C', 13));
  assert.equal(tooltip.at(-1).phase, 'show');
  assert.equal(tooltip.at(-1).objectId, 'C');
  assert.equal(tooltip.at(-1).pinned, false);
  observation.pin(sample('C', 13));
  observation.point(sample(null, 14));
  assert.equal(tooltip.at(-1).phase, 'hide');
  assert.equal(tooltip.at(-1).objectId, 'C');
  assert.equal(tooltip.at(-1).pinned, false);
  assert.deepEqual(hover.map(({objectId, phase}) => [objectId, phase]), [['B', 'hover'], ['B', 'leave']]);
});

test('point on pinned object unpins it and subsequent move resumes tooltip projection', () => {
  const observation = createPointerObservation(), events = [];
  observation.api.onTooltip(event => events.push(event));
  observation.pin(sample());
  observation.point(sample());
  observation.move(sample('A', 11));
  assert.deepEqual(events.map(({phase, pinned}) => [phase, pinned]), [['pin', true], ['show', false], ['move', false]]);
});

test('idempotent subscription release resets last channel state and new observers start fresh', () => {
  const observation = createPointerObservation(), events = [];
  const listener = event => events.push(event);
  const release = observation.api.onHover(listener), duplicateRelease = observation.api.onHover(listener);
  observation.move(sample());
  assert.equal(events.length, 1);
  assert.equal(release(), true);
  assert.equal(duplicateRelease(), false);
  assert.equal(observation.hasSubscribers(), false);
  observation.api.onHover(listener);
  observation.move(sample());
  assert.equal(events.at(-1).phase, 'hover');
  const tooltip = [];
  const stop = observation.api.onTooltip(event => tooltip.push(event));
  observation.pin(sample());
  stop();
  observation.api.onTooltip(event => tooltip.push(event));
  observation.move(sample('B'));
  assert.equal(tooltip.at(-1).phase, 'show');
  assert.equal(tooltip.at(-1).pinned, false);
});

test('reentrant movement and listener failures drain committed hover/tooltip events in FIFO order', () => {
  const observation = createPointerObservation(), received = [];
  const failure = new Error('listener failed');
  observation.api.onHover(event => {
    received.push(['first', event.objectId, event.phase]);
    if (event.objectId === 'A' && event.phase === 'hover') {
      observation.move(sample('B'));
      throw failure;
    }
  });
  observation.api.onHover(event => received.push(['second', event.objectId, event.phase]));
  observation.api.onTooltip(event => received.push(['tooltip', event.objectId, event.phase]));
  assert.throws(() => observation.move(sample()), error => error === failure);
  assert.deepEqual(received, [
    ['first', 'A', 'hover'], ['second', 'A', 'hover'], ['tooltip', 'A', 'show'],
    ['first', 'A', 'leave'], ['second', 'A', 'leave'],
    ['first', 'B', 'hover'], ['second', 'B', 'hover'], ['tooltip', 'B', 'show'],
  ]);
  observation.move(sample('B'));
  assert.equal(received.length, 8);
});

test('invalid sample and subscriber reject without changing observation state', () => {
  const observation = createPointerObservation(), events = [];
  assert.throws(() => observation.api.onHover(null), /INVALID_POINTER_LISTENER/);
  assert.throws(() => observation.api.onTooltip({}), /INVALID_POINTER_LISTENER/);
  observation.api.onHover(event => events.push(event));
  observation.move(sample());
  for (const invalid of [null, {...sample(), objectId: ''}, {...sample(), screen: {x: NaN, y: 0}},
    {...sample(), world: null}, {...sample(), pointerId: .5}, {...sample(), modifiers: {}}]) {
    assert.throws(() => observation.move(invalid), /INVALID_POINTER_SAMPLE/);
  }
  observation.leave();
  assert.deepEqual(events.map(({phase}) => phase), ['hover', 'leave']);
});

test('disposing inside callback stops remaining and queued events and is idempotent', () => {
  const observation = createPointerObservation();
  const stop = observation.api.onHover(() => {
    observation.move(sample('B'));
    observation.dispose();
  });
  observation.api.onHover(() => assert.fail('disposed hover'));
  observation.api.onTooltip(() => assert.fail('disposed tooltip'));
  observation.move(sample());
  observation.dispose();
  assert.equal(stop(), false);
  for (const action of [() => observation.move(sample()), () => observation.point(sample()),
    () => observation.pin(sample()), () => observation.leave(), () => observation.hasSubscribers(),
    () => observation.api.onHover(() => {}), () => observation.api.onTooltip(() => {})]) {
    assert.throws(action, /DISPOSED/);
  }
});
