import {createPointerObservation} from './pointer-observation.mjs';
import {createSelectionPreview} from './selection-preview.mjs';

const operations = ['replace', 'add', 'remove', 'toggle'];
const defaults = Object.freeze({drag: 'pan', operation: 'replace', partialIntersection: true,
  paintRadius: 0, clearOnBlankClick: 'single', deselectOnTargetDoubleClick: false,
  pinOnContextMenu: false, hoverDuringPress: false, wheelZoom: true, resolvePointSelection: null, resolveOperation: null, isSelectable: null});

export function selectionInteraction(patch = {}, previous = defaults) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
      Object.keys(patch).some(key => !Object.hasOwn(defaults, key))) throw new Error('INVALID_SELECTION_INTERACTION');
  const next = {...previous, ...patch};
  if (!['pan', 'box', 'paint'].includes(next.drag) || !operations.includes(next.operation) ||
      !['single', 'double', 'never'].includes(next.clearOnBlankClick) ||
      !Number.isFinite(next.paintRadius) || next.paintRadius < 0 ||
      ['partialIntersection', 'deselectOnTargetDoubleClick', 'pinOnContextMenu', 'hoverDuringPress', 'wheelZoom'].some(k => typeof next[k] !== 'boolean') ||
      ['isSelectable', 'resolvePointSelection', 'resolveOperation'].some(k => next[k] != null && typeof next[k] !== 'function')) {
    throw new Error('INVALID_SELECTION_INTERACTION');
  }
  return Object.freeze(next);
}

