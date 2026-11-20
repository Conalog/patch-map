import test from 'node:test';
import assert from 'node:assert/strict';
import {createViewport} from '../src/viewport.mjs';

function fixture(t, options = {}, box = {left: 0, top: 0, right: 100, bottom: 50}) {
  let requests = 0;
  let dead = false;
  const calls = [];
  // These regression cases exercise immediate commands explicitly. New smooth
  // navigation cases opt in, and one separate case checks the public default.
  const configured = options.viewport !== undefined && (!options.viewport || typeof options.viewport !== 'object')
    ? options : {...options, viewport: {animation: false, ...options.viewport}};
  const model = createViewport(configured, {
    bounds(input, angle) { calls.push({input, angle}); return typeof box === 'function' ? box(input, angle) : box; },
    request() { requests++; },
    alive() { if (dead) throw new Error('DISPOSED'); },
  });
  t.after(() => model.dispose());
  return {model, api: model.api, rotation: model.rotation, calls,
    get requests() { return requests; },
    publish() { model.published({...model.pending}); },
    kill() { dead = true; model.dispose(); },
  };
}

function close(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≠ ${expected}`);
}

function world(view, screen) {
  const x = (screen[0] - view.x) / view.zoom, y = (screen[1] - view.y) / view.zoom;
  return [view.cos * x + view.sin * y, -view.sin * x + view.cos * y];
}

test('legacy initial pan survives the first nonzero resize, later resizes preserve center', t => {
  const {model, api, publish} = fixture(t, {initialCamera: {pan: {x: 40, y: -30}, zoom: .05}});
  assert.equal(model.resize(0, 0), false);
  model.resize(800, 600);
  assert.equal(model.pending.x, 40);
  assert.equal(model.pending.y, -30);
  assert.equal(model.pending.zoom, .05);
  publish();
  const first = api.snapshot();
  model.resize(0, 600);
  assert.equal(model.pending.width, 800);
  model.resize(1000, 800);
  publish();
  assert.deepEqual(api.snapshot(), first);
});

test('setCamera before first size preserves screen pan and overrides initial center or deferred fit', t => {
  for (const options of [{}, {versioned: true}, {versioned: true,
    viewport: {initial: {centerWorld: [123, -40], scale: 2}}}]) {
    const {model, calls} = fixture(t, options);
    model.setCamera({pan: {x: 0, y: 0}, zoom: 1});
    model.resize(0, 0);
    model.resize(800, 600);
    assert.equal(model.pending.x, 0);
    assert.equal(model.pending.y, 0);
    assert.equal(model.pending.zoom, 1);
    assert.equal(calls.length, 0);
  }
});

test('identical pre-size setCamera cancels deferred fit without requesting a frame', t => {
  const view = fixture(t, {versioned: true});
  assert.equal(view.model.setCamera({pan: {x: 20, y: 20}, zoom: 1}), false);
  assert.equal(view.requests, 0);
  view.model.resize(800, 600);
  assert.equal(view.model.pending.x, 20);
  assert.equal(view.model.pending.y, 20);
  assert.equal(view.calls.length, 0);
});

test('pre-size panBy preserves screen translation for legacy cameras and center intent for absolute state', t => {
  for (const options of [{}, {initialCamera: {pan: {x: 40, y: -30}, zoom: .5}}, {versioned: true}]) {
    const {model, api, calls} = fixture(t, options);
    const {x, y} = model.pending;
    api.panBy([10, -20]);
    model.resize(800, 600);
    assert.equal(model.pending.x, x + 10);
    assert.equal(model.pending.y, y - 20);
    assert.equal(calls.length, 0);
  }
  const restored = fixture(t, {viewport: {initial: {centerWorld: [123, -40], scale: 2}}});
  restored.api.panBy([10, -20]);
  restored.model.resize(800, 600); restored.publish();
  assert.deepEqual(restored.api.snapshot(), {centerWorld: [118, -30], scale: 2});
});

test('default v1 auto fit runs once with 24px per-side padding', t => {
  const {model, calls, api} = fixture(t, {versioned: true});
  model.resize(0, 0);
  assert.equal(calls.length, 0);
  model.resize(248, 148);
  assert.equal(model.pending.zoom, 2);
  assert.equal(model.pending.x, 24);
  assert.equal(model.pending.y, 24);
  api.panBy([10, 20]);
  model.resize(448, 348);
  assert.equal(calls.length, 1);
  close(model.pending.x, 134);
  close(model.pending.y, 144);
});

test('absolute initial state overrides legacy camera and suppresses auto fit', t => {
  const {model, api, calls, publish} = fixture(t, {versioned: true,
    initialCamera: {pan: {x: 100, y: 100}, zoom: 5},
    viewport: {initial: {centerWorld: [123, -40], scale: 2}}});
  model.resize(800, 600);
  publish();
  assert.deepEqual(api.snapshot(), {centerWorld: [123, -40], scale: 2});
  assert.equal(calls.length, 0);
});

test('mutations compose on pending while detached snapshot reads the last submitted frame', t => {
  const {model, api, publish} = fixture(t);
  model.resize(800, 600); publish();
  const baseline = api.snapshot();
  api.panBy([10, -20]); api.panBy([30, 40]); api.zoomBy(2);
  assert.deepEqual(api.snapshot(), baseline);
  assert.equal(model.pending.zoom, 2);
  assert.equal(model.pending.x, -280);
  assert.equal(model.pending.y, -220);
  publish();
  const after = api.snapshot();
  after.centerWorld[0] = Infinity;
  assert.notEqual(api.snapshot().centerWorld[0], Infinity);
  assert.equal(api.snapshot().scale, 2);
});

test('rotation uses clockwise degrees and preserves center and cursor-anchored zoom', t => {
  const {model, api, rotation, publish} = fixture(t, {viewport: {initial: {centerWorld: [100, -50], scale: 2}}});
  model.resize(800, 600); publish();
  assert.equal(rotation.set(90), 90);
  close(model.pending.cos, 0); close(model.pending.sin, 1);
  close(model.pending.x, 300); close(model.pending.y, 100);
  const anchored = world(model.pending, [200, 100]);
  api.zoomBy(2, [200, 100]);
  const after = world(model.pending, [200, 100]);
  after.forEach((coordinate, index) => close(coordinate, anchored[index]));
  publish();
  const snapshot = api.snapshot();
  rotation.rotateBy(-450); publish();
  assert.equal(rotation.value, -360);
  api.snapshot().centerWorld.forEach((coordinate, index) => close(coordinate, snapshot.centerWorld[index]));
  assert.equal(api.snapshot().scale, snapshot.scale);
  assert.equal(rotation.reset(), 0);
});

test('focus and fit consume rotated bounds, preserve rotation, and use explicit 16px padding', t => {
  const {model, api, rotation, calls} = fixture(t, {versioned: true, initialCamera: {pan: {x: 0, y: 0}, zoom: 2}},
    (input, angle) => angle === 90 ? {left: -50, top: 0, right: 0, bottom: 100} : {left: 0, top: 0, right: 100, bottom: 50});
  model.resize(232, 132); rotation.set(90);
  assert.deepEqual(api.focus({targets: ['roof']}), {status: 'applied', changed: true});
  assert.equal(model.pending.zoom, 2);
  close(model.pending.x, 166); close(model.pending.y, -34);
  assert.deepEqual(api.fit(), {status: 'applied', changed: true});
  assert.equal(model.pending.zoom, 1);
  close(model.pending.x, 141); close(model.pending.y, 16);
  assert.equal(rotation.value, 90);
  assert.equal(calls.at(-1).angle, 90);
  assert.deepEqual(api.reset(), {status: 'applied', changed: false});
  api.fit({padding: [8, 4]});
  close(model.pending.zoom, 1.24);
});

test('empty or rejected focus is atomic and does not interrupt animation', async t => {
  const {model, api, rotation} = fixture(t, {}, input => {
    if (input.filter) input.filter({id: 'A'});
    return null;
  });
  const handle = rotation.animateTo(90);
  const before = {...model.pending};
  assert.deepEqual(api.fit({targets: []}), {status: 'empty', changed: false});
  assert.throws(() => api.focus({filter: () => { throw new Error('filter'); }}), /filter/);
  assert.throws(() => api.focus({filter: true}), /INVALID_VIEWPORT_FILTER/);
  assert.deepEqual(model.pending, before);
  assert.equal(model.animating, true);
  handle.cancel();
  assert.equal((await handle.finished).status, 'cancelled');
});

test('explicit fit before a nonzero host is deferred and recalculated for the first size', t => {
  const {model, api} = fixture(t, {versioned: true});
  api.fit({padding: 10});
  model.resize(220, 120);
  close(model.pending.zoom, 2); close(model.pending.x, 10); close(model.pending.y, 10);
});

test('configured zoom limits clamp all commands and default v1 limits expand for initial/fit', t => {
  const limited = fixture(t, {versioned: true, zoomLimits: [.5, 3], viewport: {initial: {centerWorld: [0, 0], scale: 20}}});
  limited.model.resize(5000, 5000);
  assert.equal(limited.model.pending.zoom, 3);
  limited.api.restore({centerWorld: [10, 20], scale: .01});
  assert.equal(limited.model.pending.zoom, .5);
  assert.equal(limited.api.zoomBy(.01), false);
  limited.api.fit(); assert.equal(limited.model.pending.zoom, 3);
  const expanded = fixture(t, {versioned: true});
  expanded.model.resize(10000, 10000);
  assert.ok(expanded.model.pending.zoom > 8);
  const zoom = expanded.model.pending.zoom;
  expanded.api.zoomBy(.5); expanded.api.zoomBy(2);
  close(expanded.model.pending.zoom, zoom);
});

test('invalid values and overflow leave pending state, requests, and active animation untouched', t => {
  const view = fixture(t);
  const {model, api, rotation} = view;
  rotation.animateTo(90);
  const before = {...model.pending};
  const requests = view.requests;
  for (const action of [
    () => api.panBy([1, NaN]),
    () => api.zoomBy(0), () => api.zoomBy(Infinity), () => api.zoomBy(2, [NaN, 0]),
    () => api.zoomBy(1, [, 0]),
    () => api.restore({centerWorld: [2, Infinity], scale: 1}),
    () => api.restore({centerWorld: [Number.MAX_VALUE, 0], scale: 8}),
    () => api.fit({padding: -1}), () => api.fit({padding: [1, Infinity]}),
    () => model.resize(-1, 1), () => model.setCamera({pan: {x: 0, y: NaN}, zoom: 1}),
    () => rotation.set(NaN), () => rotation.animateTo(20, {durationMs: -1}),
    () => rotation.animateTo(20, {path: 'bad'}), () => rotation.animateTo(20, {normalizeOnComplete: 1}),
  ]) {
    assert.throws(action);
    assert.deepEqual(model.pending, before);
    assert.equal(view.requests, requests);
    assert.equal(model.animating, true);
  }
});

test('animation uses existing advance loop and finishes only after final submission', async t => {
  const view = fixture(t, {viewport: {animation: true}});
  const {model, rotation, publish} = view;
  model.resize(800, 600); publish();
  const handle = rotation.animateTo(90, {durationMs: 200});
  let completed = false;
  handle.finished.then(() => { completed = true; });
  model.advance(0); model.advance(100);
  close(rotation.value, 78.75);
  publish();
  assert.equal(completed, false);
  model.advance(200);
  assert.equal(rotation.value, 90);
  assert.equal(model.animating, true);
  assert.equal(completed, false);
  publish();
  assert.deepEqual(await handle.finished, {status: 'completed', angle: 90});
  assert.equal(model.animating, false);
  assert.equal(handle.cancel(), false);
});

test('directed paths retain turns, tie clockwise, and normalize only after submission', async t => {
  const {model, rotation, publish} = fixture(t);
  const cases = [[350, 10, 'clockwise', 370], [10, 350, 'counterclockwise', -10],
    [810, 0, 'shortest', 720], [0, -180, 'shortest', 180], [0, 720, 'raw', 720],
    [360, 0, 'clockwise', 360]];
  for (const [from, target, path, expected] of cases) {
    rotation.set(from);
    const handle = rotation.animateTo(target, {path, durationMs: 0, normalizeOnComplete: true});
    assert.equal(rotation.value, expected);
    publish();
    const normalized = ((expected % 360) + 360) % 360;
    assert.deepEqual(await handle.finished, {status: 'completed', angle: normalized});
    assert.equal(rotation.value, normalized);
  }
  rotation.set(Number.MAX_VALUE);
  assert.throws(() => rotation.animateTo(0, {path: 'shortest'}), RangeError);
  assert.throws(() => rotation.rotateBy(Number.MAX_VALUE), RangeError);
  model.dispose();
});

test('only effective manual commands cancel, resize preserves animation, retarget starts at applied angle', async t => {
  const {model, api, rotation, publish} = fixture(t);
  model.resize(800, 600); publish();
  const first = rotation.animateTo(90, {durationMs: 200, animation: true});
  model.advance(0); model.advance(100);
  assert.equal(api.panBy([0, 0]), false);
  assert.equal(api.zoomBy(1), false);
  model.resize(1000, 800);
  assert.equal(model.animating, true);
  const angle = rotation.value;
  const second = rotation.animateTo(180, {durationMs: 100, animation: true});
  assert.deepEqual(await first.finished, {status: 'cancelled', angle});
  assert.equal(first.cancel(), false);
  model.advance(125); model.advance(150);
  close(rotation.value, angle + (180 - angle) * .875);
  api.panBy([1, 0]);
  assert.equal((await second.finished).status, 'cancelled');
});

test('zero duration and reduced motion jump to final angle but await submission', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
  const media = {matches: true};
  Object.defineProperty(globalThis, 'matchMedia', {configurable: true, value: () => media});
  t.after(() => original ? Object.defineProperty(globalThis, 'matchMedia', original) : delete globalThis.matchMedia);
  const {model, rotation, publish} = fixture(t, {viewport: {animation: true}});
  model.resize(800, 600);
  const first = rotation.animateTo(90);
  assert.equal(rotation.value, 90);
  assert.equal(model.animating, true);
  publish(); assert.equal((await first.finished).status, 'completed');
  media.matches = false;
  const second = rotation.animateTo(180);
  model.advance(0); model.advance(50);
  assert.ok(rotation.value < 180);
  media.matches = true;
  model.advance(60); assert.equal(rotation.value, 180);
  publish(); assert.equal((await second.finished).status, 'completed');
});

test('settled events follow submissions, coalesce for 100ms, isolate failures and expose rotated bounds', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {model, api, rotation, publish} = fixture(t);
  const events = [];
  model.resize(200, 100); publish();
  api.onSettled(value => events.push(value));
  api.panBy([1, 2]);
  t.mock.timers.tick(100); assert.equal(events.length, 0);
  publish(); t.mock.timers.tick(99); assert.equal(events.length, 0);
  api.panBy([1, 2]); publish();
  t.mock.timers.tick(99); assert.equal(events.length, 0);
  t.mock.timers.tick(1); assert.equal(events.length, 1);
  rotation.set(90); publish(); t.mock.timers.tick(100);
  const [x, y] = events.at(-1).centerWorld;
  events.at(-1).screenBounds.forEach((coordinate, index) => close(coordinate, [x - 50, y - 100, x + 50, y + 100][index]));
  const errors = [];
  t.mock.method(console, 'error', (...args) => errors.push(args));
  api.onSettled(() => { throw new Error('host'); });
  let called = false;
  const remove = api.onSettled(() => { called = true; });
  api.onSettled(() => remove());
  api.panBy([1, 0]); publish(); t.mock.timers.tick(100);
  assert.equal(called, true);
  assert.equal(errors[0][0], 'HOST_CALLBACK_FAILURE');
  model.dispose(); t.mock.timers.tick(1000);
});

test('settled notifications wait for animation completion and normalize first', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {model, api, rotation, publish} = fixture(t, {viewport: {animation: true}});
  model.resize(800, 600); publish();
  const angles = [];
  api.onSettled(() => angles.push(rotation.value));
  const handle = rotation.animateTo(720, {normalizeOnComplete: true});
  model.advance(0); model.advance(125); publish();
  t.mock.timers.tick(500); assert.deepEqual(angles, []);
  model.advance(250); publish();
  assert.deepEqual(await handle.finished, {status: 'completed', angle: 0});
  t.mock.timers.tick(100); assert.deepEqual(angles, [0]);
});

test('dispose resolves outstanding animation, clears timers and rejects every public read or mutation', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {model, api, rotation, publish, kill} = fixture(t);
  let notified = false;
  api.onSettled(() => { notified = true; });
  model.resize(800, 600); publish();
  const handle = rotation.animateTo(90, {animation: true});
  kill();
  assert.deepEqual(await handle.finished, {status: 'cancelled', angle: 0});
  assert.equal(handle.cancel(), false);
  t.mock.timers.tick(1000); assert.equal(notified, false);
  for (const operation of [() => api.snapshot(), () => api.fit(), () => api.panBy([1, 1]),
    () => api.zoomBy(2), () => api.restore({centerWorld: [0, 0], scale: 1}),
    () => rotation.value, () => rotation.set(0), () => model.resize(1, 1)]) assert.throws(operation, /DISPOSED/);
});

test('failed submission cancels at current unnormalized angle with failed status', async t => {
  const {model, rotation} = fixture(t);
  const handle = rotation.animateTo(720, {durationMs: 0, normalizeOnComplete: true});
  model.dispose('failed');
  assert.deepEqual(await handle.finished, {status: 'failed', angle: 720});
});

test('restored pre-size rotation participates in the initial v1 fit', t => {
  const {model, rotation, calls} = fixture(t, {versioned: true},
    (input, angle) => angle === 90 ? {left: -50, top: 0, right: 0, bottom: 100} : null);
  rotation.set(90);
  model.resize(148, 248);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].angle, 90);
  close(model.pending.zoom, 2);
  close(model.pending.x, 124); close(model.pending.y, 24);
});

test('a v1 snapshot below wheel defaults restores on a fresh zero-sized viewer', t => {
  const first = fixture(t, {versioned: true}, {left: -10000, top: -5000, right: 10000, bottom: 5000});
  first.model.resize(248, 148); first.publish();
  const saved = first.api.snapshot();
  assert.ok(saved.scale < .1);
  const next = fixture(t, {versioned: true});
  next.model.resize(0, 0);
  next.api.restore(saved);
  next.model.resize(800, 600); next.publish();
  assert.deepEqual(next.api.snapshot(), saved);
  next.api.zoomBy(2); next.api.zoomBy(.5);
  close(next.model.pending.zoom, saved.scale);
});

test('immediate rotation set to its current angle cancels travel without requesting a redraw', async t => {
  const view = fixture(t);
  const {model, rotation} = view;
  view.publish();
  const handle = rotation.animateTo(90, {animation: true});
  model.advance(0); model.advance(100);
  const requests = view.requests;
  const current = rotation.value;
  rotation.set(current);
  assert.equal(model.animating, false);
  assert.equal(view.requests, requests);
  assert.deepEqual(await handle.finished, {status: 'cancelled', angle: current});
});

test('finite factor overflow clamps and repeated measured sizes do not request a frame', t => {
  const view = fixture(t, {zoomLimits: [.1, 8]});
  view.model.resize(800, 600);
  view.api.panBy([.123, .456]);
  assert.equal(view.api.zoomBy(Number.MAX_VALUE), true);
  assert.equal(view.model.pending.zoom, 8);
  const before = {...view.model.pending};
  const requests = view.requests;
  assert.equal(view.api.zoomBy(Number.MAX_VALUE), false);
  assert.equal(view.model.resize(800, 600), false);
  assert.deepEqual(view.model.pending, before);
  assert.equal(view.requests, requests);
});

test('hidden page time is excluded and its visibility listener is removed on disposal', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const page = new EventTarget();
  page.hidden = false;
  Object.defineProperty(globalThis, 'document', {configurable: true, value: page});
  t.after(() => original ? Object.defineProperty(globalThis, 'document', original) : delete globalThis.document);
  const add = t.mock.method(page, 'addEventListener');
  const remove = t.mock.method(page, 'removeEventListener');
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const {model, rotation, publish} = fixture(t);
  model.resize(800, 600); publish();
  const handle = rotation.animateTo(90, {durationMs: 200, animation: true});
  model.advance(0); model.advance(50);
  const angle = rotation.value;
  page.hidden = true; now = 50; page.dispatchEvent(new Event('visibilitychange'));
  model.advance(500); assert.equal(rotation.value, angle);
  page.hidden = false; now = 1050; page.dispatchEvent(new Event('visibilitychange'));
  model.advance(1050); close(rotation.value, angle);
  model.advance(1200); publish();
  assert.deepEqual(await handle.finished, {status: 'completed', angle: 90});
  assert.equal(add.mock.callCount(), 1);
  model.dispose(); assert.equal(remove.mock.callCount(), 1);
});

test('a settled listener removed earlier in the same delivery is skipped', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {api, publish} = fixture(t);
  let called = false;
  let remove;
  api.onSettled(() => remove());
  remove = api.onSettled(() => { called = true; });
  api.panBy([1, 0]); publish();
  t.mock.timers.tick(100);
  assert.equal(called, false);
});

test('constructor rejects malformed options before installing its page listener', t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const page = new EventTarget();
  Object.defineProperty(globalThis, 'document', {configurable: true, value: page});
  t.after(() => original ? Object.defineProperty(globalThis, 'document', original) : delete globalThis.document);
  const add = t.mock.method(page, 'addEventListener');
  for (const options of [
    {zoomLimits: [0, 1]}, {zoomLimits: [2, 1]}, {zoomLimits: [1, Infinity]},
    {initialCamera: {pan: {x: 0, y: 0}, zoom: 0}},
    {viewport: null}, {viewport: {wheel: {activationModifier: 'shift'}}},
    {viewport: {initial: {centerWorld: [0, NaN], scale: 1}}},
    {viewport: {initial: {centerWorld: [Number.MAX_VALUE, 0], scale: Number.MAX_VALUE}}},
  ]) assert.throws(() => fixture(t, options));
  assert.equal(add.mock.callCount(), 0);
});

test('nonrepresentable initial camera inverses and collapsed frustums reject on construction', t => {
  for (const scale of [Number.MIN_VALUE, Number.MAX_VALUE]) {
    assert.throws(() => fixture(t, {versioned: true,
      viewport: {initial: {centerWorld: [0, 0], scale}}}), /INVALID_VIEWPORT_TRANSFORM/);
  }
  assert.throws(() => fixture(t, {
    initialCamera: {pan: {x: Number.MAX_VALUE, y: 0}, zoom: 1},
  }), /INVALID_VIEWPORT_TRANSFORM/);
});

test('derived camera rejection is atomic for commands, resize and an active animation', async t => {
  const view = fixture(t, {versioned: true, initialCamera: {pan: {x: 0, y: 0}, zoom: 1}});
  const {model, api, rotation, publish} = view;
  model.resize(800, 600); publish();
  const saved = api.snapshot();
  const handle = rotation.animateTo(90, {animation: true});
  model.advance(0); model.advance(100);
  const before = {...model.pending};
  const requests = view.requests;
  for (const operation of [
    () => api.restore({centerWorld: [0, 0], scale: Number.MIN_VALUE}),
    () => api.restore({centerWorld: [Number.MAX_VALUE, 0], scale: 1}),
    () => model.setCamera({pan: {x: 0, y: 0}, zoom: Number.MIN_VALUE}),
    () => api.panBy([Number.MAX_VALUE, 0]),
    () => model.resize(Number.MAX_VALUE, Number.MAX_VALUE),
    () => model.resize(Number.MIN_VALUE, 600),
  ]) {
    assert.throws(operation, /INVALID_VIEWPORT_TRANSFORM/);
    assert.deepEqual(model.pending, before);
    assert.deepEqual(api.snapshot(), saved);
    assert.equal(view.requests, requests);
    assert.equal(model.animating, true);
  }
  model.advance(250); publish();
  assert.equal((await handle.finished).status, 'completed');
  assert.ok(api.snapshot().centerWorld.every(Number.isFinite));
});

test('identical explicit restore before first size supersedes implicit fit and preserves absolute center', t => {
  const {model, api, calls, publish} = fixture(t, {versioned: true});
  const saved = api.snapshot();
  assert.equal(api.restore(saved), false);
  model.resize(800, 600); publish();
  assert.deepEqual(api.snapshot(), saved);
  assert.equal(calls.length, 0);
});

test('identical explicit focus before first size supersedes implicit fit and preserves absolute center', t => {
  const {model, api, calls, publish} = fixture(t, {versioned: true},
    {left: -20, right: -19, top: -20, bottom: -19});
  const saved = api.snapshot();
  assert.deepEqual(api.focus(), {status: 'applied', changed: false});
  model.resize(800, 600); publish();
  assert.deepEqual(api.snapshot(), saved);
  assert.equal(calls.length, 1);
});

test('rotation before first size matches rotation after first size for raw and absolute cameras', t => {
  const cases = [
    {initialCamera: {pan: {x: 0, y: 0}, zoom: 1}}, {},
    {viewport: {initial: {centerWorld: [123, -40], scale: 2}}},
    {versioned: true, viewport: {initial: {centerWorld: [123, -40], scale: 2}}},
  ];
  for (const options of cases) {
    const before = fixture(t, options), after = fixture(t, options);
    before.rotation.set(90); before.model.resize(800, 600); before.publish();
    after.model.resize(800, 600); after.rotation.set(90); after.publish();
    const expected = after.api.snapshot(), actual = before.api.snapshot();
    actual.centerWorld.forEach((coordinate, index) => close(coordinate, expected.centerWorld[index]));
    close(actual.scale, expected.scale);
    close(before.model.pending.x, after.model.pending.x);
    close(before.model.pending.y, after.model.pending.y);
  }
  const before = fixture(t, {versioned: true}), after = fixture(t, {versioned: true});
  for (const view of [before, after]) view.model.setCamera({pan: {x: 32, y: -17}, zoom: 2});
  before.rotation.set(45); before.rotation.set(90); before.api.panBy([7, -11]);
  before.model.resize(800, 600); before.publish();
  after.model.resize(800, 600); after.rotation.set(90); after.api.panBy([7, -11]); after.publish();
  before.api.snapshot().centerWorld.forEach((coordinate, index) => close(coordinate, after.api.snapshot().centerWorld[index]));
});

function smooth(t, options = {}, box) {
  const view = fixture(t, {...options, viewport: {animation: true, ...options.viewport}}, box);
  view.model.resize(800, 600); view.publish();
  return view;
}

test('animation is enabled by default but initialization remains immediate', t => {
  const model = createViewport({}, {bounds: () => null, request() {}, alive() {}});
  t.after(() => model.dispose());
  assert.equal(model.api.animation, true);
  model.api.panBy([100, 0]);
  model.rotation.set(90);
  assert.equal(model.pending.angle, 90);
  assert.equal(model.animating, false);
  model.resize(800, 600);
  model.published({...model.pending});
  const x = model.pending.x;
  model.api.panBy([100, 0]);
  assert.equal(model.pending.x, x);
  model.advance(0); model.advance(125);
  close(model.pending.x, x + 87.5);
  model.advance(250); model.published({...model.pending});
  close(model.pending.x, x + 100);
  assert.equal(model.animating, false);
});

test('relative commands compose destinations and rotation returns its requested target', t => {
  const {model, api, rotation, publish} = smooth(t);
  const x = model.pending.x;
  api.panBy([100, 0]); api.panBy([100, 0]);
  model.advance(0); model.advance(125);
  close(model.pending.x, x + 175);
  assert.equal(rotation.rotateBy(90), 90);
  assert.equal(rotation.rotateBy(90), 180);
  assert.equal(rotation.value, 0);
  model.advance(375); publish();
  assert.equal(rotation.value, 180);
  const expected = fixture(t);
  expected.model.resize(800, 600); expected.api.panBy([200, 0]); expected.rotation.set(180); expected.publish();
  api.snapshot().centerWorld.forEach((coordinate, index) => close(coordinate, expected.api.snapshot().centerWorld[index]));
});

test('fit then rotate retains the fitted destination center and scale', t => {
  const {model, api, rotation, publish} = smooth(t, {versioned: true, initialCamera: {pan: {x: 0, y: 0}, zoom: 1}});
  api.fit(); rotation.rotateBy(90);
  model.advance(0); model.advance(250); publish();
  close(api.snapshot().scale, 7.68);
  close(api.snapshot().centerWorld[0], 50); close(api.snapshot().centerWorld[1], 25);
  assert.equal(rotation.value, 90);
});

test('an off-center panel stays in view throughout selection fit and the return to overview', t => {
  const overview = {left: -3840, right: 3840, top: -2840, bottom: 2840};
  const panel = {left: 2490, right: 2510, top: -1820, bottom: -1780};
  const {api, model, publish} = smooth(t, {versioned: true, viewport: {initial: {centerWorld: [0, 0], scale: .1}}},
    ({targets}) => targets ? panel : overview);
  const initialZoom = model.pending.zoom, fittedZoom = (600 - 32) / 40;
  for (const [returning, start] of [[false, 0], [true, 500]]) {
    if (returning) api.reset();
    else api.fit({targets: 'panel'});
    for (const elapsed of [0, 16, 100, 200, 300, 399, 400]) {
      model.advance(start + elapsed); publish();
      const {x, y, zoom} = model.pending;
      const fraction = elapsed / 400;
      const progress = fraction ** 2 * (3 - 2 * fraction);
      const overviewFraction = returning ? progress : 1 - progress;
      // The same panel travels between its original screen offset and the center in both directions.
      close(x + 2500 * zoom - 400, 250 * overviewFraction);
      close(y - 1800 * zoom - 300, -180 * overviewFraction);
      close(Math.log(zoom / initialZoom) / Math.log(fittedZoom / initialZoom), 1 - overviewFraction);
    }
  }
});

test('fit timing follows the zoom ratio from the current view, including pan-only fits', t => {
  const cases = [
    [1, 320], [1.5, 320], [2, 320], [2 ** 1.5, 330],
    [4, 340], [1 / 8, 360], [32, 400], [64, 400],
  ];
  for (const [ratio, duration] of cases) {
    const halfWidth = 400 / ratio;
    const {model, api, publish} = smooth(t, {versioned: true, viewport: {initial: {centerWorld: [0, 0], scale: 1}}},
      {left: 100 - halfWidth, right: 100 + halfWidth, top: -1, bottom: 1});
    // Fit must time the journey from the visible scale, even if a button zoom was just requested.
    api.zoomBy(3);
    api.fit({targets: 'panel', padding: 0});
    model.advance(0); model.advance(duration / 4); publish();
    const quarterProgress = 5 / 32;
    if (ratio === 1) close(api.snapshot().centerWorld[0], 100 * quarterProgress);
    else close(api.snapshot().scale, ratio ** quarterProgress);
    model.advance(duration - 1); publish();
    assert.equal(model.animating, true);
    model.advance(duration); publish();
    assert.equal(model.animating, false);
    close(api.snapshot().scale, ratio);
    close(api.snapshot().centerWorld[0], 100);
  }
});

test('animated zoom retains the same cursor world point at every intermediate scale', t => {
  const {model, api, rotation, publish} = smooth(t);
  rotation.set(37, {animation: false}); publish();
  const cursor = [211, 157], anchor = world(model.pending, cursor);
  api.zoomBy(2, cursor); api.zoomBy(2, cursor);
  for (const now of [0, 16, 50, 125, 200, 250]) {
    model.advance(now);
    world(model.pending, cursor).forEach((coordinate, index) => close(coordinate, anchor[index]));
    if (now > 0 && now < 250) assert.ok(model.pending.zoom > 1 && model.pending.zoom < 4);
  }
  publish(); close(model.pending.zoom, 4);
});

test('wheel deltas accumulate at each cursor before the next frame, without an animation tail', t => {
  const {model, api, rotation, publish} = smooth(t);
  rotation.set(37, {animation: false}); publish();
  const initial = api.snapshot();
  let zoom = initial.scale;
  for (const [factor, cursor] of [[1.05, [110, 170]], [1.02, [120, 175]], [.96, [127, 180]]]) {
    const anchor = world(model.pending, cursor);
    assert.equal(model.wheelZoomBy(factor, cursor), true);
    zoom *= factor;
    close(model.pending.zoom, zoom);
    world(model.pending, cursor).forEach((coordinate, axis) => close(coordinate, anchor[axis]));
  }
  assert.deepEqual(api.snapshot(), initial);
  publish(); close(api.snapshot().scale, zoom);
  assert.equal(model.animating, false);
  assert.equal(model.advance(500), false);
});

test('wheel takes over the displayed scale and rotation during a camera transition', async t => {
  const {model, api, rotation, publish} = smooth(t);
  api.restore({centerWorld: [200, 100], scale: 4});
  const handle = rotation.animateTo(90);
  model.advance(0); model.advance(50); publish();
  const before = {...model.pending}, cursor = [140, 210], anchor = world(before, cursor);
  assert.equal(model.wheelZoomBy(.98, cursor), true);
  assert.equal(model.animating, false);
  close(model.pending.zoom, before.zoom * .98);
  close(model.pending.angle, before.angle);
  world(model.pending, cursor).forEach((coordinate, axis) => close(coordinate, anchor[axis]));
  assert.deepEqual(await handle.finished, {status: 'cancelled', angle: before.angle});
});

test('wheel consumes a delta that reaches the queued zoom before the command starts', t => {
  const {model, api} = smooth(t);
  const cursor = [110, 170];
  api.zoomBy(2, cursor);
  assert.equal(model.wheelZoomBy(2, cursor), true);
  close(model.pending.zoom, 2);
  assert.equal(model.animating, false);
});

test('an idle frame timestamp does not instantly finish a later navigation command', t => {
  const {model, api} = smooth(t);
  model.advance(0);
  const x = model.pending.x;
  api.panBy([100, 0]);
  model.advance(10000);
  assert.equal(model.pending.x, x);
  model.advance(10016);
  assert.ok(model.pending.x > x && model.pending.x < x + 100);
});

test('per-command animation overrides cover every navigation entry point and zoom overload', t => {
  const actions = [
    view => view.api.focus({animation: false}),
    view => view.api.fit({animation: false}),
    view => view.api.reset({animation: false}),
    view => view.api.panBy([10, 20], {animation: false}),
    view => view.api.zoomBy(2, {animation: false}),
    view => view.api.zoomBy(2, [100, 100], {animation: false}),
    view => view.api.restore({centerWorld: [5, 10], scale: 2}, {animation: false}),
    view => view.rotation.set(90, {animation: false}),
    view => view.rotation.rotateBy(90, {animation: false}),
    view => { view.rotation.set(90, {animation: false}); view.rotation.reset({animation: false}); },
    view => view.model.setCamera({pan: {x: 100, y: 200}, zoom: 2, animation: false}),
  ];
  for (const action of actions) {
    const view = smooth(t);
    action(view);
    assert.equal(view.model.animating, false);
  }
  const view = fixture(t); view.model.resize(800, 600); view.publish();
  view.api.panBy([100, 0], {animation: true});
  assert.equal(view.model.animating, true);
});

test('turning animation off finishes its destination and handle after submission, then settles', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {model, api, rotation, publish} = smooth(t);
  const angles = [];
  api.onSettled(() => angles.push(rotation.value));
  const handle = rotation.animateTo(720, {normalizeOnComplete: true});
  model.advance(0); model.advance(100); publish();
  api.animation = false;
  assert.equal(rotation.value, 720);
  assert.equal(model.animating, true);
  t.mock.timers.tick(500); assert.deepEqual(angles, []);
  publish();
  assert.deepEqual(await handle.finished, {status: 'completed', angle: 0});
  assert.equal(model.animating, false);
  t.mock.timers.tick(100); assert.deepEqual(angles, [0]);
  api.animation = true;
  api.panBy([100, 0]); assert.equal(model.animating, true);
});

test('an immediate repeat of an outstanding absolute destination snaps instead of returning early', t => {
  for (const action of [
    (view, animation) => view.api.fit({animation}),
    (view, animation) => view.rotation.set(90, {animation}),
    (view, animation) => view.model.setCamera({pan: {x: 100, y: 200}, zoom: 2, animation}),
  ]) {
    const view = smooth(t);
    action(view, true);
    view.model.advance(0); view.model.advance(50);
    assert.equal(view.model.animating, true);
    action(view, false);
    assert.equal(view.model.animating, false);
  }
});

test('drag pan interrupts from the visible sample rather than the outstanding destination', async t => {
  const {model, rotation, publish} = smooth(t);
  const handle = rotation.animateTo(90);
  model.advance(0); model.advance(100); publish();
  const before = {...model.pending};
  model.dragPanBy([11, -7]);
  close(model.pending.x, before.x + 11); close(model.pending.y, before.y - 7);
  close(model.pending.angle, before.angle);
  assert.equal(model.animating, false);
  assert.deepEqual(await handle.finished, {status: 'cancelled', angle: before.angle});
});

test('resizing an animated camera immediately preserves current center and retains its destination', t => {
  const {model, api, rotation, publish} = smooth(t);
  api.restore({centerWorld: [100, 50], scale: 2}); rotation.set(90);
  model.advance(0); model.advance(100); publish();
  const before = api.snapshot();
  model.resize(1200, 800); publish();
  api.snapshot().centerWorld.forEach((coordinate, axis) => close(coordinate, before.centerWorld[axis]));
  close(api.snapshot().scale, before.scale);
  model.advance(250); publish();
  close(api.snapshot().centerWorld[0], 100); close(api.snapshot().centerWorld[1], 50);
  close(api.snapshot().scale, 2); close(rotation.value, 90);
});

test('directed rotation retargeting uses displayed angle rather than the previous destination', async t => {
  const {model, rotation, publish} = smooth(t);
  const first = rotation.animateTo(-300);
  model.advance(0); model.advance(3);
  const displayed = rotation.value;
  assert.ok(displayed < 0 && displayed > -20);
  const second = rotation.animateTo(10, {path: 'clockwise'});
  assert.deepEqual(await first.finished, {status: 'cancelled', angle: displayed});
  model.advance(19);
  assert.ok(rotation.value > displayed && rotation.value < 10);
  model.advance(253); publish();
  assert.deepEqual(await second.finished, {status: 'completed', angle: 10});
});

test('invalid animation controls reject atomically without interrupting a camera transition', t => {
  assert.throws(() => smooth(t, {viewport: {animation: null}}), /INVALID_VIEWPORT_ANIMATION/);
  const view = smooth(t), {model, api, rotation} = view;
  api.panBy([100, 0]); model.advance(0); model.advance(100);
  const before = {...model.pending}, requests = view.requests;
  for (const action of [
    () => { api.animation = null; },
    () => api.panBy([1, 2], {animation: 1}),
    () => api.zoomBy(2, {animation: null}),
    () => api.fit({animation: 'yes'}),
    () => api.restore({centerWorld: [1, 2], scale: 2}, {animation: 0}),
    () => rotation.set(90, {animation: null}),
    () => rotation.animateTo(90, {animation: 1}),
    () => model.setCamera({pan: {x: 1, y: 2}, zoom: 2, animation: null}),
  ]) {
    assert.throws(action, /INVALID_VIEWPORT_ANIMATION/);
    assert.deepEqual(model.pending, before); assert.equal(view.requests, requests);
    assert.equal(model.animating, true);
  }
});

test('pre-size animateTo preserves the raw camera center and finalizes its resized normalized target', async t => {
  for (const angle of [90, 720]) {
    const view = fixture(t, {initialCamera: {pan: {x: 0, y: 0}, zoom: 1}});
    const handle = view.rotation.animateTo(angle, {animation: true, durationMs: 0, normalizeOnComplete: true});
    view.model.resize(800, 600); view.publish();
    close(view.api.snapshot().centerWorld[0], 400); close(view.api.snapshot().centerWorld[1], 300);
    assert.deepEqual(await handle.finished, {status: 'completed', angle: angle % 360});
    assert.equal(view.model.animating, false);
  }
});

test('a fresh same-turn command burst after idle does not reuse the previous transition timestamp', t => {
  const {model, rotation, publish} = smooth(t);
  rotation.rotateBy(90); model.advance(0); model.advance(250); publish();
  assert.equal(rotation.value, 90);
  rotation.rotateBy(90); rotation.rotateBy(90);
  model.advance(1250);
  assert.equal(rotation.value, 90);
  model.advance(1266);
  assert.ok(rotation.value > 90 && rotation.value < 270);
  model.advance(1500); publish(); assert.equal(rotation.value, 270);
});

test('camera animation respects reduced motion initially and when changed during travel', t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
  const media = {matches: true};
  Object.defineProperty(globalThis, 'matchMedia', {configurable: true, value: () => media});
  t.after(() => original ? Object.defineProperty(globalThis, 'matchMedia', original) : delete globalThis.matchMedia);
  const {model, api, publish} = smooth(t);
  api.panBy([100, 0]); assert.equal(model.animating, false);
  const first = model.pending.x;
  media.matches = false;
  api.panBy([100, 0]); api.zoomBy(2);
  model.advance(0); model.advance(100); publish();
  assert.ok(model.pending.zoom > 1 && model.pending.zoom < 2);
  media.matches = true;
  model.advance(116); publish();
  assert.equal(model.pending.zoom, 2);
  assert.equal(model.animating, false);
  assert.notEqual(model.pending.x, first);
});

test('resizing during anchored zoom preserves current center and shifts the retained anchor with the host center', t => {
  const {model, api, publish} = smooth(t);
  const cursor = [100, 150], fixed = world(model.pending, cursor);
  api.zoomBy(2, cursor); model.advance(0); model.advance(100); publish();
  const before = api.snapshot();
  model.resize(1200, 800); publish();
  api.snapshot().centerWorld.forEach((coordinate, axis) => close(coordinate, before.centerWorld[axis]));
  model.advance(150);
  world(model.pending, [300, 250]).forEach((coordinate, axis) => close(coordinate, fixed[axis]));
  model.advance(250); publish();
  close(model.pending.zoom, 2);
});

test('rotation value assignment uses the default and immediate animateTo override still waits for publication', async t => {
  const {model, api, rotation, publish} = smooth(t);
  rotation.value = 90;
  assert.equal(rotation.value, 0); assert.equal(model.animating, true);
  const handle = rotation.animateTo(180, {animation: false});
  assert.equal(rotation.value, 180); assert.equal(model.animating, true);
  publish(); assert.deepEqual(await handle.finished, {status: 'completed', angle: 180});
  api.animation = false;
  rotation.value = 0;
  assert.equal(rotation.value, 0); assert.equal(model.animating, false);
});

test('stopping at the already submitted pose still settles the cancelled viewport burst', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  for (const [rotate, stop] of [
    [false, view => view.model.setCamera({pan: {x: view.model.pending.x, y: view.model.pending.y}, zoom: view.model.pending.zoom, animation: false})],
    [false, view => view.api.restore(view.api.snapshot(), {animation: false})],
    [true, view => view.rotation.set(view.rotation.value, {animation: false})],
  ]) {
    const view = smooth(t);
    let settled = 0;
    view.api.onSettled(() => settled++);
    // Both position and rotation destinations differ, but no new sample has
    // been submitted when the host returns to the displayed pose.
    if (rotate) view.rotation.set(90);
    else view.api.panBy([100, 0]);
    stop(view);
    assert.equal(view.model.animating, false);
    t.mock.timers.tick(100);
    assert.equal(settled, 1);
  }
});

test('pre-size rotation handle adopts initial v1 auto fit and completes on its first fitted submission', async t => {
  const view = fixture(t, {versioned: true, viewport: {animation: true}});
  const handle = view.rotation.animateTo(90, {normalizeOnComplete: true});
  view.model.resize(800, 600); view.publish();
  assert.equal(view.model.animating, false);
  assert.deepEqual(await handle.finished, {status: 'completed', angle: 90});
  const expected = fixture(t, {versioned: true});
  expected.rotation.set(90); expected.model.resize(800, 600); expected.publish();
  assert.deepEqual(view.api.snapshot(), expected.api.snapshot());
});

test('a submitted zero-host placeholder remains initialization until the first measured size', async t => {
  const view = fixture(t, {versioned: true, viewport: {animation: true}});
  view.model.resize(0, 0); view.publish();
  const handle = view.rotation.animateTo(450, {normalizeOnComplete: true});
  assert.equal(view.rotation.value, 450);
  view.model.advance(0); view.model.advance(125);
  assert.equal(view.rotation.value, 450);
  view.model.resize(800, 600); view.publish();
  assert.equal(view.model.animating, false);
  assert.deepEqual(await handle.finished, {status: 'completed', angle: 90});
  const fitted = view.api.snapshot();
  view.model.advance(500); view.publish();
  assert.deepEqual(view.api.snapshot(), fitted);
});
