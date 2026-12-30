import assert from 'node:assert/strict';
import test from 'node:test';
import {createSelectionModel} from '../src/selection-model.mjs';
import {createSelectionPointer, selectionInteraction} from '../src/selection-pointer.mjs';
import {createSelectionPicker} from '../src/selection-picking.mjs';

test('invalid interaction patches leave the captured policy intact', () => {
  const policy = selectionInteraction({drag: 'paint', operation: 'add', wheelZoom: false});
  for (const patch of [{operation: 'subtract'}, {drag: 'box', paintRadius: -1}, {isSelectable: 1},
    {key: 'Shift'}, {hoverDuringPress: true, wheelZoom: 'false'}, {resolveGesture: 1}]) {
    assert.throws(() => selectionInteraction(patch, policy), /INVALID_SELECTION_INTERACTION/);
  }
  assert.equal(policy.drag, 'paint');
  assert.equal(policy.operation, 'add');
  assert.equal(policy.wheelZoom, false);
});

function mountedPointer({interaction = {drag: 'box'}, picker = {}, onClick = () => {},
  isSelectableId = id => id === 'A',
  view = () => ({x:0, y:0, width:100, height:100, zoom:1}),
  rect = {left: 0, top: 0, width: 100, height: 100}, pan = () => {}} = {}) {
  const listeners = new Map();
  let captured = false, removed = false;
  const context = {setTransform() {}, clearRect() {}, strokeRect() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}};
  const overlay = {style: {}, setAttribute() {}, getContext: () => context, remove() { removed = true; }};
  const canvas = {
    ownerDocument: {defaultView: new EventTarget(), body: {appendChild() {}}, createElement: () => overlay},
    addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name),
    hasPointerCapture: () => captured, releasePointerCapture() { captured = false; }, setPointerCapture() { captured = true; },
    getBoundingClientRect: () => rect,
  };
  const model = createSelectionModel({isSelectableId, invalidate() {}});
  const pointer = createSelectionPointer({interaction: selectionInteraction(interaction), selection: model, onClick,
    view, pan, picker: {point: () => null, box: () => ['A'], ...picker}});
  const phases = [];

  pointer.api.onGesture(({phase}) => phases.push(phase));
  pointer.mount(canvas);
  const event = {button: 0, pointerId: 1, pointerType: 'mouse', clientX: 5, clientY: 5,
    ctrlKey: false, altKey: false, metaKey: false, shiftKey: false};
  const fire = (type, x = 5, y = 5, extra = {}) => listeners.get(type)({...event, clientX: x, clientY: y, ...extra});
  const releaseOutside = (x, y) => {
    const release = new Event('pointerup');
    Object.assign(release, {...event, clientX: x, clientY: y});
    canvas.ownerDocument.defaultView.dispatchEvent(release);
  };
  return {pointer, model, phases, fire, releaseOutside, get captured() { return captured; }, get removed() { return removed; },
    dispose() { pointer.dispose(); model.dispose(); assert.equal(listeners.size, 0); }};
}

test('box target mapping shares one selection across preview, cancellation and commit', () => {
  const fixture = mountedPointer({isSelectableId: id => ['A', 'B', 'C'].includes(id),
    interaction: {drag: 'box', operation: 'add', resolveBoxSelectionTargets(ids) {
      assert.deepEqual(ids, ['A']);
      return ['B', 'B', 'absent'];
    }}});
  const {model, pointer, fire} = fixture;
  const events = [];
  pointer.api.onGesture(event => events.push(event));
  model.api.set(['A']);
  fire('pointerdown');
  fire('pointermove', 50);
  assert.deepEqual(events.at(-1).ids, ['B']);
  assert.deepEqual(events.at(-1).selected, ['A', 'B']);
  assert.deepEqual(model.api.get(), ['A']);
  pointer.cancel();
  assert.deepEqual(events.at(-1).selected, ['A']);

  fire('pointerdown');
  model.api.set(['C']);
  fire('pointermove', 50);
  assert.deepEqual(events.at(-1).selected, ['A', 'B'], 'Shift add uses the press selection');
  fire('pointerup', 50);
  assert.deepEqual(events.at(-1).selected, ['A', 'B']);
  assert.deepEqual(model.api.get(), ['A', 'B']);
  fixture.dispose();
});

