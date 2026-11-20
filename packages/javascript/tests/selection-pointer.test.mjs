import assert from 'node:assert/strict';
import test from 'node:test';
import {createSelectionModel} from '../src/selection-model.mjs';
import {createSelectionPointer, selectionInteraction} from '../src/selection-pointer.mjs';
import {createSelectionPicker} from '../src/selection-picking.mjs';

test('invalid interaction patches leave the captured policy intact', () => {
  const policy = selectionInteraction({drag: 'paint', operation: 'add', wheelZoom: false});
  for (const patch of [{operation: 'subtract'}, {drag: 'box', paintRadius: -1}, {isSelectable: 1},
    {key: 'Shift'}, {hoverDuringPress: true, wheelZoom: 'false'}]) {
    assert.throws(() => selectionInteraction(patch, policy), /INVALID_SELECTION_INTERACTION/);
  }
  assert.equal(policy.drag, 'paint');
  assert.equal(policy.operation, 'add');
  assert.equal(policy.wheelZoom, false);
});

function mountedPointer({interaction = {drag: 'box'}, picker = {}, onSelect = () => {},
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
  const model = createSelectionModel({isSelectableId: id => id === 'A', invalidate() {}});
  const pointer = createSelectionPointer({interaction: selectionInteraction(interaction), selection: model, onSelect,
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

test('a failing selection subscriber still ends the committed gesture and releases capture', () => {
  const fixture = mountedPointer();
  const {model, phases, fire} = fixture;
  const failure = new Error('host selection listener failed');
  model.api.onChange(() => { throw failure; });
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

test('a committed click delivers selection, tooltip and onSelect even when listeners throw', () => {
  const calls = [];
  const selectionError = new Error('selection');
  const tooltipError = new Error('tooltip');
  const fixture = mountedPointer({picker: {point: () => 'A'}, onSelect: e => calls.push(e.objectId)});
  fixture.model.api.onChange(() => { calls.push('change'); throw selectionError; });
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
    picker: {point: () => 'A'}, onSelect: () => calls.push('select')});
  fixture.pointer.api.onTooltip(() => calls.push('tooltip'));
  fixture.fire('pointerdown');
  assert.throws(() => fixture.fire('pointerup'), /INVALID_SELECTION_ID/);
  assert.deepEqual(calls, []);
  assert.deepEqual(fixture.model.api.get(), []);
  fixture.dispose();
});

const camera = angle => ({x: 50, y: 10, zoom: 2, width: 100, height: 100, angle,
  cos: Math.cos((angle % 360) * Math.PI / 180), sin: Math.sin((angle % 360) * Math.PI / 180)});
const realPicker = () => createSelectionPicker([{selectionId: 'A', visible: true, selectable: true,
  placement: {x: 5, y: 5, width: 10, height: 10}}], () => 0, 200);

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
