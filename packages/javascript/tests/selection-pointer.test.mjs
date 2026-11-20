import assert from 'node:assert/strict';
import test from 'node:test';
import {createSelectionModel} from '../src/selection-model.mjs';
import {createSelectionPointer, selectionInteraction} from '../src/selection-pointer.mjs';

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

function mountedPointer({interaction = {drag: 'box'}, picker = {}, onSelect = () => {}} = {}) {
  const listeners = new Map();
  let captured = false, removed = false;
  const context = {setTransform() {}, setLineDash() {}, clearRect() {}, strokeRect() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}};
  const overlay = {style: {}, setAttribute() {}, getContext: () => context, remove() { removed = true; }};
  const canvas = {
    ownerDocument: {defaultView: new EventTarget(), body: {appendChild() {}}, createElement: () => overlay},
    addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name),
    hasPointerCapture: () => captured, releasePointerCapture() { captured = false; }, setPointerCapture() { captured = true; },
    getBoundingClientRect: () => ({left: 0, top: 0, width: 100, height: 100}),
  };
  const model = createSelectionModel({isSelectableId: id => id === 'A', invalidate() {}});
  const pointer = createSelectionPointer({interaction: selectionInteraction(interaction), selection: model, onSelect,
    view: () => ({x:0, y:0, width:100, height:100, zoom:1}), picker: {point: () => null, box: () => ['A'], ...picker}});
  const phases = [];

  pointer.api.onGesture(({phase}) => phases.push(phase));
  pointer.mount(canvas);
  const event = {button: 0, pointerId: 1, pointerType: 'mouse', clientX: 5, clientY: 5,
    ctrlKey: false, altKey: false, metaKey: false, shiftKey: false};
  const fire = (type, x = 5) => listeners.get(type)({...event, clientX: x});
  return {pointer, model, phases, fire, get captured() { return captured; }, get removed() { return removed; },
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
