import test from 'node:test';
import assert from 'node:assert/strict';
import {createViewport} from '../src/viewport.mjs';

// Use the raw diagnostic camera for projection cases; pass {} to test auto fit.
const initialCamera = {pan: {x: 20, y: 20}, zoom: 1};

function fixture(t, options = {initialCamera}, box = {left: 0, top: 0, right: 100, bottom: 50}, geometryPending = false) {
  let requests = 0;
  let dead = false;
  const calls = [];
  // These regression cases exercise immediate commands explicitly. New smooth
  // navigation cases opt in, and one separate case checks the public default.
  const configured = options.camera !== undefined && (!options.camera || typeof options.camera !== 'object' || Array.isArray(options.camera))
    ? options : {...options, camera: {animate: false, ...options.camera}};
  const model = createViewport(configured, {
    geometryPending,
    bounds(input, angle) { calls.push({input, angle}); return typeof box === 'function' ? box(input, angle) : box; },
    request() { requests++; },
    alive() { if (dead) throw new Error('DISPOSED'); },
  });
  t.after(() => model.dispose());
  return {model, camera: model.camera, calls,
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

test('explicit initial pan survives the first nonzero resize, later resizes preserve center', t => {
  const {model, camera, publish} = fixture(t, {initialCamera: {pan: {x: 40, y: -30}, zoom: .05}});
  assert.equal(model.resize(0, 0), false);
  model.resize(800, 600);
  assert.equal(model.pending.x, 40);
  assert.equal(model.pending.y, -30);
  assert.equal(model.pending.zoom, .05);
  publish();
  const first = camera.getState();
  model.resize(0, 600);
  assert.equal(model.pending.width, 800);
  model.resize(1000, 800);
  publish();
  assert.deepEqual(camera.getState(), first);
});

test('setCamera before first size preserves screen pan and overrides initial center or deferred fit', t => {
  for (const options of [{initialCamera}, {}, {
    camera: {initial: {center: [123, -40], zoom: 2, rotation: 0}}}]) {
    const {model, calls, camera} = fixture(t, options);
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
  const view = fixture(t, {});
  assert.equal(view.model.setCamera({pan: {x: 20, y: 20}, zoom: 1}), false);
  assert.equal(view.requests, 0);
  view.model.resize(800, 600);
  assert.equal(view.model.pending.x, 20);
  assert.equal(view.model.pending.y, 20);
  assert.equal(view.calls.length, 0);
});

test('pre-size panBy preserves screen translation for explicit initial cameras and center intent for absolute state', t => {
  for (const options of [{initialCamera}, {initialCamera: {pan: {x: 40, y: -30}, zoom: .5}}, {}]) {
    const {model, camera, calls} = fixture(t, options);
    const {x, y} = model.pending;
    camera.panBy([10, -20]);
    model.resize(800, 600);
    assert.equal(model.pending.x, x + 10);
    assert.equal(model.pending.y, y - 20);
    assert.equal(calls.length, 0);
  }
  const restored = fixture(t, {camera: {initial: {center: [123, -40], zoom: 2, rotation: 0}}});
  restored.camera.panBy([10, -20]);
  restored.model.resize(800, 600); restored.publish();
  assert.deepEqual(restored.camera.getState(), {center: [118, -30], zoom: 2, rotation: 0});
});

test('default v1 auto fit runs once with 24px per-side padding', t => {
  const {model, calls, camera} = fixture(t, {});
  model.resize(0, 0);
  assert.equal(calls.length, 0);
  model.resize(248, 148);
  assert.equal(model.pending.zoom, 2);
  assert.equal(model.pending.x, 24);
  assert.equal(model.pending.y, 24);
  camera.panBy([10, 20]);
  model.resize(448, 348);
  assert.equal(calls.length, 1);
  close(model.pending.x, 134);
  close(model.pending.y, 144);
});

test('absolute initial state overrides initialCamera and suppresses auto fit', t => {
  const {model, camera, calls, publish} = fixture(t, {
    initialCamera: {pan: {x: 100, y: 100}, zoom: 5},
    camera: {initial: {center: [123, -40], zoom: 2, rotation: 0}}});
  model.resize(800, 600);
  publish();
  assert.deepEqual(camera.getState(), {center: [123, -40], zoom: 2, rotation: 0});
  assert.equal(calls.length, 0);
});

test('mutations compose on pending while detached snapshot reads the last submitted frame', t => {
  const {model, camera, publish} = fixture(t);
  model.resize(800, 600); publish();
  const baseline = camera.getState();
  camera.panBy([10, -20]); camera.panBy([30, 40]); camera.zoomBy(2);
  assert.deepEqual(camera.getState(), baseline);
  assert.equal(model.pending.zoom, 2);
  assert.equal(model.pending.x, -280);
  assert.equal(model.pending.y, -220);
  publish();
  const after = camera.getState();
  after.center[0] = Infinity;
  assert.notEqual(camera.getState().center[0], Infinity);
  assert.equal(camera.getState().zoom, 2);
});

test('rotation uses clockwise degrees and preserves center and cursor-anchored zoom', t => {
  const {model, camera, publish} = fixture(t, {camera: {initial: {center: [100, -50], zoom: 2, rotation: 0}}});
  model.resize(800, 600); publish();
  assert.equal(camera.rotateBy(90 - model.pending.angle), 90);
  close(model.pending.cos, 0); close(model.pending.sin, 1);
  close(model.pending.x, 300); close(model.pending.y, 100);
  const anchored = world(model.pending, [200, 100]);
  camera.zoomBy(2, {anchor: [200, 100]});
  const after = world(model.pending, [200, 100]);
  after.forEach((coordinate, index) => close(coordinate, anchored[index]));
  publish();
  const snapshot = camera.getState();
  camera.rotateBy(-450); publish();
  assert.equal(model.pending.angle, -360);
  camera.getState().center.forEach((coordinate, index) => close(coordinate, snapshot.center[index]));
  assert.equal(camera.getState().zoom, snapshot.zoom);
  assert.equal(camera.rotateBy(-model.pending.angle), 0);
});

test('focus and fit consume rotated bounds, preserve rotation, and use explicit 16px padding', t => {
  const {model, camera, calls} = fixture(t, {initialCamera: {pan: {x: 0, y: 0}, zoom: 2}},
    (input, angle) => angle === 90 ? {left: -50, top: 0, right: 0, bottom: 100} : {left: 0, top: 0, right: 100, bottom: 50});
  model.resize(232, 132); camera.rotateBy(90 - model.pending.angle);
  assert.deepEqual(camera.focus(['roof']), {status: 'applied', changed: true});
  assert.equal(model.pending.zoom, 2);
  close(model.pending.x, 166); close(model.pending.y, -34);
  assert.deepEqual(camera.fit(), {status: 'applied', changed: true});
  assert.equal(model.pending.zoom, 1);
  close(model.pending.x, 141); close(model.pending.y, 16);
  assert.equal(model.pending.angle, 90);
  assert.equal(calls.at(-1).angle, 90);
  assert.deepEqual(camera.fit(), {status: 'applied', changed: false});
  camera.fit(undefined, {padding: [8, 4]});
  close(model.pending.zoom, 1.24);
});

test('empty or rejected focus is atomic and does not interrupt animate', async t => {
  const {model, camera} = fixture(t, {}, input => {
    if (input.filter) input.filter({id: 'A'});
    return null;
  });
  const handle = camera.rotateTo(90);
  const before = {...model.pending};
  assert.deepEqual(camera.fit([]), {status: 'empty', changed: false});
  assert.throws(() => camera.focus(undefined, {filter: () => { throw new Error('filter'); }}), /filter/);
  assert.throws(() => camera.focus(undefined, {filter: true}), /INVALID_VIEWPORT_FILTER/);
  assert.deepEqual(model.pending, before);
  assert.equal(model.animating, true);
  handle.cancel();
  assert.equal((await handle.finished).status, 'cancelled');
});

test('explicit fit before a nonzero host is deferred and recalculated for the first size', t => {
  const {model, camera} = fixture(t, {});
  camera.fit(undefined, {padding: 10});
  model.resize(220, 120);
  close(model.pending.zoom, 2); close(model.pending.x, 10); close(model.pending.y, 10);
});

test('reentrant focus filters measure and apply a single camera basis', t => {
  const {model, camera, publish} = fixture(t, {initialCamera}, (input, angle) => {
    input.filter?.({id:'a',kind:'object',visible:true});
    assert.equal(angle,0);
    return {left:90,top:40,right:110,bottom:60};
  });
  model.resize(320,200);
  publish();
  let calls = 0;
  assert.deepEqual(camera.focus('a',{filter() {
    calls++;
    camera.rotateBy(90);
    return true;
  }}),{status:'applied',changed:true});
  publish();
  assert.equal(calls,1);
  assert.deepEqual(camera.getState(),{center:[100,50],zoom:1,rotation:0});
});

test('startup focus remeasures prepared text geometry and retains relative camera commands', t => {
  let width = 200;
  let filterCalls = 0;
  const {model, camera, publish} = fixture(t, {initialCamera}, input => {
    assert.equal(input.filter({id:'label',kind:'object',visible:true}),true);
    return {left:0,top:0,right:width,bottom:20};
  }, true);
  camera.focus('label',{filter() { filterCalls++; return true; }});
  camera.panBy([20,10]);
  camera.rotateBy(90);
  width = 100;
  model.geometryReady();
  model.resize(320,200);
  publish();
  assert.equal(filterCalls,1);
  const state = camera.getState();
  close(state.center[0],30);
  close(state.center[1],0);
  assert.equal(state.rotation,90);
  model.geometryReady();
  assert.equal(filterCalls,1);
});

test('startup focus keeps a later pan and zoom-limit change when geometry is unchanged', t => {
  const {model, camera, publish} = fixture(t, {},
    {left:90,top:0,right:110,bottom:20}, true);
  camera.focus('label');
  camera.panBy([20,0]);
  camera.configure({zoomLimits:[.2,.5]});
  model.geometryReady();
  model.resize(320,200);
  publish();
  assert.deepEqual(camera.getState(), {center:[80,10],zoom:.5,rotation:0});
});

test('startup fit corrects measured geometry using the original zoom policy', t => {
  let width = 200;
  const {model, camera, publish} = fixture(t, {},
    () => ({left:0,top:0,right:width,bottom:20}), true);
  camera.fit('label');
  camera.panBy([.1,0]);
  camera.configure({zoomLimits:[.002,.003]});
  width = 100;
  model.geometryReady();
  model.resize(320,200);
  publish();
  const {center,zoom} = camera.getState();
  close(center[0],40);
  close(center[1],10);
  close(zoom,.003);
});

test('an absolute startup camera state overrides a pending text geometry correction', t => {
  let width = 200;
  const {model, camera, publish} = fixture(t, {initialCamera},
    () => ({left:0,top:0,right:width,bottom:20}), true);
  camera.focus('label');
  camera.setState({center:[13,27],zoom:2,rotation:45});
  width = 100;
  model.geometryReady();
  model.resize(320,200);
  publish();
  const state = camera.getState();
  close(state.center[0],13);
  close(state.center[1],27);
  assert.equal(state.zoom,2);
  assert.equal(state.rotation,45);
});

test('startup text correction retains a rotation handle until its corrected frame is published', async t => {
  let width = 200;
  const {model, camera, publish} = fixture(t, {initialCamera},
    () => ({left:0,top:0,right:width,bottom:20}), true);
  camera.focus('label');
  const rotation = camera.rotateTo(90,{animate:false});
  width = 100;
  model.geometryReady();
  model.resize(320,200);
  publish();
  assert.deepEqual(await rotation.finished,{status:'completed',angle:90});
  const state = camera.getState();
  close(state.center[0],50);
  close(state.center[1],10);
});

test('startup geometry correction keeps a later relative zoom within configured limits', t => {
  let width = 200;
  const {model, camera, publish} = fixture(t, {camera:{zoomLimits:[.001,8]}},
    () => ({left:0,top:0,right:width,bottom:20}), true);
  camera.fit('label');
  camera.zoomBy(10000);
  assert.equal(model.pending.zoom,8);
  width = 100;
  model.geometryReady();
  model.resize(320,200);
  publish();
  assert.equal(camera.getState().zoom,8);
  close(camera.getState().center[0],50);
});

test('a reentrant focus filter can narrow zoom limits without restoring the old zoom', t => {
  const {model, camera, publish} = fixture(t, {initialCamera}, input => {
    input.filter?.({id:'a',kind:'object',visible:true});
    return {left:90,top:40,right:110,bottom:60};
  });
  model.resize(320,200);
  publish();
  camera.focus('a',{filter() {
    camera.configure({zoomLimits:[.2,.5]});
    return true;
  }});
  publish();
  assert.deepEqual(camera.getState(),{center:[100,50],zoom:.5,rotation:0});
});

test('configured zoom limits clamp all commands and default v1 limits expand for initial/fit', t => {
  const limited = fixture(t, {camera: {zoomLimits: [.5, 3], initial: {center: [0, 0], zoom: 20, rotation: 0}}});
  limited.model.resize(5000, 5000);
  assert.equal(limited.model.pending.zoom, 3);
  limited.camera.setState({center: [10, 20], zoom: .01, rotation: 0});
  assert.equal(limited.model.pending.zoom, .5);
  assert.equal(limited.camera.zoomBy(.01), false);
  limited.camera.fit(); assert.equal(limited.model.pending.zoom, 3);
  const expanded = fixture(t, {});
  expanded.model.resize(10000, 10000);
  assert.ok(expanded.model.pending.zoom > 8);
  const zoom = expanded.model.pending.zoom;
  expanded.camera.zoomBy(.5); expanded.camera.zoomBy(2);
  close(expanded.model.pending.zoom, zoom);
});

test('invalid values and overflow leave pending state, requests, and active animation untouched', t => {
  const view = fixture(t);
  const {model, camera} = view;
  camera.rotateTo(90);
  const before = {...model.pending};
  const requests = view.requests;
  for (const action of [
    () => camera.panBy([1, NaN]),
    () => camera.zoomBy(0), () => camera.zoomBy(Infinity), () => camera.zoomBy(2, {anchor: [NaN, 0]}),
    () => camera.zoomBy(1, {anchor: [, 0]}),
    () => camera.setState({center: [2, Infinity], zoom: 1, rotation: 0}),
    () => camera.setState({center: [Number.MAX_VALUE, 0], zoom: 8, rotation: 0}),
    () => camera.fit(undefined, {padding: -1}), () => camera.fit(undefined, {padding: [1, Infinity]}),
    () => model.resize(-1, 1), () => model.setCamera({pan: {x: 0, y: NaN}, zoom: 1}),
    () => camera.rotateBy(NaN - model.pending.angle), () => camera.rotateTo(20, {durationMs: -1}),
    () => camera.rotateTo(20, {path: 'bad'}),
  ]) {
    assert.throws(action);
    assert.deepEqual(model.pending, before);
    assert.equal(view.requests, requests);
    assert.equal(model.animating, true);
  }
});

test('animation uses existing advance loop and finishes only after final submission', async t => {
  const view = fixture(t, {camera: {animate: true}});
  const {model, publish, camera} = view;
  model.resize(800, 600); publish();
  const handle = camera.rotateTo(90, {durationMs: 200});
  let completed = false;
  handle.finished.then(() => { completed = true; });
  model.advance(0); model.advance(100);
  close(model.pending.angle, 78.75);
  publish();
  assert.equal(completed, false);
  model.advance(200);
  assert.equal(model.pending.angle, 90);
  assert.equal(model.animating, true);
  assert.equal(completed, false);
  publish();
  assert.deepEqual(await handle.finished, {status: 'completed', angle: 90});
  assert.equal(model.animating, false);
  assert.equal(handle.cancel(), false);
});

test('directed paths normalize only after submission and raw paths retain turns', async t => {
  const {model, publish, camera} = fixture(t);
  const cases = [[350, 10, 'clockwise', 370, 10], [10, 350, 'counterclockwise', -10, 350],
    [810, 0, 'shortest', 720, 0], [0, -180, 'shortest', 180, 180],
    [360, 0, 'clockwise', 360, 0], [0, 720, 'raw', 720, 720],
    [0, -450, undefined, -450, -450]];
  for (const [from, target, path, submitted, completed] of cases) {
    camera.rotateBy(from - model.pending.angle);
    const handle = camera.rotateTo(target, {path, durationMs: 0});
    assert.equal(model.pending.angle, submitted);
    publish();
    assert.deepEqual(await handle.finished, {status: 'completed', angle: completed});
    assert.equal(model.pending.angle, completed);
    assert.equal(camera.getState().rotation, completed);
  }
  camera.rotateBy(Number.MAX_VALUE - model.pending.angle);
  assert.throws(() => camera.rotateTo(0, {path: 'shortest'}), RangeError);
  assert.throws(() => camera.rotateBy(Number.MAX_VALUE), RangeError);
  model.dispose();
});

test('only effective manual commands cancel, resize preserves animate, retarget starts at applied angle', async t => {
  const {model, camera, publish} = fixture(t);
  model.resize(800, 600); publish();
  const first = camera.rotateTo(90, {durationMs: 200, animate: true});
  model.advance(0); model.advance(100);
  assert.equal(camera.panBy([0, 0]), false);
  assert.equal(camera.zoomBy(1), false);
  model.resize(1000, 800);
  assert.equal(model.animating, true);
  const angle = model.pending.angle;
  const second = camera.rotateTo(180, {durationMs: 100, animate: true});
  assert.deepEqual(await first.finished, {status: 'cancelled', angle});
  assert.equal(first.cancel(), false);
  model.advance(125); model.advance(150);
  close(model.pending.angle, angle + (180 - angle) * .875);
  camera.panBy([1, 0]);
  assert.equal((await second.finished).status, 'cancelled');
});

test('zero duration and reduced motion jump to final angle but await submission', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
  const media = {matches: true};
  Object.defineProperty(globalThis, 'matchMedia', {configurable: true, value: () => media});
  t.after(() => original ? Object.defineProperty(globalThis, 'matchMedia', original) : delete globalThis.matchMedia);
  const {model, publish, camera} = fixture(t, {camera: {animate: true}});
  model.resize(800, 600);
  const first = camera.rotateTo(90);
  assert.equal(model.pending.angle, 90);
  assert.equal(model.animating, true);
  publish(); assert.equal((await first.finished).status, 'completed');
  media.matches = false;
  const second = camera.rotateTo(180);
  model.advance(0); model.advance(50);
  assert.ok(model.pending.angle < 180);
  media.matches = true;
  model.advance(60); assert.equal(model.pending.angle, 180);
  publish(); assert.equal((await second.finished).status, 'completed');
});

test('settled events follow submissions, coalesce for 100ms, isolate failures and expose rotated bounds', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {model, camera, publish} = fixture(t);
  const events = [];
  model.resize(200, 100); publish();
  model.onSettled(value => events.push(value));
  camera.panBy([1, 2]);
  t.mock.timers.tick(100); assert.equal(events.length, 0);
  publish(); t.mock.timers.tick(99); assert.equal(events.length, 0);
  camera.panBy([1, 2]); publish();
  t.mock.timers.tick(99); assert.equal(events.length, 0);
  t.mock.timers.tick(1); assert.equal(events.length, 1);
  camera.rotateBy(90 - model.pending.angle); publish(); t.mock.timers.tick(100);
  const [x, y] = events.at(-1).camera.center;
  events.at(-1).worldBounds.forEach((coordinate, index) => close(coordinate, [x - 50, y - 100, x + 50, y + 100][index]));
  const errors = [];
  t.mock.method(console, 'error', (...args) => errors.push(args));
  model.onSettled(() => { throw new Error('host'); });
  let called = false;
  const remove = model.onSettled(() => { called = true; });
  model.onSettled(() => remove());
  camera.panBy([1, 0]); publish(); t.mock.timers.tick(100);
  assert.equal(called, true);
  assert.equal(errors[0][0], 'HOST_CALLBACK_FAILURE');
  model.dispose(); t.mock.timers.tick(1000);
});

test('settled notifications wait for animation completion and normalize first', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {model, camera, publish} = fixture(t, {camera: {animate: true}});
  model.resize(800, 600); publish();
  const angles = [];
  model.onSettled(() => angles.push(model.pending.angle));
  camera.rotateBy(630, {animate: false}); publish();
  const handle = camera.rotateTo(0, {path: 'clockwise'});
  model.advance(0); model.advance(125); publish();
  t.mock.timers.tick(500); assert.deepEqual(angles, []);
  model.advance(250); publish();
  assert.deepEqual(await handle.finished, {status: 'completed', angle: 0});
  t.mock.timers.tick(100); assert.deepEqual(angles, [0]);
});

