import {deliverNotifications} from './selection-model.mjs';
import {createPointerObservation} from './pointer-observation.mjs';
import {createSelectionPreview} from './selection-preview.mjs';
import {screenToWorld} from './camera-geometry.mjs';
import {cameraAngle} from './selection-region.mjs';

const operations = ['replace', 'add', 'remove', 'toggle'];
const dragModes = ['pan', 'box', 'paint'];
const clearOnBlankModes = ['single', 'double', 'never'];
const defaults = Object.freeze({clickContext: '', drag: 'pan', operation: 'replace', partialIntersection: true,
  paintRadius: 0, showPaintPath: true, clearOnBlankClick: 'single', deselectOnTargetDoubleClick: false,
  pinOnContextMenu: false, hoverDuringPress: false, wheelZoom: true, moveObjects: true, pickConnections: false,
  resolvePointSelection: null, resolveGesture: null, isSelectable: null, resolveSelectionTarget: null,
  resolveBoxSelectionTargets: null, filterHitCandidate: null});

export function selectionInteraction(patch = {}, previous = defaults) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
      Object.keys(patch).some(key => !Object.hasOwn(defaults, key))) throw new Error('INVALID_SELECTION_INTERACTION');
  const next = {...previous, ...patch};
  if (typeof next.clickContext !== 'string' || !dragModes.includes(next.drag) || !operations.includes(next.operation) ||
      !clearOnBlankModes.includes(next.clearOnBlankClick) ||
      !Number.isFinite(next.paintRadius) || next.paintRadius < 0 ||
      ['partialIntersection', 'showPaintPath', 'deselectOnTargetDoubleClick', 'pinOnContextMenu', 'hoverDuringPress', 'wheelZoom', 'moveObjects', 'pickConnections'].some(k => typeof next[k] !== 'boolean') ||
      ['isSelectable', 'resolvePointSelection', 'resolveGesture', 'resolveSelectionTarget',
        'resolveBoxSelectionTargets', 'filterHitCandidate']
        .some(k => next[k] != null && typeof next[k] !== 'function')) {
    throw new Error('INVALID_SELECTION_INTERACTION');
  }
  return Object.freeze(next);
}

function gestureDecision(value, policy) {
  if (value == null) return policy;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_GESTURE_DECISION');
  const prototype = Object.getPrototypeOf(value);
  if ((prototype !== null && Object.getPrototypeOf(prototype) !== null) ||
      Reflect.ownKeys(value).some(key => !['drag', 'operation', 'clearOnBlankClick'].includes(key))) {
    throw new Error('INVALID_GESTURE_DECISION');
  }
  const {drag = policy.drag, operation = policy.operation, clearOnBlankClick = policy.clearOnBlankClick} = value;
  if (!dragModes.includes(drag) || !operations.includes(operation) ||
      !clearOnBlankModes.includes(clearOnBlankClick)) throw new Error('INVALID_GESTURE_DECISION');
  return {drag, operation, clearOnBlankClick};
}

function withinSlop(a, b) { return Math.abs(a.x - b.x) <= 4 && Math.abs(a.y - b.y) <= 4; }
function screenAt(event, rect) { return {x: event.clientX - rect.left, y: event.clientY - rect.top}; }
function inside(p, rect) { return p.x >= 0 && p.x < rect.width && p.y >= 0 && p.y < rect.height; }
function edgeDirection(value, size, distance) {
  const margin = Math.min(distance, size / 2);
  return value < margin ? 1 : value > size - margin ? -1 : 0;
}
function world(p, rect, view) {
  return screenToWorld(view, p.x * view.width / rect.width, p.y * view.height / rect.height);
}
function screen(p, rect, view) {
  return {
    x: (view.x + view.zoom * (view.cos * p.x - view.sin * p.y)) * rect.width / view.width,
    y: (view.y + view.zoom * (view.sin * p.x + view.cos * p.y)) * rect.height / view.height,
  };
}
function regionPoint(p, rect, view) {
  return {x: (p.x * view.width / rect.width - view.x) / view.zoom,
    y: (p.y * view.height / rect.height - view.y) / view.zoom};
}
function eligible(id, policy) {
  if (id === null) return null;
  const target = policy.resolveSelectionTarget ? policy.resolveSelectionTarget(id) : id;
  if (target === null) return null;
  if (typeof target !== 'string' || !target) throw new Error('INVALID_SELECTION_TARGET');
  return policy.isSelectable && !policy.isSelectable(target) ? null : target;
}