function withinSlop(a, b) { return Math.abs(a.x - b.x) <= 4 && Math.abs(a.y - b.y) <= 4; }
function screenAt(event, rect) { return {x: event.clientX - rect.left, y: event.clientY - rect.top}; }
function inside(p, rect) { return p.x >= 0 && p.x < rect.width && p.y >= 0 && p.y < rect.height; }
function world(p, rect, view) {
  return {x: (p.x * view.width / rect.width - view.x) / view.zoom,
    y: (p.y * view.height / rect.height - view.y) / view.zoom};
}
function eligible(id, policy) { return id !== null && policy.isSelectable && !policy.isSelectable(id) ? null : id; }
function modifiers(event) {
  return Object.freeze({ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey, alt: event.altKey});
}
function sameView(a, b) {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.zoom === b.zoom;
}
function sameSurface(a, b) {
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

// Capture delivers positions beyond the canvas. Clip each segment separately:
// moving outside along two edges must not paint a diagonal across the drawing.
function clipped(a, b, rect) {
  let lo = 0, hi = 1;
  for (const [axis, limit] of [['x', rect.width], ['y', rect.height]]) {
    const delta = b[axis] - a[axis];
    if (delta === 0) {
      if (a[axis] < 0 || a[axis] > limit) return null;
    } else {
      const t0 = -a[axis] / delta, t1 = (limit - a[axis]) / delta;
      lo = Math.max(lo, Math.min(t0, t1));
      hi = Math.min(hi, Math.max(t0, t1));
      if (lo > hi) return null;
    }
  }
  const at = t => ({x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t});
  return [at(lo), at(hi)];
}

export function createSelectionPointer({interaction, view, picker, selection, pan, onSelect}) {
  const observation = createPointerObservation();
  let canvas, active, previousClick, disposed = false;

  function alive() { if (disposed) throw new Error('DISPOSED'); }
  function observed(event, screen, rect, state, objectId) {
    return {screen, world: world(screen, rect, state), objectId, pointerId: event.pointerId ?? 0,
      pointerType: event.pointerType || 'mouse', modifiers: modifiers(event)};
  }
  function notify(g, phase, ids) {
    if (!observation.hasGestureSubscribers()) return;
    const field = p => Object.freeze({...p});
    const event = Object.freeze({gesture: g.mode, phase, ids: Object.freeze(ids),
      objectId: g.target, operation: g.operation, modifiers: g.modifiers,
      pointerId: g.pointerId, pointerType: g.pointerType, screen: field(g.last),
      world: field(world(g.last, g.rect, g.view))});
    observation.gesture(event);
  }
  function detach(g) {
    active = null;
    if (g.releaseWatch) {
      g.releaseWatch.abort();
      clearTimeout(g.releaseTimeout);
    }
    g.preview?.dispose();
    if (canvas?.hasPointerCapture(g.pointerId)) canvas.releasePointerCapture(g.pointerId);
  }
  function cancel() {
    const g = active;
    previousClick = null;
    if (!g) return false;
    detach(g);
    if (g.moved && g.mode !== 'pan') notify(g, 'cancel', []);
    return true;
  }

  function pointerdown(event) {
    const state = view();
    if (active || !state || ![0, 1].includes(event.button) || event.isPrimary === false) return;
    const rect = canvas.getBoundingClientRect(), start = screenAt(event, rect);
    if (!inside(start, rect)) return;
    const policy = interaction;
    const pressed = event.button === 0 ? picker.point(world(start, rect, state)) : null;
    const target = eligible(pressed, policy);
    const keys = modifiers(event);
    const operation = event.button === 0 && policy.resolveOperation
      ? policy.resolveOperation({objectId: target, selected: selection.api.get(), operation: policy.operation,
        drag: policy.drag, modifiers: keys}) ?? policy.operation : policy.operation;
    if (!operations.includes(operation)) throw new Error('INVALID_SELECTION_OPERATION');
    if (disposed) return;
    canvas.setPointerCapture(event.pointerId);
    active = {pointerId: event.pointerId, pointerType: event.pointerType, button: event.button,
      mode: event.button === 1 ? 'pan' : policy.drag, operation, policy, modifiers: keys, pressed, target,
      start, last: start, view: state, rect, moved: false, wasSelected: target !== null && selection.has(target)};
  }

  function boxIds(g) {
    const {start, last, rect} = g;
    const left = Math.max(0, Math.min(start.x, last.x));
    const top = Math.max(0, Math.min(start.y, last.y));
    const right = Math.min(rect.width, Math.max(start.x, last.x));
    const bottom = Math.min(rect.height, Math.max(start.y, last.y));
    if (left > right || top > bottom) return [];
    return picker.box(world({x: left, y: top}, rect, g.view), world({x: right, y: bottom}, rect, g.view),
      g.policy.partialIntersection, g.policy.isSelectable);
  }
  function step(g, event) {
    const rect = canvas.getBoundingClientRect();
    const state = view();
    if (!state || !rect.width || !rect.height) { cancel(); return; }
    const surfaceChanged = !sameSurface(g.rect, rect);
    const changed = surfaceChanged || (g.mode !== 'pan' && !sameView(g.view, state));
    if (changed) {
      if (g.mode !== 'box') { cancel(); return; }
      // Keep the marquee at its client coordinates. On release it selects the
      // portion of the last submitted frame underneath the visible rectangle.
      if (surfaceChanged) {
        const dx = g.rect.left - rect.left, dy = g.rect.top - rect.top;
        g.start = {x: g.start.x + dx, y: g.start.y + dy};
        g.last = {x: g.last.x + dx, y: g.last.y + dy};
        g.preview?.setBounds(rect);
        g.rect = rect;
      }
      g.view = state;
      g.clickInvalidated = true;
    }
    const next = screenAt(event, rect);
    if (!g.moved) {
      if (withinSlop(g.start, next)) return;
      g.moved = true;
      previousClick = null;
      if (g.mode !== 'pan') {
        g.preview = createSelectionPreview(canvas, rect, g.mode, g.policy.paintRadius);
        if (g.mode === 'paint') g.visited = new Set();
        notify(g, 'start', []);
        if (active !== g) return;
      }
    }
    const last = g.last;
    if (!changed && last.x === next.x && last.y === next.y) return;
    g.last = next;
    if (g.mode === 'pan') {
      pan((next.x - last.x) * g.view.width / rect.width, (next.y - last.y) * g.view.height / rect.height);
    } else if (g.mode === 'box') {
      g.preview.draw(g.start, next);
      if (observation.hasGestureSubscribers()) notify(g, 'update', boxIds(g));
    } else {
      const segment = clipped(last, next, rect);
      if (!segment) return;
      const [a, b] = segment;
      g.preview.draw(a, b);
      const ids = picker.stroke(world(a, rect, g.view), world(b, rect, g.view),
        g.policy.paintRadius * g.view.width / (rect.width * g.view.zoom), g.visited, g.policy.isSelectable);
      if (ids.length) notify(g, 'update', ids);
    }
  }
  function moveActive(g, event) {
    try {
      if (g.mode === 'paint') {
        for (const sample of event.getCoalescedEvents?.() ?? []) {
          if (active !== g) return;
          step(g, sample);
        }
      }
      if (active === g) step(g, event);
    } catch (error) {
      if (active === g) cancel();
      throw error;
    }
  }
  function observationSample(event) {
    const rect = canvas.getBoundingClientRect(), state = view();
    if (!state || !rect.width || !rect.height) return null;
    const p = screenAt(event, rect);
    const id = inside(p, rect) ? picker.point(world(p, rect, state)) : null;
    return observed(event, p, rect, state, id);
  }
  function pointermove(event) {
    if (active) {
      if (event.pointerId !== active.pointerId || active.releaseWatch) return;
      const g = active;
      moveActive(g, event);
      if (disposed || !g.policy.hoverDuringPress) return;
    }
    if (event.isPrimary !== false && observation.hasSubscribers()) {
      const sample = observationSample(event);
      if (sample) observation.move(sample);
    }
  }
  function pointClick(g, event) {
    const state = view(), p = screenAt(event, g.rect);
    if (!inside(p, g.rect) || !sameView(g.view, state)) { previousClick = null; return; }
    const hit = picker.point(world(p, g.rect, state));
    if (hit !== g.pressed) { previousClick = null; return; }
    const id = eligible(hit, g.policy);
    if (disposed || id !== g.target) { previousClick = null; return; }
    const first = previousClick;
    const twice = !!first && first.id === id && first.pointerType === event.pointerType &&
      event.timeStamp - first.time <= 500 && withinSlop(first.p, p);
    previousClick = twice ? null : {id, p, time: event.timeStamp, pointerType: event.pointerType, selected: g.wasSelected};
    if (id === null) {
      if (g.policy.clearOnBlankClick === 'single' || (twice && g.policy.clearOnBlankClick === 'double')) {
        selection.commit([], 'replace', 'point');
      }
    } else {
      const resolved = g.policy.resolvePointSelection?.({objectId: id, selected: selection.api.get(),
        operation: g.operation, modifiers: g.modifiers});
      if (disposed) return;
      if (resolved !== undefined) {
        previousClick = null;
        selection.commit(resolved, 'replace', 'point');
      } else if (g.operation === 'replace' && twice && first.selected && g.policy.deselectOnTargetDoubleClick) {
        selection.commit([id], 'remove', 'point');
      } else {
        if (g.operation !== 'replace') previousClick = null;
        selection.commit([id], g.operation, 'point');
      }
    }
    if (disposed) return;
    if (observation.hasSubscribers()) observation.point(observed(event, p, g.rect, state, hit));
    if (!disposed) onSelect({objectId: id});
  }
  function pointerup(event) {
    const g = active;
    if (!g || event.pointerId !== g.pointerId || event.button !== g.button) return;
    moveActive(g, event);
    if (active !== g) return;
    detach(g);
    if (!g.moved) {
      if (g.clickInvalidated) previousClick = null;
      else if (g.button === 0) pointClick(g, event);
      return;
    }
    if (g.mode === 'pan') return;
    const ids = g.mode === 'box' ? boxIds(g) : [...g.visited];
    // Selection listeners can fail after the model has committed. Finish the
    // observed gesture before surfacing either channel's listener errors.
    let failure;
    try { selection.commit(ids, g.operation, g.mode); }
    catch (error) { failure = {error}; }
    try { if (!disposed) notify(g, 'end', ids); }
    catch (error) {
      if (failure) throw new AggregateError([failure.error, error], 'SELECTION_GESTURE_ERRORS');
      throw error;
    }
    if (failure) throw failure.error;
  }
  function pointercancel(event) {
    if (event.pointerId !== active?.pointerId) return;
    try { cancel(); } finally { if (!disposed) observation.leave(); }
  }
  function lostpointercapture(event) {
    const g = active;
    if (!g || g.pointerId !== event.pointerId) return;
    if (g.mode === 'pan' || g.pointerType !== 'mouse' || event.buttons !== 0) {
      pointercancel(event);
      return;
    }
    // Chrome on macOS can drop capture during release, before pointerup.
    // The final coordinates may land outside the canvas. Only pointerup commits.
    if (g.releaseWatch) return;
    g.releaseWatch = new AbortController();
    const options = {capture: true, signal: g.releaseWatch.signal};
    const target = canvas.ownerDocument.defaultView;
    target.addEventListener('pointerup', pointerup, options);
    target.addEventListener('pointercancel', pointercancel, options);
    target.addEventListener('pointerdown', pointercancel, options);
    // Retire an abandoned gesture if no further input arrives.
    g.releaseTimeout = setTimeout(cancel, 500);
  }
  function contextmenu(event) {
    if (interaction.pinOnContextMenu && observation.hasSubscribers()) {
      const sample = observationSample(event);
      if (sample && observation.pin(sample)) event.preventDefault();
    }
  }
  function blur() {
    try { cancel(); } finally { if (!disposed) observation.leave(); }
  }
  const listeners = {pointerdown, pointermove, pointerup, pointercancel, lostpointercapture,
    pointerleave: () => observation.leave(), contextmenu};

  return {
    api: observation.api,
    wheelEnabled() { return interaction.wheelZoom; },
    setInteraction(patch) { alive(); interaction = selectionInteraction(patch, interaction); },
    cancel() { alive(); return cancel(); },
    mount(element) {
      canvas = element;
      for (const [name, fn] of Object.entries(listeners)) canvas.addEventListener(name, fn);
      canvas.ownerDocument.defaultView.addEventListener('blur', blur);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (active) detach(active);
      observation.dispose();
      if (canvas) {
        for (const [name, fn] of Object.entries(listeners)) canvas.removeEventListener(name, fn);
        canvas.ownerDocument.defaultView.removeEventListener('blur', blur);
      }
      canvas = null; previousClick = null; interaction = null;
    },
  };
}