test('dispose resolves outstanding animate, clears timers and rejects every public read or mutation', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {model, camera, publish, kill} = fixture(t);
  let notified = false;
  model.onSettled(() => { notified = true; });
  model.resize(800, 600); publish();
  const handle = camera.rotateTo(90, {animate: true});
  kill();
  assert.deepEqual(await handle.finished, {status: 'cancelled', angle: 0});
  assert.equal(handle.cancel(), false);
  t.mock.timers.tick(1000); assert.equal(notified, false);
  for (const operation of [() => camera.getState(), () => camera.fit(), () => camera.panBy([1, 1]),
    () => camera.zoomBy(2), () => camera.setState({center: [0, 0], zoom: 1, rotation: 0}),
    () => model.wheelSettings, () => camera.rotateBy(-model.pending.angle), () => model.resize(1, 1)]) assert.throws(operation, /DISPOSED/);
});

test('failed submission cancels at current unnormalized angle with failed status', async t => {
  const {model, camera} = fixture(t);
  camera.rotateBy(630);
  const handle = camera.rotateTo(0, {path: 'clockwise', durationMs: 0});
  model.dispose('failed');
  assert.deepEqual(await handle.finished, {status: 'failed', angle: 720});
});

test('restored pre-size rotation participates in the initial v1 fit', t => {
  const {model, calls, camera} = fixture(t, {},
    (input, angle) => angle === 90 ? {left: -50, top: 0, right: 0, bottom: 100} : null);
  camera.rotateBy(90 - model.pending.angle);
  model.resize(148, 248);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].angle, 90);
  close(model.pending.zoom, 2);
  close(model.pending.x, 124); close(model.pending.y, 24);
});