function logicalIds(g, raw) {
  if (!g.targets) return raw;
  return [...new Set(raw.map(id => g.targets.get(id)))];
}
function modifiers(event) {
  return Object.freeze({ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey, alt: event.altKey});
}
function sameView(a, b) {
  return !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height &&
    a.zoom === b.zoom && cameraAngle(a) === cameraAngle(b);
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

export function createSelectionPointer({interaction, view, picker, selection, pan, beginMove, selectionFrameTarget,
  edgePan, onClick, canStart}) {
  const observation = createPointerObservation();
  let canvas, active, previousClick, disposed = false;
  // Selection pairs use mapped IDs and resolver policy. Event pairs use the original hit.
  let previousHit = null, clickGeneration = 0;
  function countHit(hit, p, event, keys) {
    const first = previousHit;
    const elapsed = first && event.timeStamp - first.time;
    const twice = first && first.hit === hit && first.pointerType === event.pointerType &&
      elapsed >= 0 && elapsed <= 500 && withinSlop(first.p, p) &&
      first.keys.shift === keys.shift && first.keys.alt === keys.alt &&
      first.keys.ctrl === keys.ctrl && first.keys.meta === keys.meta;
    previousHit = twice || hit === null ? null : {hit, p, time: event.timeStamp, pointerType: event.pointerType, keys};
    return twice ? 2 : 1;
  }

  function alive() { if (disposed) throw new Error('DISPOSED'); }
  function observed(event, screen, rect, state, objectId) {
    return {screen, world: world(screen, rect, state), objectId, pointerId: event.pointerId ?? 0,
      pointerType: event.pointerType || 'mouse', modifiers: modifiers(event)};
  }
  function notify(g, phase, ids, selected) {
    if (!observation.hasGestureSubscribers()) return;
    const field = p => Object.freeze({...p});
    const event = Object.freeze({gesture: g.drag, phase, ids: Object.freeze(ids),
      ...(g.drag === 'box' && {selected: Object.freeze(selected ?? selection.api.get())}),
      objectId: g.target, operation: g.operation, modifiers: g.modifiers,
      pointerId: g.pointerId, pointerType: g.pointerType, screen: field(g.last),
      world: field(world(g.last, g.rect, g.view))});
    observation.gesture(event);
  }
  function detach(g) {
    active = null;
    if (g.edgeFrame !== undefined) cancelAnimationFrame(g.edgeFrame);
    if (g.releaseWatch) {
      g.releaseWatch.abort();
      clearTimeout(g.releaseTimeout);
    }
    g.preview?.dispose();
    if (canvas?.hasPointerCapture(g.pointerId)) canvas.releasePointerCapture(g.pointerId);
  }
  function cancel() {
    const g = active;
    previousClick = previousHit = null;
    if (!g) return false;
    detach(g);
    if (g.drag === 'move') g.move.cancel();
    else if (g.drag && g.drag !== 'pan') notify(g, 'cancel', []);
    return true;
  }

  function pointerdown(event) {
    const state = view();
    if (active || !state || ![0, 1].includes(event.button) || event.isPrimary === false || canStart?.() === false) return;
    const rect = canvas.getBoundingClientRect(), start = screenAt(event, rect);
    if (!inside(start, rect)) return;
    const policy = interaction;
    const worldStart = event.button === 0 ? world(start, rect, state) : null;
    const g = {clickGeneration, pointerId: event.pointerId, pointerType: event.pointerType, button: event.button,
      policy, modifiers: modifiers(event), pressed: null, start, last: start, view: state, rect,
      drag: null, dragMode: event.button === 1 ? 'pan' : policy.drag, operation: policy.operation,
      clearOnBlankClick: policy.clearOnBlankClick};
    active = g;
    try {
      if (worldStart) g.pressed = picker.point(worldStart, policy.pickConnections, state, policy.filterHitCandidate, 'selection');
      if (active !== g) return;
      g.target = eligible(g.pressed, policy);
      if (active !== g) return;
      const frame = worldStart && policy.moveObjects && selectionFrameTarget &&
        !(g.modifiers.ctrl || g.modifiers.meta || g.modifiers.alt)
        ? selectionFrameTarget(worldStart, selection.api.get()) : null;
      const moveTarget = frame?.id ?? g.target;
      if (event.button === 0 && policy.resolveGesture) {
        const value = policy.resolveGesture({objectId: moveTarget, selected: selection.api.get(),
          operation: policy.operation, drag: policy.drag, modifiers: g.modifiers});
        if (active !== g) return;
        const decision = gestureDecision(value, policy);
        if (active !== g) return;
        g.dragMode = decision.drag;
        g.operation = decision.operation;
        g.clearOnBlankClick = decision.clearOnBlankClick;
      }
      g.wasSelected = g.target !== null && selection.has(g.target);
      g.moveFromSelectionFrame = !!frame && (g.dragMode === 'pan' || (g.modifiers.shift && g.dragMode === 'box'));
      if (beginMove && policy.moveObjects && worldStart && moveTarget !== null &&
          (g.dragMode === 'pan' || g.moveFromSelectionFrame)) {
        g.move = g.moveFromSelectionFrame && !frame.movable ? null : beginMove(moveTarget);
        if (g.move) {
          g.dragMode = 'move';
          g.worldStart = worldStart;
        } else if (g.moveFromSelectionFrame) {
          g.dragMode = null;
        }
      }
      if (policy.resolveSelectionTarget) {
        g.targets = new Map();
        g.filter = id => {
          if (active !== g) return false;
          if (!g.targets.has(id)) g.targets.set(id, eligible(id, policy));
          return g.targets.get(id) !== null;
        };
      } else {
        g.filter = policy.isSelectable && (id => active === g && policy.isSelectable(id));
      }
      if (g.dragMode === 'box') g.boxStart = new Set(selection.api.get());
      canvas.setPointerCapture(event.pointerId);
    } catch (error) { abortFailedGesture(g, error); }
  }

  function boxIds(g) {
    const {start, last, rect} = g;
    const end = g.edgeAnchor ? {x: Math.max(0, Math.min(rect.width, last.x)), y: Math.max(0, Math.min(rect.height, last.y))} : last;
    const left = Math.max(g.edgeAnchor ? -Infinity : 0, Math.min(start.x, end.x));
    const top = Math.max(g.edgeAnchor ? -Infinity : 0, Math.min(start.y, end.y));
    const right = Math.min(g.edgeAnchor ? Infinity : rect.width, Math.max(start.x, end.x));
    const bottom = Math.min(g.edgeAnchor ? Infinity : rect.height, Math.max(start.y, end.y));
    if (left > right || top > bottom) return [];
    const ids = logicalIds(g, picker.box(regionPoint({x: left, y: top}, rect, g.view),
      regionPoint({x: right, y: bottom}, rect, g.view), g.policy.partialIntersection, g.filter, g.view, g.policy.pickConnections));
    if (active !== g || !g.policy.resolveBoxSelectionTargets) return ids;
    const targets = g.policy.resolveBoxSelectionTargets(ids);
    if (active !== g) return [];
    if (!Array.isArray(targets)) throw new Error('INVALID_BOX_SELECTION_TARGETS');
    return [...new Set(targets.filter(selection.api.canSelect))];
  }
  function step(g, event) {
    const rect = canvas.getBoundingClientRect();
    const state = view();
    if (!state || !rect.width || !rect.height) { cancel(); return; }
    const mode = g.dragMode;
    const surfaceChanged = !sameSurface(g.rect, rect);
    const changed = surfaceChanged || (mode !== 'pan' && !sameView(g.view, state));
    if (changed) {
      const edgeMove = mode === 'move' && g.edgePanning && !surfaceChanged &&
        state.zoom === g.view.zoom && cameraAngle(state) === cameraAngle(g.view);
      if (mode !== 'box' && !edgeMove) { cancel(); return; }
      if (surfaceChanged) {
        const dx = g.rect.left - rect.left, dy = g.rect.top - rect.top;
        g.start = {x: g.start.x + dx, y: g.start.y + dy};
        g.last = {x: g.last.x + dx, y: g.last.y + dy};
        g.preview?.setBounds(rect);
        g.rect = rect;
      }
      if (g.edgeAnchor) g.start = screen(g.edgeAnchor, rect, state);
      g.view = state;
      g.clickInvalidated = true;
    }
    const next = screenAt(event, rect);
    if (!g.drag) {
      if (withinSlop(g.start, next)) return;
      if (mode === null) { g.clickInvalidated = true; return; }
      g.drag = mode;
      previousClick = previousHit = null;
      if (g.drag === 'move') {
        if (!g.moveFromSelectionFrame && !g.wasSelected) {
          // Drag selection belongs to the move, including its cancellation.
          g.move.captureSelection?.();
          selection.commit([g.target], 'replace', 'point', undefined, true);
        }
      } else if (g.drag !== 'pan') {
        if (g.drag === 'box' || g.policy.showPaintPath) {
          g.preview = createSelectionPreview(canvas, rect, g.drag, g.policy.paintRadius);
        }
        if (g.drag === 'paint') {
          g.visited = new Set();
          if (g.targets) g.paintedIds = new Set();
          // Paint cancels on a surface or camera change, so this metric lasts for the stroke.
          const scaleX = rect.width / state.width, scaleY = rect.height / state.height;
          g.radius = g.policy.paintRadius / (scaleX * state.zoom);
          g.yScale = scaleY / scaleX;
        }
        notify(g, 'start', [], g.boxStart && [...g.boxStart]);
        if (active !== g) return;
      }
    }
    const last = g.last;
    const axisModifierChanged = g.drag === 'move' && event.shiftKey !== g.moveShift;
    if (!changed && !axisModifierChanged && last.x === next.x && last.y === next.y) return;
    g.last = next;
    if (g.drag === 'pan') {
      pan((next.x - last.x) * g.view.width / rect.width, (next.y - last.y) * g.view.height / rect.height);
    } else if (g.drag === 'move') {
      g.moveShift = event.shiftKey;
      const target = world(next, rect, g.view);
      if (active === g) g.move.preview(target.x - g.worldStart.x, target.y - g.worldStart.y, modifiers(event));
    } else if (g.drag === 'box') {
      g.preview.draw(g.start, next);
      if (observation.hasGestureSubscribers()) {
        const ids = boxIds(g);
        if (active === g) notify(g, 'update', ids, selection.project(ids, g.operation, g.boxStart));
      }
    } else {
      const segment = clipped(last, next, rect);
      if (!segment) return;
      const [a, b] = segment;
      g.preview?.draw(a, b);
      let ids = logicalIds(g, picker.stroke(regionPoint(a, rect, g.view), regionPoint(b, rect, g.view),
        g.radius, g.visited, g.filter, g.yScale, g.view));
      if (g.paintedIds) {
        ids = ids.filter(id => !g.paintedIds.has(id));
        for (const id of ids) g.paintedIds.add(id);
      }
      if (active === g && ids.length) notify(g, 'update', ids);
    }
  }
  function abortFailedGesture(g, error) {
    if (active === g) {
      try { cancel(); }
      catch (cancelError) { throw new AggregateError([error, cancelError], 'SELECTION_GESTURE_ERRORS'); }
    }
    throw error;
  }
  function updateEdgePan(g, event) {
    if (!edgePan || (g.drag !== 'move' && g.drag !== 'box') || g.pointerType !== 'mouse') return;
    g.edgeEvent = event;
    const {distance: margin, speed} = edgePan;
    if (g.edgeFrame !== undefined || (!edgeDirection(g.last.x, g.rect.width, margin) &&
        !edgeDirection(g.last.y, g.rect.height, margin))) return;
    let previous = performance.now();
    function tick(now) {
      g.edgeFrame = undefined;
      if (active !== g || g.releasing) return;
      try {
        step(g, g.edgeEvent);
        if (active !== g) return;
        const x = edgeDirection(g.last.x, g.rect.width, margin);
        const y = edgeDirection(g.last.y, g.rect.height, margin);
        if (!x && !y) return;
        if (g.drag === 'box') g.edgeAnchor ??= world(g.start, g.rect, g.view);
        g.edgePanning = true;
        const distance = Math.max(0, Math.min(32, now - previous)) / 1000 * speed * g.view.zoom;
        pan(x * distance, y * distance);
        previous = now;
        g.edgeFrame = requestAnimationFrame(tick);
      } catch (error) { abortFailedGesture(g, error); }
    }
    g.edgeFrame = requestAnimationFrame(tick);
  }
  function moveActive(g, event) {
    if (g.dragMode === 'paint') {
      for (const sample of event.getCoalescedEvents?.() ?? []) {
        if (active !== g) return;
        step(g, sample);
      }
    }
    if (active === g) step(g, event);
  }
  function observationSample(event) {
    const rect = canvas.getBoundingClientRect(), state = view();
    if (!state || !rect.width || !rect.height) return null;
    const p = screenAt(event, rect);
    const id = inside(p, rect) ? picker.point(world(p, rect, state), interaction.pickConnections, state,
      interaction.filterHitCandidate, 'tooltip') : null;
    return observed(event, p, rect, state, id);
  }
  function pointermove(event) {
    if (active) {
      if (event.pointerId !== active.pointerId || active.releaseWatch || active.releasing) return;
      const g = active;
      try {
        moveActive(g, event);
        if (active === g) updateEdgePan(g, event);
      } catch (error) { abortFailedGesture(g, error); }
      if (disposed || !g.policy.hoverDuringPress) return;
    }
    observePosition(event);
  }
  function observePosition(event) {
    if (disposed || event.isPrimary === false || !observation.hasSubscribers()) return;
    const sample = observationSample(event);
    if (sample) observation.move(sample);
  }
  function resolveClick(g, event) {
    if (g.clickGeneration !== clickGeneration) return;
    const state = view(), p = screenAt(event, g.rect);
    if (!inside(p, g.rect) || !sameView(g.view, state)) return;
    const at = world(p, g.rect, state);
    const {pickConnections, filterHitCandidate} = g.policy;
    const hit = picker.point(at, pickConnections, state, filterHitCandidate, 'selection');
    if (active !== g || hit !== g.pressed) return;
    const id = eligible(hit, g.policy);
    if (active !== g || id !== g.target || g.clickGeneration !== clickGeneration) return;
    const first = previousClick;
    const twice = !!first && first.id === id && first.pointerType === event.pointerType &&
      event.timeStamp - first.time <= 500 && withinSlop(first.p, p);
    let ids, operation = g.operation;
    let rememberClick = !twice;
    if (id === null) {
      if (!g.moveFromSelectionFrame &&
          (g.clearOnBlankClick === 'single' || (twice && g.clearOnBlankClick === 'double'))) {
        ids = [];
        operation = 'replace';
      }
    } else {
      const resolved = g.policy.resolvePointSelection?.({objectId: id, selected: selection.api.get(),
        operation, modifiers: g.modifiers});
      if (active !== g || g.clickGeneration !== clickGeneration) return;
      if (resolved !== undefined) {
        ids = resolved;
        operation = 'replace';
        rememberClick = false;
      } else {
        ids = [id];
        if (operation !== 'replace') rememberClick = false;
        else if (twice && first.selected && g.policy.deselectOnTargetDoubleClick) operation = 'remove';
      }
    }
    previousClick = rememberClick ? {id, p, time: event.timeStamp, pointerType: event.pointerType, selected: g.wasSelected} : null;
    const report = () => deliverNotifications(
      () => {
        if (!disposed && observation.hasSubscribers()) {
          const tooltip = filterHitCandidate
            ? picker.point(at, pickConnections, state, filterHitCandidate, 'tooltip') : hit;
          observation.point(observed(event, p, g.rect, state, tooltip));
        }
      },
      () => {
        if (!disposed && g.clickGeneration === clickGeneration) {
          onClick({objectId: hit, clickCount: countHit(hit, p, event, g.modifiers)});
        }
      });
    return {ids, operation, report};
  }
  function pointerup(event) {
    const g = active;
    if (!g || g.releasing || event.pointerId !== g.pointerId || event.button !== g.button) return;
    g.releasing = true;
    try {
      moveActive(g, event);
      if (active !== g) return;
      // Evaluate host filters and resolvers while this press can still be cancelled.
      let click, ids, boxSelection;
      if (!g.drag && g.button === 0 && !g.clickInvalidated) click = resolveClick(g, event);
      if (g.drag === 'box') {
        ids = boxIds(g);
        if (active === g) boxSelection = selection.project(ids, g.operation, g.boxStart);
      }
      if (g.drag === 'paint') ids = [...(g.paintedIds ?? g.visited)];
      if (active !== g) return;
      detach(g);
      if (!g.drag) {
        if (!click) previousClick = previousHit = null;
        else if (click.ids === undefined) click.report();
        else selection.commit(click.ids, click.operation, 'point', click.report);
      } else {
        const refreshHover = () => { if (!active && g.pointerType !== 'touch') observePosition(event); };
        if (g.drag === 'move') {
          g.move.commit();
          refreshHover();
        } else if (g.drag === 'pan') refreshHover();
        else selection.commit(boxSelection ?? ids, boxSelection ? 'replace' : g.operation, g.drag, () => deliverNotifications(
          () => { if (!disposed) notify(g, 'end', ids); }, refreshHover));
      }
    } catch (error) { abortFailedGesture(g, error); }
  }
  function pointercancel(event) {
    if (event.pointerId !== active?.pointerId) return;
    try { cancel(); } finally { if (!disposed) observation.leave(event.pointerId); }
  }
  function lostpointercapture(event) {
    const g = active;
    if (!g || g.pointerId !== event.pointerId) return;
    if (g.button !== 0 || g.drag === 'pan' || g.pointerType !== 'mouse' || event.buttons !== 0) {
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
    pointerleave: event => observation.leave(event.pointerId), contextmenu};

  return {
    api: observation.api,
    get pressed() { return active?.button === 0; },
    wheelEnabled() { return interaction.wheelZoom; },
    getTargetAt(position) {
      alive();
      const state = view();
      if (!state || !canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const point = screenAt(position, rect);
      if (!inside(point, rect)) return null;
      const at = world(point, rect, state);
      const frame = interaction.moveObjects ? selectionFrameTarget?.(at, selection.api.get()) : null;
      return frame?.id ?? eligible(picker.point(at, interaction.pickConnections, state,
        interaction.filterHitCandidate, 'selection'), interaction);
    },
    setInteraction(patch) {
      alive();
      const next = selectionInteraction(patch, interaction);
      if (next.clickContext !== interaction.clickContext) {
        clickGeneration++;
        previousHit = null;
      }
      interaction = next;
    },
    cancel() { alive(); return cancel(); },
    cancelMoveIf(matches) {
      return !!active?.move?.targets?.some(matches) && cancel();
    },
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
      canvas = null; previousClick = previousHit = null; interaction = null;
    },
  };
}