test('the gesture decision applies to just one primary press and keeps its modifier snapshot', () => {
  const calls = [], records = [], pans = [];
  const fixture = mountedPointer({interaction: {resolveGesture(context) {
    calls.push(context);
    return {drag: 'box', operation: 'add'};
  }}, pan: (x, y) => pans.push([x, y])});
  fixture.pointer.api.onGesture(event => records.push(event));
  fixture.fire('pointerdown', 5, 5, {shiftKey: true});
  fixture.pointer.setInteraction({resolveGesture: null});
  fixture.fire('pointerup', 50, 50); // First movement beyond the threshold, with Shift released.
  assert.deepEqual(fixture.model.api.get(), ['A']);
  assert.deepEqual(calls, [{objectId: null, selected: [], operation: 'replace', drag: 'pan',
    modifiers: {ctrl: false, meta: false, shift: true, alt: false}}]);
  assert.equal(records.at(-1).operation, 'add');
  assert.equal(records.at(-1).modifiers.shift, true);
  assert.deepEqual(pans, []);
  fixture.fire('pointerdown');
  fixture.fire('pointerup', 8, 15, {shiftKey: true});
  assert.deepEqual(pans, [[3, 10]]);
  fixture.pointer.setInteraction({resolveGesture: () => { assert.fail('middle and secondary pointers skip resolver'); }});
  fixture.fire('pointerdown', 5, 5, {isPrimary: false});
  fixture.fire('pointerdown', 5, 5, {button: 1});
  fixture.fire('pointerup', 15, 5, {button: 1});
  assert.deepEqual(pans.at(-1), [10, 0]);
  fixture.dispose();
});

test('gesture overrides govern coalesced coordinates and preserve omitted defaults', () => {
  const strokes = [], events = [], pans = [];
  const fixture = mountedPointer({interaction: {drag: 'pan', operation: 'add',
    resolveGesture: () => ({drag: 'paint'})},
    picker: {stroke(a, b, radius, visited) { strokes.push(b.x); visited.add('A'); return ['A']; }},
    pan: (x, y) => pans.push([x, y])});
  fixture.pointer.api.onGesture(event => events.push(event));
  const samples = [{clientX: 20, clientY: 10}, {clientX: 28, clientY: 10}];
  fixture.fire('pointerdown');
  fixture.fire('pointermove', 36, 10, {getCoalescedEvents: () => samples});
  fixture.fire('pointerup', 50, 10);
  assert.deepEqual(strokes, [20, 28, 36, 50]);
  assert.equal(events.at(-1).operation, 'add');
  assert.deepEqual(fixture.model.api.get(), ['A']);
  fixture.pointer.setInteraction({drag: 'paint', resolveGesture: () => ({drag: 'pan'})});
  fixture.fire('pointerdown');
  fixture.fire('pointerup', 50, 10, {getCoalescedEvents: () => assert.fail('pan skips coalesced events')});
  assert.deepEqual(strokes, [20, 28, 36, 50]);
  assert.deepEqual(pans, [[45, 5]]);
  fixture.dispose();
});