test('a v1 snapshot below wheel defaults restores on a fresh zero-sized viewer', t => {
  const first = fixture(t, {}, {left: -10000, top: -5000, right: 10000, bottom: 5000});
  first.model.resize(248, 148); first.publish();
  const saved = first.camera.getState();
  assert.ok(saved.zoom < .1);
  const next = fixture(t, {});
  next.model.resize(0, 0);
  next.camera.setState(saved);
  next.model.resize(800, 600); next.publish();
  assert.deepEqual(next.camera.getState(), saved);
  next.camera.zoomBy(2); next.camera.zoomBy(.5);
  close(next.model.pending.zoom, saved.zoom);
});

test('immediate rotation set to its current angle cancels travel without requesting a redraw', async t => {
  const view = fixture(t);
  const {model, camera} = view;
  view.publish();
  const handle = camera.rotateTo(90, {animate: true});
  model.advance(0); model.advance(100);
  const requests = view.requests;
  const current = model.pending.angle;
  camera.setState({center: world(model.pending, [model.pending.width / 2, model.pending.height / 2]), zoom: model.pending.zoom, rotation: current});
  assert.equal(model.animating, false);
  assert.equal(view.requests, requests);
  assert.deepEqual(await handle.finished, {status: 'cancelled', angle: current});
});

