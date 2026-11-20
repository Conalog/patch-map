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

test('a failing selection subscriber still ends the committed gesture and releases capture', () => {
  const listeners = new Map();
  let captured = false, removed = false;
  const context = {setTransform() {}, setLineDash() {}, clearRect() {}, strokeRect() {}, fillRect() {}};
  const overlay = {style: {}, setAttribute() {}, getContext: () => context, remove() { removed = true; }};
  const canvas = {
    ownerDocument: {defaultView: new EventTarget(), body: {appendChild() {}}, createElement: () => overlay},
    addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name),
    hasPointerCapture: () => captured, releasePointerCapture() { captured = false; }, setPointerCapture() { captured = true; },
    getBoundingClientRect: () => ({left: 0, top: 0, width: 100, height: 100}),
  };
  const model = createSelectionModel({isSelectableId: id => id === 'A', invalidate() {}});
  const pointer = createSelectionPointer({interaction: selectionInteraction({drag: 'box'}), selection: model,
    view: () => ({x:0, y:0, width:100, height:100, zoom:1}), picker: {point: () => null, box: () => ['A']}});
  const phases = [];
  const failure = new Error('host selection listener failed');
  model.api.onChange(() => { throw failure; });
  pointer.api.onGesture(({phase}) => phases.push(phase));
  pointer.mount(canvas);
  const event = {button: 0, pointerId: 1, pointerType: 'mouse', clientX: 5, clientY: 5};
  listeners.get('pointerdown')(event);
  assert.throws(() => listeners.get('pointerup')({...event, clientX: 50}), e => e === failure);
  assert.deepEqual(model.api.get(), ['A']);
  assert.deepEqual(phases, ['start', 'update', 'end']);
  assert.equal(captured, false);
  assert.equal(removed, true);
  pointer.dispose();
  model.dispose();
  assert.equal(listeners.size, 0);
});