test('invalid gesture decisions and callbacks abort before capture and allow the next press', () => {
  const fixture = mountedPointer();
  for (const value of ['add', [], {unknown: true}, {drag: 'move'}, {operation: null}, Promise.resolve({})]) {
    fixture.pointer.setInteraction({resolveGesture: () => value});
    assert.throws(() => fixture.fire('pointerdown'), /INVALID_GESTURE_DECISION/);
    assert.equal(fixture.captured, false);
  }
  const failure = new Error('policy failed');
  fixture.pointer.setInteraction({resolveGesture: () => { throw failure; }});
  assert.throws(() => fixture.fire('pointerdown'), error => error === failure);
  fixture.pointer.setInteraction({resolveGesture() {
    fixture.pointer.cancel();
    return {get drag() { assert.fail('cancelled resolver result is unused'); }};
  }});
  fixture.fire('pointerdown');
  assert.equal(fixture.captured, false);
  fixture.pointer.setInteraction({resolveGesture: () => null});
  fixture.fire('pointerdown');
  fixture.fire('pointerup', 50);
  assert.deepEqual(fixture.model.api.get(), ['A']);
  fixture.dispose();
});

test('click resolver is latched on press and reads selection at release', () => {
  const calls = [];
  const fixture = mountedPointer({interaction: {
    resolveGesture: () => ({operation: 'toggle'}),
    resolvePointSelection: context => { calls.push(context); },
  }, picker: {point: () => 'A'}});
  fixture.fire('pointerdown', 5, 5, {shiftKey: true});
  fixture.pointer.setInteraction({resolvePointSelection: () => assert.fail('new resolver is for next press')});
  fixture.model.api.add(['A']);
  fixture.fire('pointerup');
  assert.deepEqual(calls, [{objectId: 'A', selected: ['A'], operation: 'toggle',
    modifiers: {ctrl: false, meta: false, shift: true, alt: false}}]);
  assert.deepEqual(fixture.model.api.get(), []);
  fixture.dispose();
});

test('a failing selection subscriber still ends the committed gesture and releases capture', () => {
  const fixture = mountedPointer();
  const {model, phases, fire} = fixture;
  const failure = new Error('host selection listener failed');
  model.subscribe(() => { throw failure; });
  fire('pointerdown');
  assert.throws(() => fire('pointerup', 50), e => e === failure);
  assert.deepEqual(model.api.get(), ['A']);
  assert.deepEqual(phases, ['start', 'update', 'end']);
  assert.equal(fixture.captured, false);
  assert.equal(fixture.removed, true);
  fixture.dispose();
});

for (const drag of ['box', 'paint']) {
  test(drag + ' does not publish candidates returned after the host cancels', () => {
    const interaction = {drag, isSelectable: () => { fixture.pointer.cancel(); return true; }};
    const fixture = mountedPointer({interaction, picker: {
      box: (a, b, partial, filter) => filter('A') ? ['A'] : [],
      stroke: (a, b, radius, visited, filter) => filter('A') ? ['A'] : [],
    }});
    fixture.fire('pointerdown');
    fixture.fire('pointermove', 50);
    fixture.fire('pointerup', 50);
    assert.deepEqual(fixture.phases, ['start', 'cancel']);
    assert.deepEqual(fixture.model.api.get(), []);
    fixture.dispose();
  });
}

for (const action of ['throw', 'cancel']) {
  test('a box filter can ' + action + ' during the release query', () => {
    let releasing = false;
    const failure = new Error('host filter failed');
    const fixture = mountedPointer({interaction: {drag: 'box', isSelectable() {
      if (releasing) {
        if (action === 'throw') throw failure;
        fixture.pointer.cancel();
      }
      return true;
    }}, picker: {box: (a, b, partial, filter) => filter('A') ? ['A'] : []}});
    fixture.fire('pointerdown');
    fixture.fire('pointermove', 50);
    releasing = true;
    const release = () => fixture.fire('pointerup', 50);
    if (action === 'throw') assert.throws(release, error => error === failure);
    else release();
    assert.deepEqual(fixture.phases, ['start', 'update', 'cancel']);
    assert.deepEqual(fixture.model.api.get(), []);
    assert.equal(fixture.pointer.cancel(), false);
    assert.equal(fixture.captured, false);
    fixture.dispose();
  });
}