test('finite factor overflow clamps and repeated measured sizes do not request a frame', t => {
  const view = fixture(t, {camera: {zoomLimits: [.1, 8]}});
  view.model.resize(800, 600);
  view.camera.panBy([.123, .456]);
  assert.equal(view.camera.zoomBy(Number.MAX_VALUE), true);
  assert.equal(view.model.pending.zoom, 8);
  const before = {...view.model.pending};
  const requests = view.requests;
  assert.equal(view.camera.zoomBy(Number.MAX_VALUE), false);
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
  const {model, publish, camera} = fixture(t);
  model.resize(800, 600); publish();
  const handle = camera.rotateTo(90, {durationMs: 200, animate: true});
  model.advance(0); model.advance(50);
  const angle = model.pending.angle;
  page.hidden = true; now = 50; page.dispatchEvent(new Event('visibilitychange'));
  model.advance(500); assert.equal(model.pending.angle, angle);
  page.hidden = false; now = 1050; page.dispatchEvent(new Event('visibilitychange'));
  model.advance(1050); close(model.pending.angle, angle);
  model.advance(1200); publish();
  assert.deepEqual(await handle.finished, {status: 'completed', angle: 90});
  assert.equal(add.mock.callCount(), 1);
  model.dispose(); assert.equal(remove.mock.callCount(), 1);
});

test('a settled listener removed earlier in the same delivery is skipped', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {camera, publish, model} = fixture(t);
  let called = false;
  let remove;
  model.onSettled(() => remove());
  remove = model.onSettled(() => { called = true; });
  camera.panBy([1, 0]); publish();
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
    {camera: {zoomLimits: [0, 1]}}, {camera: {zoomLimits: [2, 1]}}, {camera: {zoomLimits: [1, Infinity]}},
    {initialCamera: {pan: {x: 0, y: 0}, zoom: 0}},
    {camera: null}, {camera: {wheel: {activationModifier: 'shift'}}},
    {camera: {initial: {center: [0, NaN], zoom: 1, rotation: 0}}},
    {camera: {initial: {center: [Number.MAX_VALUE, 0], zoom: Number.MAX_VALUE, rotation: 0}}},
  ]) assert.throws(() => fixture(t, options));
  assert.equal(add.mock.callCount(), 0);
});

test('nonrepresentable initial camera inverses and collapsed frustums reject on construction', t => {
  for (const zoom of [Number.MIN_VALUE, Number.MAX_VALUE]) {
    assert.throws(() => fixture(t, {
      camera: {initial: {center: [0, 0], zoom, rotation: 0}}}), /INVALID_VIEWPORT_TRANSFORM/);
  }
  assert.throws(() => fixture(t, {
    initialCamera: {pan: {x: Number.MAX_VALUE, y: 0}, zoom: 1},
  }), /INVALID_VIEWPORT_TRANSFORM/);
});

test('derived camera rejection is atomic for commands, resize and an active animation', async t => {
  const view = fixture(t, {initialCamera: {pan: {x: 0, y: 0}, zoom: 1}});
  const {model, camera, publish} = view;
  model.resize(800, 600); publish();
  const saved = camera.getState();
  const handle = camera.rotateTo(90, {animate: true});
  model.advance(0); model.advance(100);
  const before = {...model.pending};
  const requests = view.requests;
  for (const operation of [
    () => camera.setState({center: [0, 0], zoom: Number.MIN_VALUE, rotation: 0}),
    () => camera.setState({center: [Number.MAX_VALUE, 0], zoom: 1, rotation: 0}),
    () => model.setCamera({pan: {x: 0, y: 0}, zoom: Number.MIN_VALUE}),
    () => camera.panBy([Number.MAX_VALUE, 0]),
    () => model.resize(Number.MAX_VALUE, Number.MAX_VALUE),
    () => model.resize(Number.MIN_VALUE, 600),
  ]) {
    assert.throws(operation, /INVALID_VIEWPORT_TRANSFORM/);
    assert.deepEqual(model.pending, before);
    assert.deepEqual(camera.getState(), saved);
    assert.equal(view.requests, requests);
    assert.equal(model.animating, true);
  }
  model.advance(250); publish();
  assert.equal((await handle.finished).status, 'completed');
  assert.ok(camera.getState().center.every(Number.isFinite));
});

test('identical explicit restore before first size supersedes implicit fit and preserves absolute center', t => {
  const {model, camera, calls, publish} = fixture(t, {});
  assert.equal(camera.getState(), undefined);
  const saved = {center: world(model.pending, [.5, .5]), zoom: model.pending.zoom, rotation: model.pending.angle};
  assert.equal(camera.setState(saved), false);
  model.resize(800, 600); publish();
  assert.deepEqual(camera.getState(), saved);
  assert.equal(calls.length, 0);
});

test('identical explicit focus before first size supersedes implicit fit and preserves absolute center', t => {
  const {model, camera, calls, publish} = fixture(t, {},
    {left: -20, right: -19, top: -20, bottom: -19});
  assert.equal(camera.getState(), undefined);
  const saved = {center: world(model.pending, [.5, .5]), zoom: model.pending.zoom, rotation: model.pending.angle};
  assert.deepEqual(camera.focus(), {status: 'applied', changed: false});
  model.resize(800, 600); publish();
  assert.deepEqual(camera.getState(), saved);
  assert.equal(calls.length, 1);
});

test('rotation before first size matches rotation after first size for raw and absolute cameras', t => {
  const cases = [
    {initialCamera: {pan: {x: 0, y: 0}, zoom: 1}}, {initialCamera},
    {camera: {initial: {center: [123, -40], zoom: 2, rotation: 0}}},
  ];
  for (const options of cases) {
    const before = fixture(t, options), after = fixture(t, options);
    before.camera.rotateBy(90 - before.model.pending.angle); before.model.resize(800, 600); before.publish();
    after.model.resize(800, 600); after.camera.rotateBy(90 - after.model.pending.angle); after.publish();
    const expected = after.camera.getState(), actual = before.camera.getState();
    actual.center.forEach((coordinate, index) => close(coordinate, expected.center[index]));
    close(actual.zoom, expected.zoom);
    close(before.model.pending.x, after.model.pending.x);
    close(before.model.pending.y, after.model.pending.y);
  }
  const before = fixture(t, {}), after = fixture(t, {});
  for (const view of [before, after]) view.model.setCamera({pan: {x: 32, y: -17}, zoom: 2});
  before.camera.rotateBy(45 - before.model.pending.angle); before.camera.rotateBy(90 - before.model.pending.angle); before.camera.panBy([7, -11]);
  before.model.resize(800, 600); before.publish();
  after.model.resize(800, 600); after.camera.rotateBy(90 - after.model.pending.angle); after.camera.panBy([7, -11]); after.publish();
  before.camera.getState().center.forEach((coordinate, index) => close(coordinate, after.camera.getState().center[index]));
});

function smooth(t, options = {initialCamera}, box) {
  const view = fixture(t, {...options, camera: {animate: true, ...options.camera}}, box);
  view.model.resize(800, 600); view.publish();
  return view;
}

test('animation is enabled by default but initialization remains immediate', t => {
  const model = createViewport({}, {bounds: () => null, request() {}, alive() {}});
  t.after(() => model.dispose());
  assert.equal(model.camera.getState(), undefined);
  model.camera.panBy([100, 0]);
  model.camera.rotateBy(90);
  assert.equal(model.pending.angle, 90);
  assert.equal(model.animating, false);
  model.resize(800, 600);
  model.published({...model.pending});
  const x = model.pending.x;
  model.camera.panBy([100, 0]);
  assert.equal(model.pending.x, x);
  model.advance(0); model.advance(125);
  close(model.pending.x, x + 87.5);
  model.advance(250); model.published({...model.pending});
  close(model.pending.x, x + 100);
  assert.equal(model.animating, false);
});

test('relative commands compose destinations and rotation returns its requested target', t => {
  const {model, camera, publish} = smooth(t);
  const x = model.pending.x;
  camera.panBy([100, 0]); camera.panBy([100, 0]);
  model.advance(0); model.advance(125);
  close(model.pending.x, x + 175);
  assert.equal(camera.rotateBy(90), 90);
  assert.equal(camera.rotateBy(90), 180);
  assert.equal(model.pending.angle, 0);
  model.advance(375); publish();
  assert.equal(model.pending.angle, 180);
  const expected = fixture(t);
  expected.model.resize(800, 600); expected.camera.panBy([200, 0]); expected.camera.rotateBy(180 - expected.model.pending.angle); expected.publish();
  camera.getState().center.forEach((coordinate, index) => close(coordinate, expected.camera.getState().center[index]));
});

test('fit then rotate retains the fitted destination center and zoom', t => {
  const {model, camera, publish} = smooth(t, {initialCamera: {pan: {x: 0, y: 0}, zoom: 1}});
  camera.fit(); camera.rotateBy(90);
  model.advance(0); model.advance(250); publish();
  close(camera.getState().zoom, 7.68);
  close(camera.getState().center[0], 50); close(camera.getState().center[1], 25);
  assert.equal(model.pending.angle, 90);
});

test('an off-center panel stays in view throughout selection fit and the return to overview', t => {
  const overview = {left: -3840, right: 3840, top: -2840, bottom: 2840};
  const panel = {left: 2490, right: 2510, top: -1820, bottom: -1780};
  const {camera, model, publish} = smooth(t, {camera: {initial: {center: [0, 0], zoom: .1, rotation: 0}}},
    ({targets}) => targets ? panel : overview);
  const initialZoom = model.pending.zoom, fittedZoom = (600 - 32) / 40;
  for (const [returning, start] of [[false, 0], [true, 500]]) {
    if (returning) camera.fit();
    else camera.fit('panel');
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
    const {model, camera, publish} = smooth(t, {camera: {initial: {center: [0, 0], zoom: 1, rotation: 0}}},
      {left: 100 - halfWidth, right: 100 + halfWidth, top: -1, bottom: 1});
    // Fit must time the journey from the visible zoom, even if a button zoom was just requested.
    camera.zoomBy(3);
    camera.fit('panel', {padding: 0});
    model.advance(0); model.advance(duration / 4); publish();
    const quarterProgress = 5 / 32;
    if (ratio === 1) close(camera.getState().center[0], 100 * quarterProgress);
    else close(camera.getState().zoom, ratio ** quarterProgress);
    model.advance(duration - 1); publish();
    assert.equal(model.animating, true);
    model.advance(duration); publish();
    assert.equal(model.animating, false);
    close(camera.getState().zoom, ratio);
    close(camera.getState().center[0], 100);
  }
});

test('animated zoom retains the same cursor world point at every intermediate zoom', t => {
  const {model, camera, publish} = smooth(t);
  camera.rotateBy(37 - model.pending.angle, {animate: false}); publish();
  const cursor = [211, 157], anchor = world(model.pending, cursor);
  camera.zoomBy(2, {anchor: cursor}); camera.zoomBy(2, {anchor: cursor});
  for (const now of [0, 16, 50, 125, 200, 250]) {
    model.advance(now);
    world(model.pending, cursor).forEach((coordinate, index) => close(coordinate, anchor[index]));
    if (now > 0 && now < 250) assert.ok(model.pending.zoom > 1 && model.pending.zoom < 4);
  }
  publish(); close(model.pending.zoom, 4);
});