test('a committed click delivers selection, tooltip and onClick even when listeners throw', () => {
  const calls = [];
  const selectionError = new Error('selection');
  const tooltipError = new Error('tooltip');
  const fixture = mountedPointer({picker: {point: () => 'A'}, onClick: e => calls.push(e.objectId)});
  fixture.model.subscribe(() => { calls.push('change'); throw selectionError; });
  fixture.pointer.api.onTooltip(() => { calls.push('tooltip'); throw tooltipError; });
  fixture.fire('pointerdown');
  assert.throws(() => fixture.fire('pointerup'), error => error instanceof AggregateError &&
    error.errors.includes(selectionError) && error.errors.includes(tooltipError));
  assert.deepEqual(calls, ['change', 'tooltip', 'A']);
  assert.deepEqual(fixture.model.api.get(), ['A']);
  fixture.dispose();
});

test('an invalid host click resolution is rejected before click notifications', () => {
  const calls = [];
  const fixture = mountedPointer({interaction: {resolvePointSelection: () => ['missing']},
    picker: {point: () => 'A'}, onClick: () => calls.push('select')});
  fixture.pointer.api.onTooltip(() => calls.push('tooltip'));
  fixture.fire('pointerdown');
  assert.throws(() => fixture.fire('pointerup'), /INVALID_SELECTION_ID/);
  assert.deepEqual(calls, []);
  assert.deepEqual(fixture.model.api.get(), []);
  fixture.dispose();
});

const camera = angle => ({x: 50, y: 10, zoom: 2, width: 100, height: 100, angle,
  cos: Math.cos((angle % 360) * Math.PI / 180), sin: Math.sin((angle % 360) * Math.PI / 180)});
const realPicker = () => createSelectionPicker([{selectionId: 'A', visible: true, interactive: true,
  placement: {x: 5, y: 5, width: 10, height: 10}}], () => 0, 200);

test('point filtering searches through overlapping hits separately for selection and tooltip', () => {
  const picker = createSelectionPicker(['device', 'label'].map(selectionId => ({
    selectionId, visible: true, interactive: true, placement: {x: 0, y: 0, width: 20, height: 20},
  })), () => 0, 200);
  const picked = [], tooltips = [], hover = [];
  const fixture = mountedPointer({
    interaction: {pinOnContextMenu: true,
      filterHitCandidate: (id, purpose) => purpose === 'selection' ? id === 'device' : id === 'label'},
    picker: {point: (point, _connections, _view, filter, purpose) => picker.point(point, filter, purpose)},
    isSelectableId: id => id === 'device',
    onClick: event => picked.push(event.objectId),
  });
  const {pointer, fire, model} = fixture;
  pointer.api.onHover(event => hover.push(event.objectId));
  pointer.api.onTooltip(event => tooltips.push([event.phase, event.objectId]));
  fire('pointermove');
  fire('contextmenu', 5, 5, {preventDefault() {}});
  fire('pointerdown');
  fire('pointerup');
  assert.deepEqual(model.api.get(), ['device']);
  assert.deepEqual(picked, ['device']);
  assert.deepEqual(hover, ['label']);
  assert.deepEqual(tooltips, [['show', 'label'], ['pin', 'label'], ['show', 'label']]);
  fixture.dispose();
});