test('wheel deltas accumulate at each cursor before the next frame, without an animation tail', t => {
  const {model, camera, publish} = smooth(t);
  camera.rotateBy(37 - model.pending.angle, {animate: false}); publish();
  const initial = camera.getState();
  let zoom = initial.zoom;
  for (const [factor, cursor] of [[1.05, [110, 170]], [1.02, [120, 175]], [.96, [127, 180]]]) {
    const anchor = world(model.pending, cursor);
    assert.equal(model.wheelZoomBy(factor, cursor), true);
    zoom *= factor;
    close(model.pending.zoom, zoom);
    world(model.pending, cursor).forEach((coordinate, axis) => close(coordinate, anchor[axis]));
  }
  assert.deepEqual(camera.getState(), initial);
  publish(); close(camera.getState().zoom, zoom);
  assert.equal(model.animating, false);
  assert.equal(model.advance(500), false);
});

test('wheel takes over the displayed zoom and rotation during a camera transition', async t => {
  const {model, camera, publish} = smooth(t);
  camera.setState({center: [200, 100], zoom: 4, rotation: 0});
  const handle = camera.rotateTo(90);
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
  const {model, camera} = smooth(t);
  const cursor = [110, 170];
  camera.zoomBy(2, {anchor: cursor});
  assert.equal(model.wheelZoomBy(2, cursor), true);
  close(model.pending.zoom, 2);
  assert.equal(model.animating, false);
});

test('an idle frame timestamp does not instantly finish a later navigation command', t => {
  const {model, camera} = smooth(t);
  model.advance(0);
  const x = model.pending.x;
  camera.panBy([100, 0]);
  model.advance(10000);
  assert.equal(model.pending.x, x);
  model.advance(10016);
  assert.ok(model.pending.x > x && model.pending.x < x + 100);
});

test('per-command animation overrides cover every navigation entry point and CSS zoom anchor', t => {
  const actions = [
    view => view.camera.focus(undefined, {animate: false}),
    view => view.camera.fit(undefined, {animate: false}),
    view => view.camera.panBy([10, 20], {animate: false}),
    view => view.camera.zoomBy(2, {animate: false}),
    view => view.camera.zoomBy(2, {animate: false, anchor: [100, 100]}),
    view => view.camera.setState({center: [5, 10], zoom: 2, rotation: 0}, {animate: false}),
    view => view.camera.rotateBy(90 - view.model.pending.angle, {animate: false}),
    view => view.camera.rotateBy(90, {animate: false}),
    view => { view.camera.rotateBy(90 - view.model.pending.angle, {animate: false}); view.camera.rotateBy(-view.model.pending.angle, {animate: false}); },
    view => view.model.setCamera({pan: {x: 100, y: 200}, zoom: 2, animation: false}),
  ];
  for (const action of actions) {
    const view = smooth(t);
    action(view);
    assert.equal(view.model.animating, false);
  }
  const view = fixture(t); view.model.resize(800, 600); view.publish();
  view.camera.panBy([100, 0], {animate: true});
  assert.equal(view.model.animating, true);
});

test('turning animation off finishes its destination and handle after submission, then settles', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {model, camera, publish} = smooth(t);
  const angles = [];
  model.onSettled(() => angles.push(model.pending.angle));
  camera.rotateBy(630, {animate: false}); publish();
  const handle = camera.rotateTo(0, {path: 'clockwise'});
  model.advance(0); model.advance(100); publish();
  camera.configure({animate: false});
  assert.equal(model.pending.angle, 720);
  assert.equal(model.animating, true);
  t.mock.timers.tick(500); assert.deepEqual(angles, []);
  publish();
  assert.deepEqual(await handle.finished, {status: 'completed', angle: 0});
  assert.equal(model.animating, false);
  t.mock.timers.tick(100); assert.deepEqual(angles, [0]);
  camera.configure({animate: true});
  camera.panBy([100, 0]); assert.equal(model.animating, true);
});

test('an immediate repeat of an outstanding absolute destination snaps instead of returning early', t => {
  for (const action of [
    (view, animate) => view.camera.fit(undefined, {animate}),
    (view, animate) => view.camera.rotateBy(90 - view.model.pending.angle, {animate}),
    (view, animate) => view.model.setCamera({pan: {x: 100, y: 200}, zoom: 2, animation: animate}),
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
  const {model, publish, camera} = smooth(t);
  const handle = camera.rotateTo(90);
  model.advance(0); model.advance(100); publish();
  const before = {...model.pending};
  model.dragPanBy([11, -7]);
  close(model.pending.x, before.x + 11); close(model.pending.y, before.y - 7);
  close(model.pending.angle, before.angle);
  assert.equal(model.animating, false);
  assert.deepEqual(await handle.finished, {status: 'cancelled', angle: before.angle});
});

test('resizing an animated camera immediately preserves current center and retains its destination', t => {
  const {model, camera, publish} = smooth(t);
  camera.setState({center: [100, 50], zoom: 2, rotation: 0}); camera.rotateBy(90 - model.pending.angle);
  model.advance(0); model.advance(100); publish();
  const before = camera.getState();
  model.resize(1200, 800); publish();
  camera.getState().center.forEach((coordinate, axis) => close(coordinate, before.center[axis]));
  close(camera.getState().zoom, before.zoom);
  model.advance(250); publish();
  close(camera.getState().center[0], 100); close(camera.getState().center[1], 50);
  close(camera.getState().zoom, 2); close(model.pending.angle, 90);
});

test('directed rotation retargeting uses displayed angle rather than the previous destination', async t => {
  const {model, publish, camera} = smooth(t);
  const first = camera.rotateTo(-300);
  model.advance(0); model.advance(3);
  const displayed = model.pending.angle;
  assert.ok(displayed < 0 && displayed > -20);
  const second = camera.rotateTo(10, {path: 'clockwise'});
  assert.deepEqual(await first.finished, {status: 'cancelled', angle: displayed});
  model.advance(19);
  assert.ok(model.pending.angle > displayed && model.pending.angle < 10);
  model.advance(253); publish();
  assert.deepEqual(await second.finished, {status: 'completed', angle: 10});
});

test('invalid animation controls reject atomically without interrupting a camera transition', t => {
  assert.throws(() => smooth(t, {camera: {animate: null}}), /INVALID_CAMERA_ANIMATION/);
  const view = smooth(t), {model, camera} = view;
  camera.panBy([100, 0]); model.advance(0); model.advance(100);
  const before = {...model.pending}, requests = view.requests;
  for (const action of [
    () => { camera.configure({animate: null}); },
    () => camera.panBy([1, 2], {animate: 1}),
    () => camera.zoomBy(2, {animate: null}),
    () => camera.fit(undefined, {animate: 'yes'}),
    () => camera.setState({center: [1, 2], zoom: 2, rotation: 0}, {animate: 0}),
    () => camera.rotateBy(90 - model.pending.angle, {animate: null}),
    () => camera.rotateTo(90, {animate: 1}),
    () => model.setCamera({pan: {x: 1, y: 2}, zoom: 2, animation: null}),
  ]) {
    assert.throws(action, /INVALID_CAMERA_ANIMATION/);
    assert.deepEqual(model.pending, before); assert.equal(view.requests, requests);
    assert.equal(model.animating, true);
  }
});

test('pre-size raw rotation preserves its camera center and full turns on resize', async t => {
  for (const angle of [90, 720]) {
    const view = fixture(t, {initialCamera: {pan: {x: 0, y: 0}, zoom: 1}});
    const handle = view.camera.rotateTo(angle, {animate: true, durationMs: 0});
    view.model.resize(800, 600); view.publish();
    close(view.camera.getState().center[0], 400); close(view.camera.getState().center[1], 300);
    assert.deepEqual(await handle.finished, {status: 'completed', angle});
    assert.equal(view.model.animating, false);
  }
});

test('a fresh same-turn command burst after idle does not reuse the previous transition timestamp', t => {
  const {model, publish, camera} = smooth(t);
  camera.rotateBy(90); model.advance(0); model.advance(250); publish();
  assert.equal(model.pending.angle, 90);
  camera.rotateBy(90); camera.rotateBy(90);
  model.advance(1250);
  assert.equal(model.pending.angle, 90);
  model.advance(1266);
  assert.ok(model.pending.angle > 90 && model.pending.angle < 270);
  model.advance(1500); publish(); assert.equal(model.pending.angle, 270);
});

test('camera animation respects reduced motion initially and when changed during travel', t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
  const media = {matches: true};
  Object.defineProperty(globalThis, 'matchMedia', {configurable: true, value: () => media});
  t.after(() => original ? Object.defineProperty(globalThis, 'matchMedia', original) : delete globalThis.matchMedia);
  const {model, camera, publish} = smooth(t);
  camera.panBy([100, 0]); assert.equal(model.animating, false);
  const first = model.pending.x;
  media.matches = false;
  camera.panBy([100, 0]); camera.zoomBy(2);
  model.advance(0); model.advance(100); publish();
  assert.ok(model.pending.zoom > 1 && model.pending.zoom < 2);
  media.matches = true;
  model.advance(116); publish();
  assert.equal(model.pending.zoom, 2);
  assert.equal(model.animating, false);
  assert.notEqual(model.pending.x, first);
});

test('resizing during anchored zoom preserves current center and shifts the retained anchor with the host center', t => {
  const {model, camera, publish} = smooth(t);
  const cursor = [100, 150], fixed = world(model.pending, cursor);
  camera.zoomBy(2, {anchor: cursor}); model.advance(0); model.advance(100); publish();
  const before = camera.getState();
  model.resize(1200, 800); publish();
  camera.getState().center.forEach((coordinate, axis) => close(coordinate, before.center[axis]));
  model.advance(150);
  world(model.pending, [300, 250]).forEach((coordinate, axis) => close(coordinate, fixed[axis]));
  model.advance(250); publish();
  close(model.pending.zoom, 2);
});

test('rotateBy uses the default animation and immediate rotateTo override still waits for publication', async t => {
  const {model, camera, publish} = smooth(t);
  camera.rotateBy(90 - model.pending.angle);
  assert.equal(model.pending.angle, 0); assert.equal(model.animating, true);
  const handle = camera.rotateTo(180, {animate: false});
  assert.equal(model.pending.angle, 180); assert.equal(model.animating, true);
  publish(); assert.deepEqual(await handle.finished, {status: 'completed', angle: 180});
  camera.configure({animate: false});
  camera.rotateBy(0 - model.pending.angle);
  assert.equal(model.pending.angle, 0); assert.equal(model.animating, false);
});

test('stopping at the already submitted pose still settles the cancelled viewport burst', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  for (const [rotate, stop] of [
    [false, view => view.model.setCamera({pan: {x: view.model.pending.x, y: view.model.pending.y}, zoom: view.model.pending.zoom, animation: false})],
    [false, view => view.camera.setState(view.camera.getState(), {animate: false})],
    [true, view => view.camera.setState(view.camera.getState(), {animate: false})],
  ]) {
    const view = smooth(t);
    let settled = 0;
    view.model.onSettled(() => settled++);
    // Both position and rotation destinations differ, but no new sample has
    // been submitted when the host returns to the displayed pose.
    if (rotate) view.camera.rotateBy(90 - view.model.pending.angle);
    else view.camera.panBy([100, 0]);
    stop(view);
    assert.equal(view.model.animating, false);
    t.mock.timers.tick(100);
    assert.equal(settled, 1);
  }
});

test('pre-size rotation handle adopts initial v1 auto fit and completes on its first fitted submission', async t => {
  const view = fixture(t, {camera: {animate: true}});
  const handle = view.camera.rotateTo(90, {path: 'clockwise'});
  view.model.resize(800, 600); view.publish();
  assert.equal(view.model.animating, false);
  assert.deepEqual(await handle.finished, {status: 'completed', angle: 90});
  const expected = fixture(t, {});
  expected.camera.rotateBy(90 - expected.model.pending.angle); expected.model.resize(800, 600); expected.publish();
  assert.deepEqual(view.camera.getState(), expected.camera.getState());
});

test('a submitted zero-host placeholder remains initialization until the first measured size', async t => {
  const view = fixture(t, {camera: {animate: true}});
  view.model.resize(0, 0); view.publish();
  view.camera.rotateBy(360, {animate: false}); view.publish();
  const handle = view.camera.rotateTo(90, {path: 'clockwise'});
  assert.equal(view.model.pending.angle, 450);
  view.model.advance(0); view.model.advance(125);
  assert.equal(view.model.pending.angle, 450);
  view.model.resize(800, 600); view.publish();
  assert.equal(view.model.animating, false);
  assert.deepEqual(await handle.finished, {status: 'completed', angle: 90});
  const fitted = view.camera.getState();
  view.model.advance(500); view.publish();
  assert.deepEqual(view.camera.getState(), fitted);
});


test('D37 camera exposes exactly nine methods and reads only detached submitted poses', t => {
  const {model, camera, publish} = fixture(t, {camera: {initial: {center: [123, -40], zoom: 2, rotation: 37}}});
  assert.deepEqual(Object.keys(camera), ['getState', 'setState', 'focus', 'fit', 'panBy', 'zoomBy', 'rotateBy', 'rotateTo', 'configure']);
  assert.equal(model.api, undefined); assert.equal(model.rotation, undefined);
  assert.equal(camera.getState(), undefined);
  model.resize(0, 0);
  assert.equal(camera.getState(), undefined);
  model.resize(800, 600);
  assert.equal(camera.getState(), undefined);
  publish();
  const saved = camera.getState();
  saved.center.forEach((coordinate, axis) => close(coordinate, [123, -40][axis]));
  assert.equal(saved.zoom, 2); assert.equal(saved.rotation, 37);
  camera.panBy([20, -10]);
  assert.deepEqual(camera.getState(), saved);
  saved.center[0] = Infinity; saved.rotation = Infinity;
  assert.ok(camera.getState().center.every(Number.isFinite));
  assert.equal(camera.getState().rotation, 37);
});