test('rotated click, hover, tooltip and pin use the published camera inverse under CSS anisotropy', () => {
  let published = camera(90);
  const fixture = mountedPointer({view: () => published, picker: realPicker(),
    interaction: {pinOnContextMenu: true}, rect: {left: 0, top: 0, width: 200, height: 50}});
  const hover = [], tooltip = [];
  fixture.pointer.api.onHover(e => hover.push(e));
  fixture.pointer.api.onTooltip(e => tooltip.push(e));
  fixture.fire('pointermove', 60, 15);
  fixture.fire('contextmenu', 60, 15, {preventDefault() {}});
  fixture.fire('pointerdown', 60, 15);
  fixture.fire('pointerup', 60, 15);
  assert.deepEqual(fixture.model.api.get(), ['A']);
  assert.equal(hover[0].objectId, 'A');
  assert.ok(Math.abs(hover[0].world.x - 10) < 1e-12);
  assert.ok(Math.abs(hover[0].world.y - 10) < 1e-12);
  assert.deepEqual(hover[0].screen, {x: 60, y: 15});
  assert.deepEqual(tooltip.map(e => e.phase), ['show', 'pin', 'show']);
  published = camera(0);
  fixture.fire('pointermove', 60, 15);
  assert.equal(hover.at(-1).phase, 'leave');
  fixture.dispose();
});

test('box release uses a newly published camera rotation while retaining the screen rectangle', () => {
  let published = camera(0);
  const fixture = mountedPointer({view: () => published, picker: realPicker()});
  const updates = [];
  fixture.pointer.api.onGesture(e => updates.push(e));
  fixture.fire('pointerdown', 15, 15);
  fixture.fire('pointermove', 45, 45);
  assert.deepEqual(updates.at(-1).ids, []);
  published = camera(90);
  fixture.fire('pointerup', 45, 45);
  assert.deepEqual(fixture.model.api.get(), ['A']);
  assert.deepEqual(updates.at(-1).ids, ['A']);
  assert.ok(Math.abs(updates.at(-1).world.x - 17.5) < 1e-12);
  fixture.dispose();
});

test('paint cancels visited candidates when camera rotation publishes before release', () => {
  let published = camera(90);
  const fixture = mountedPointer({view: () => published, picker: realPicker(), interaction: {drag: 'paint'}});
  const updates = [];
  fixture.pointer.api.onGesture(e => updates.push(e));
  fixture.fire('pointerdown', 15, 30);
  fixture.fire('pointermove', 45, 30);
  assert.deepEqual(updates.at(-1).ids, ['A']);
  published = camera(0);
  fixture.fire('pointerup', 45, 30);
  assert.deepEqual(fixture.model.api.get(), []);
  assert.deepEqual(fixture.phases, ['start', 'update', 'cancel']);
  fixture.dispose();
});

for (const drag of ['box', 'paint']) test('rotated ' + drag + ' commits the final release after early capture loss', () => {
  const fixture = mountedPointer({view: () => camera(90), picker: realPicker(), interaction: {drag}});
  fixture.fire('pointerdown', 15, 15);
  fixture.fire('pointermove', 18, 18);
  fixture.fire('lostpointercapture', 18, 18, {buttons: 0});
  fixture.releaseOutside(125, 45);
  assert.deepEqual(fixture.model.api.get(), ['A']);
  assert.deepEqual(fixture.phases, ['start', 'update', 'end']);
  fixture.dispose();
});

test('rotated middle-button pan keeps screen-relative deltas under CSS anisotropy', () => {
  const deltas = [];
  const fixture = mountedPointer({view: () => camera(90), pan: (x, y) => deltas.push([x, y]),
    rect: {left: 0, top: 0, width: 200, height: 50}});
  fixture.fire('pointerdown', 20, 10, {button: 1});
  fixture.fire('pointerup', 40, 20, {button: 1});
  assert.deepEqual(deltas, [[10, 20]]);
  fixture.dispose();
});

test('point release does not commit a press from before camera rotation publication', () => {
  let published = camera(90);
  const fixture = mountedPointer({view: () => published, picker: realPicker()});
  fixture.fire('pointerdown', 30, 30);
  published = camera(0);
  fixture.fire('pointerup', 30, 30);
  assert.deepEqual(fixture.model.api.get(), []);
  fixture.dispose();
});