test('D37 mid-rotation pose replays through setState and camera.initial without screen drift', async t => {
  const view = fixture(t, {camera: {initial: {center: [123, -40], zoom: 2, rotation: -37}, animate: true}});
  view.model.resize(800, 600); view.publish();
  const handle = view.camera.rotateTo(143, {durationMs: 400});
  view.model.advance(0); view.model.advance(100); view.publish();
  const saved = view.camera.getState(), submitted = {...view.model.pending};
  assert.ok(saved.rotation > -37 && saved.rotation < 143);
  // A later unsubmitted sample must not leak its rotation into the saved pose.
  view.model.advance(200);
  assert.deepEqual(view.camera.getState(), saved);
  view.camera.setState(saved, {animate: false}); view.publish();
  assert.equal((await handle.finished).status, 'cancelled');
  const fresh = fixture(t, {camera: {initial: saved}});
  fresh.model.resize(0, 0); fresh.model.resize(800, 600); fresh.publish();
  for (const sample of [[0, 0], [300, -200], saved.center]) {
    const projected = raw => [raw.x + raw.zoom * (raw.cos * sample[0] - raw.sin * sample[1]),
      raw.y + raw.zoom * (raw.sin * sample[0] + raw.cos * sample[1])];
    const expected = projected(submitted);
    for (const raw of [view.model.pending, fresh.model.pending]) {
      projected(raw).forEach((coordinate, axis) => close(coordinate, expected[axis]));
    }
  }
  for (let i = 0; i < 20; i++) {
    view.camera.setState(view.camera.getState(), {animate: false}); view.publish();
  }
  view.camera.getState().center.forEach((coordinate, axis) => close(coordinate, saved.center[axis]));
  assert.equal(view.camera.getState().rotation, saved.rotation);
});

test('D37 invalid atomic pose and configuration preserve current animation and submitted state', async t => {
  const view = fixture(t, {camera: {initial: {center: [20, 30], zoom: 2, rotation: 10}, animate: true}});
  const {model, camera} = view;
  model.resize(800, 600); view.publish();
  const handle = camera.rotateTo(180);
  model.advance(0); model.advance(50); view.publish();
  const submitted = camera.getState(), before = {...model.pending}, requests = view.requests;
  for (const operation of [
    () => camera.setState({center: [2, Infinity], zoom: 3, rotation: 15}),
    () => camera.setState({center: [2, 5], zoom: 3, rotation: NaN}),
    () => camera.setState({center: [2, 5], zoom: Number.MIN_VALUE, rotation: 15}),
    () => camera.setState({center: [2, 5], zoom: 3, rotation: 15}, {animate: null}),
    () => camera.configure({animate: false, wheel: {activationModifier: 'shift'}}),
    () => camera.configure({animate: false, wheel: {sensitivity: 0}}),
    () => camera.configure({animate: false, wheel: {lineHeight: Infinity}}),
    () => camera.configure({animate: false, zoomLimits: [4, 2]}),
    () => camera.configure({animate: false, zoomLimits: [Number.MIN_VALUE, Number.MIN_VALUE]}),
  ]) {
    assert.throws(operation);
    assert.deepEqual(model.pending, before);
    assert.deepEqual(camera.getState(), submitted);
    assert.equal(view.requests, requests); assert.equal(model.animating, true);
  }
  // An advanced frame whose renderer submission fails remains unpublished.
  model.advance(200);
  assert.deepEqual(camera.getState(), submitted);
  model.dispose('failed');
  assert.equal((await handle.finished).status, 'failed');
});

test('D37 configure updates wheel policy and limits, preserves center, and disables navigation animation', async t => {
  const view = fixture(t, {camera: {initial: {center: [10, -20], zoom: 3, rotation: 47}, animate: true}});
  const {model, camera} = view;
  model.resize(800, 600); view.publish();
  assert.deepEqual(model.wheelSettings, {activationModifier: 'none', sensitivity: .001, lineHeight: 1});
  camera.configure({wheel: {activationModifier: 'control', sensitivity: .002, lineHeight: 20}});
  assert.deepEqual(model.wheelSettings, {activationModifier: 'control', sensitivity: .002, lineHeight: 20});
  const handle = camera.rotateTo(90);
  model.advance(0); model.advance(100); view.publish();
  camera.configure({animate: false});
  assert.equal(model.pending.angle, 90); assert.equal(model.animating, true);
  view.publish(); assert.equal((await handle.finished).status, 'completed');
  camera.configure({zoomLimits: [.5, 2], wheel: {activationModifier: 'none'}}); view.publish();
  const pose = camera.getState();
  pose.center.forEach((coordinate, axis) => close(coordinate, [10, -20][axis]));
  assert.equal(pose.zoom, 2); assert.equal(pose.rotation, 90);
  assert.deepEqual(model.wheelSettings, {activationModifier: 'none', sensitivity: .002, lineHeight: 20});
  camera.panBy([20, 0]); assert.equal(model.animating, false);
  camera.zoomBy(.01); assert.equal(model.pending.zoom, .5);
});

test('D37 target arguments, empty targets, CSS zoom anchor, and settled payload share camera state', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const seen = [];
  const view = fixture(t, {camera: {initial: {center: [0, 0], zoom: 1, rotation: 35}}},
    input => { seen.push(input); return input.targets?.length === 0 ? null : {left: 0, top: 0, right: 100, bottom: 50}; });
  view.model.resize(800, 600); view.publish();
  const before = {...view.model.pending};
  assert.deepEqual(view.camera.fit([]), {status: 'empty', changed: false});
  assert.deepEqual(view.model.pending, before);
  view.camera.focus('panel', {padding: 10});
  assert.equal(seen.at(-1).targets, 'panel'); assert.equal(view.model.pending.zoom, 1);
  const anchor = [120, 170], fixed = world(view.model.pending, anchor);
  view.camera.zoomBy(2, {anchor});
  world(view.model.pending, anchor).forEach((coordinate, axis) => close(coordinate, fixed[axis]));
  const events = [];
  view.model.onSettled(event => events.push(event));
  t.mock.timers.tick(100); assert.equal(events.length, 0);
  view.publish(); t.mock.timers.tick(100);
  assert.equal(events.length, 1);
  assert.deepEqual(Object.keys(events[0]).sort(), ['camera', 'worldBounds']);
  assert.deepEqual(events[0].camera, view.camera.getState());
  assert.equal(events[0].worldBounds.length, 4);
});


test('settled delivery detaches each recipient and preserves its frame through reentrant publication and failure', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {model, camera, publish} = fixture(t, {camera: {initial: {center: [10, 20], zoom: 2, rotation: 30}}});
  model.resize(800, 600); publish();
  const errors = [];
  t.mock.method(console, 'error', (...args) => errors.push(args));
  const events = [];
  let reentered = false;
  model.onSettled(event => {
    if (reentered) return;
    reentered = true;
    event.camera.center[0] = Infinity;
    event.camera.rotation = Infinity;
    event.worldBounds[0] = Infinity;
    camera.panBy([40, -20]); publish();
    throw new Error('host');
  });
  model.onSettled(event => events.push(event));
  camera.panBy([20, 10]); publish();
  const first = camera.getState();
  t.mock.timers.tick(100);
  assert.equal(errors.length, 1); assert.equal(errors[0][0], 'HOST_CALLBACK_FAILURE');
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].camera, first);
  assert.ok(events[0].worldBounds.every(Number.isFinite));
  assert.notDeepEqual(camera.getState(), first);
  t.mock.timers.tick(100);
  assert.equal(events.length, 2);
  assert.deepEqual(events[1].camera, camera.getState());
});