test('rotated paint keeps its CSS brush radius with nonuniform canvas scaling', () => {
  for (const offset of [1.99, 2.01]) {
    const fixture = mountedPointer({view: () => camera(90), picker: realPicker(),
      interaction: {drag: 'paint', paintRadius: 2}, rect: {left: 0, top: 0, width: 200, height: 50}});
    fixture.fire('pointerdown', 5, 20 + offset);
    fixture.fire('pointerup', 120, 20 + offset);
    assert.deepEqual(fixture.model.api.get(), offset < 2 ? ['A'] : []);
    fixture.dispose();
  }
});

for (const drag of ['box', 'paint']) test(drag + ' survives full-turn camera normalization at release', () => {
  let published = camera(450);
  const fixture = mountedPointer({view: () => published, picker: realPicker(), interaction: {drag}});
  fixture.fire('pointerdown', 15, 15);
  fixture.fire('pointermove', 45, 45);
  published = camera(90);
  fixture.fire('pointerup', 45, 45);
  assert.deepEqual(fixture.model.api.get(), ['A']);
  assert.deepEqual(fixture.phases, ['start', 'update', 'end']);
  fixture.dispose();
});

test('click pairs follow original hits independently of mapping, filters and selection overrides', () => {
  let hit = 'one';
  const clicks = [];
  const f = mountedPointer({interaction: {resolveSelectionTarget: () => 'A', resolvePointSelection: () => ['A']},
    picker: {point: () => hit}, onClick: e => clicks.push(e.clickCount)});
  function click(timeStamp, clientX = 5, extra = {}) {
    f.fire('pointerdown', clientX, 5, extra);
    f.fire('pointerup', clientX, 5, {...extra, timeStamp});
  }
  click(1);
  hit = 'two';
  click(2); click(502, 9); click(503); click(1004); click(1005, 10);
  click(1006, 10, {shiftKey: true}); click(1007, 10, {shiftKey: true});
  assert.deepEqual(clicks.splice(0), [1,1,2,1,1,1,1,2]);
  f.pointer.setInteraction({isSelectable: () => false});
  click(1010); click(1011, 5, {pointerType: 'touch'}); click(1012, 5, {pointerType: 'touch'});
  hit = null;
  click(1013); click(1014);
  assert.deepEqual(clicks, [1,1,2,1,1]);
  f.dispose();
});

test('only changed click contexts invalidate presses and pending reports, preserving selection pairs', () => {
  const clicks = [];
  const f = mountedPointer({interaction: {clickContext: 'a', deselectOnTargetDoubleClick: true},
    picker: {point: () => 'A'}, onClick: e => clicks.push(e.clickCount)});
  const click = () => { f.fire('pointerdown'); f.fire('pointerup', 5, 5, {timeStamp: 10}); };
  f.model.api.set(['A']);
  click();
  f.pointer.setInteraction({clickContext: 'b'});
  click();
  assert.deepEqual(f.model.api.get(), []);
  assert.deepEqual(clicks.splice(0), [1,1]);
  assert.throws(() => f.pointer.setInteraction({clickContext: 1}), /INVALID_SELECTION_INTERACTION/);
  f.pointer.setInteraction({wheelZoom: false, clickContext: 'b'});
  click();
  assert.deepEqual(clicks.splice(0), [2]);
  f.fire('pointerdown');
  f.pointer.setInteraction({clickContext: 'a'});
  f.pointer.setInteraction({clickContext: 'b'});
  f.fire('pointerup');
  assert.deepEqual(clicks, []);
  f.model.api.clear();
  const stop = f.model.subscribe(() => f.pointer.setInteraction({clickContext: 'new'}));
  click();
  stop();
  assert.deepEqual(f.model.api.get(), ['A']);
  assert.deepEqual(clicks, []);
  click();
  f.pointer.cancel();
  click();
  f.fire('pointerdown'); f.fire('pointermove', 20); f.fire('pointerup', 20);
  click();
  assert.deepEqual(clicks, [1,1,1]);
  f.dispose();
});
