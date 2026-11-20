const fields = ['x', 'y', 'zoom', 'width', 'height', 'angle', 'cos', 'sin'];

function finite(value, name) {
  if (!Number.isFinite(value)) throw new RangeError(`INVALID_${name}`);
  return value;
}

function positive(value, name) {
  if (finite(value, name) <= 0) throw new RangeError(`INVALID_${name}`);
  return value;
}

function pair(value, name) {
  if (!Array.isArray(value) || value.length !== 2) throw new TypeError(`INVALID_${name}`);
  for (const component of value) finite(component, name);
  return value;
}

function bearing(angle) {
  const result = ((angle % 360) + 360) % 360;
  return result === 0 ? 0 : result;
}

function center(view) {
  const x = (view.width / 2 - view.x) / view.zoom;
  const y = (view.height / 2 - view.y) / view.zoom;
  return [finite(view.cos * x + view.sin * y, 'VIEWPORT'), finite(-view.sin * x + view.cos * y, 'VIEWPORT')];
}

function centered(view, point, zoom = view.zoom, angle = view.angle) {
  const radians = (angle % 360) * Math.PI / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  const x = view.width / 2 - zoom * (cos * point[0] - sin * point[1]);
  const y = view.height / 2 - zoom * (sin * point[0] + cos * point[1]);
  finite(x, 'VIEWPORT'); finite(y, 'VIEWPORT');
  return {x, y, zoom, angle, cos, sin};
}

// Validate the renderer's actual division/subtraction order as well as the
// inverse used by snapshots and picking. Finite inputs alone are insufficient:
// tiny scales overflow on division, and huge translations collapse the frustum.
function validateTransform(view, next = view) {
  const x = next.x ?? view.x, y = next.y ?? view.y;
  const zoom = next.zoom ?? view.zoom;
  const width = next.width ?? view.width, height = next.height ?? view.height;
  const cos = next.cos ?? view.cos, sin = next.sin ?? view.sin;
  // Realistic pixel pans, host sizes and scales are safely representable. Only
  // extreme inputs need the expanded arithmetic checks below.
  if (Math.abs(x) <= 1e9 && Math.abs(y) <= 1e9 && zoom >= 1e-6 && zoom <= 1e6 &&
      width >= 1 && width <= 1e7 && height >= 1 && height <= 1e7) return;
  const left = finite(-x / zoom, 'VIEWPORT_TRANSFORM');
  const right = finite((width - x) / zoom, 'VIEWPORT_TRANSFORM');
  const top = finite(-y / zoom, 'VIEWPORT_TRANSFORM');
  const bottom = finite((height - y) / zoom, 'VIEWPORT_TRANSFORM');
  const dx = positive(right - left, 'VIEWPORT_TRANSFORM');
  const dy = positive(bottom - top, 'VIEWPORT_TRANSFORM');
  positive(2 / dx, 'VIEWPORT_TRANSFORM');
  positive(2 / dy, 'VIEWPORT_TRANSFORM');
  finite((right + left) / dx, 'VIEWPORT_TRANSFORM');
  finite((bottom + top) / dy, 'VIEWPORT_TRANSFORM');
  const centerX = (width / 2 - x) / zoom, centerY = (height / 2 - y) / zoom;
  const worldX = finite(cos * centerX + sin * centerY, 'VIEWPORT_TRANSFORM');
  const worldY = finite(-sin * centerX + cos * centerY, 'VIEWPORT_TRANSFORM');
  const halfWidth = (Math.abs(cos) * (width / zoom) + Math.abs(sin) * (height / zoom)) / 2;
  const halfHeight = (Math.abs(sin) * (width / zoom) + Math.abs(cos) * (height / zoom)) / 2;
  const worldLeft = finite(worldX - halfWidth, 'VIEWPORT_TRANSFORM');
  const worldRight = finite(worldX + halfWidth, 'VIEWPORT_TRANSFORM');
  const worldTop = finite(worldY - halfHeight, 'VIEWPORT_TRANSFORM');
  const worldBottom = finite(worldY + halfHeight, 'VIEWPORT_TRANSFORM');
  positive(worldRight - worldLeft, 'VIEWPORT_TRANSFORM');
  positive(worldBottom - worldTop, 'VIEWPORT_TRANSFORM');
}

function snapshot(view) {
  return {centerWorld: center(view), scale: view.zoom};
}

function state(view) {
  const result = snapshot(view);
  const halfWidth = (Math.abs(view.cos) * (view.width / view.zoom) + Math.abs(view.sin) * (view.height / view.zoom)) / 2;
  const halfHeight = (Math.abs(view.sin) * (view.width / view.zoom) + Math.abs(view.cos) * (view.height / view.zoom)) / 2;
  const [x, y] = result.centerWorld;
  result.screenBounds = [x - halfWidth, y - halfHeight, x + halfWidth, y + halfHeight];
  return result;
}

/** Camera commands share the viewer's pending state and frame submission loop. */
export function createViewport(options = {}, {bounds, request, alive}) {
  const configuredLimits = options.zoomLimits !== undefined;
  const limits = options.zoomLimits ?? [.1, 8];
  pair(limits, 'ZOOM_LIMITS');
  let minZoom = positive(limits[0], 'ZOOM_LIMITS');
  let maxZoom = positive(limits[1], 'ZOOM_LIMITS');
  if (minZoom > maxZoom) throw new RangeError('INVALID_ZOOM_LIMITS');
  if (options.viewport !== undefined && (!options.viewport || typeof options.viewport !== 'object')) {
    throw new TypeError('INVALID_VIEWPORT_OPTIONS');
  }
  const wheel = options.viewport?.wheel;
  if (wheel !== undefined && (!wheel || typeof wheel !== 'object' ||
      (wheel.activationModifier !== undefined && !['none', 'control'].includes(wheel.activationModifier)))) {
    throw new TypeError('INVALID_WHEEL_OPTIONS');
  }
  const initialCamera = options.initialCamera;
  if (initialCamera !== undefined && (!Number.isFinite(initialCamera?.pan?.x) ||
      !Number.isFinite(initialCamera?.pan?.y) || !Number.isFinite(initialCamera?.zoom) || initialCamera.zoom <= 0)) {
    throw new Error('INVALID_INITIAL_CAMERA');
  }
  const initial = options.viewport?.initial;
  if (initial !== undefined) validateSnapshot(initial);
  const pending = {x: initialCamera?.pan.x ?? 20, y: initialCamera?.pan.y ?? 20,
    zoom: initialCamera?.zoom ?? 1, width: 1, height: 1, angle: 0, cos: 1, sin: 0};
  if (configuredLimits) pending.zoom = clamp(pending.zoom);
  else includeZoom(pending.zoom);
  if (initial !== undefined) {
    pending.zoom = configuredLimits ? clamp(initial.scale) : initial.scale;
    includeZoom(pending.zoom);
    Object.assign(pending, centered(pending, initial.centerWorld));
  }
  validateTransform(pending);
  let disposed = false;
  let submitted;
  let sized = false;
  // An absolute center can be established even before the first measured size.
  let preserveFirstCenter = initial !== undefined;
  let firstRawBasis = null;
  let deferredFit = options.versioned && initial === undefined && initialCamera === undefined ? {padding: 24} : null;
  let animation = null;
  let settleTimer = null;
  const listeners = new Set();
  const motion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const page = globalThis.document;
  let hiddenAt = page?.hidden ? globalThis.performance.now() : null;

  function check() {
    alive();
    if (disposed) throw new Error('DISPOSED');
  }

  function clamp(zoom) { return Math.max(minZoom, Math.min(maxZoom, zoom)); }
  function includeZoom(zoom) {
    if (configuredLimits) return;
    minZoom = Math.min(minZoom, zoom); maxZoom = Math.max(maxZoom, zoom);
  }
  function clearSettle() {
    if (settleTimer !== null) clearTimeout(settleTimer);
    settleTimer = null;
  }
  function scheduleSettle() {
    clearSettle();
    if (!listeners.size || !submitted || animation || disposed || fields.some(key => pending[key] !== submitted[key])) return;
    settleTimer = setTimeout(() => {
      settleTimer = null;
      if (disposed || animation) return;
      for (const listener of [...listeners]) {
        if (disposed || !listeners.has(listener)) continue;
        try { listener(state(submitted)); }
        catch (error) { console.error('HOST_CALLBACK_FAILURE', error); }
      }
    }, 100);
  }
  function stopAnimation(status = 'cancelled') {
    if (!animation) return false;
    const previous = animation;
    animation = null;
    previous.resolve({status, angle: pending.angle});
    scheduleSettle();
    return true;
  }
  function apply(next, manual = true, notify = true) {
    let changed = false;
    for (const key in next) {
      finite(next[key], 'VIEWPORT');
      if (pending[key] !== next[key]) changed = true;
    }
    if (!changed) return false;
    validateTransform(pending, next);
    if (manual) {
      stopAnimation();
      deferredFit = null;
      preserveFirstCenter = true;
    }
    clearSettle();
    Object.assign(pending, next);
    if (notify) request();
    return true;
  }
  function validateSnapshot(value) {
    if (!value || typeof value !== 'object') throw new TypeError('INVALID_VIEWPORT_SNAPSHOT');
    pair(value.centerWorld, 'VIEWPORT_SNAPSHOT'); positive(value.scale, 'VIEWPORT_SNAPSHOT');
  }
  function padding(value = 16) {
    const result = typeof value === 'number' ? [value, value] : pair(value, 'PADDING');
    for (const component of result) if (finite(component, 'PADDING') < 0) throw new RangeError('INVALID_PADDING');
    return result;
  }
  function planFocus(input = {}, fit = false, view = pending) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('INVALID_VIEWPORT_TARGETS');
    if (input.filter !== undefined && typeof input.filter !== 'function') throw new TypeError('INVALID_VIEWPORT_FILTER');
    const [padX, padY] = padding(input.padding);
    const box = bounds(input, view.angle);
    if (!box) return null;
    for (const key of ['left', 'top', 'right', 'bottom']) finite(box[key], 'VIEWPORT_BOUNDS');
    const width = finite(box.right - box.left, 'VIEWPORT_BOUNDS');
    const height = finite(box.bottom - box.top, 'VIEWPORT_BOUNDS');
    if (width < 0 || height < 0) throw new RangeError('INVALID_VIEWPORT_BOUNDS');
    let zoom = view.zoom;
    if (fit) {
      zoom = Math.min(Math.max(1, view.width - 2 * padX) / Math.max(1, width),
        Math.max(1, view.height - 2 * padY) / Math.max(1, height));
      zoom = configuredLimits || !options.versioned ? clamp(zoom) : positive(zoom, 'ZOOM');
    }
    const x = view.width / 2 - (box.left / 2 + box.right / 2) * zoom;
    const y = view.height / 2 - (box.top / 2 + box.bottom / 2) * zoom;
    finite(x, 'VIEWPORT'); finite(y, 'VIEWPORT');
    return {x, y, zoom};
  }
  function focus(input, fit) {
    check();
    const next = planFocus(input, fit);
    if (!next) return {status: 'empty', changed: false};
    const changed = apply(next);
    // Explicit navigation establishes an absolute center even if its current
    // 1×1 placeholder projection happens to be identical to the default view.
    deferredFit = null;
    preserveFirstCenter = true;
    firstRawBasis = null;
    if (fit && options.versioned) includeZoom(next.zoom);
    if (fit && !sized) deferredFit = {...input};
    return {status: 'applied', changed};
  }
  function setRotation(angle, manual = true, notify = true) {
    finite(angle, 'ROTATION');
    if (angle === pending.angle) {
      if (manual) stopAnimation();
      return false;
    }
    const next = centered(pending, center(pending), pending.zoom, angle);
    validateTransform(pending, next);
    const rawBasis = !sized && !preserveFirstCenter && !deferredFit && !firstRawBasis ? {...pending} : null;
    if (manual) stopAnimation();
    // Rotation is persisted separately and can be restored before initial fit.
    const changed = apply(next, false, notify);
    if (rawBasis) firstRawBasis = rawBasis;
    return changed;
  }
  function visibilityChanged() {
    const now = globalThis.performance.now();
    if (page.hidden) hiddenAt = now;
    else {
      if (animation && animation.start !== null && hiddenAt !== null) animation.start += now - hiddenAt;
      hiddenAt = null;
      if (animation) request();
    }
  }
  page?.addEventListener?.('visibilitychange', visibilityChanged);

  const api = Object.freeze({
    focus: input => focus(input, false),
    fit: input => focus(input, true),
    reset: input => focus(input, true),
    panBy(delta) {
      check(); pair(delta, 'PAN');
      const keepCenter = preserveFirstCenter;
      let rawChange;
      if (firstRawBasis) {
        // The gesture is screen-relative in the new bearing. Carry its delta
        // back into the original bearing used to establish the first center.
        const cos = pending.cos * firstRawBasis.cos + pending.sin * firstRawBasis.sin;
        const sin = pending.sin * firstRawBasis.cos - pending.cos * firstRawBasis.sin;
        rawChange = {x: firstRawBasis.x + cos * delta[0] + sin * delta[1],
          y: firstRawBasis.y - sin * delta[0] + cos * delta[1]};
        validateTransform(firstRawBasis, rawChange);
      }
      const changed = apply({x: pending.x + delta[0], y: pending.y + delta[1]});
      if (!sized) preserveFirstCenter = keepCenter;
      if (changed && rawChange) Object.assign(firstRawBasis, rawChange);
      return changed;
    },
    zoomBy(factor, anchor) {
      check(); positive(factor, 'ZOOM_FACTOR');
      const point = anchor === undefined ? [pending.width / 2, pending.height / 2] : pair(anchor, 'ZOOM_ANCHOR');
      const zoom = clamp(pending.zoom * factor);
      if (zoom === pending.zoom) return false;
      const ratio = zoom / pending.zoom;
      return apply({x: point[0] - (point[0] - pending.x) * ratio,
        y: point[1] - (point[1] - pending.y) * ratio, zoom});
    },
    snapshot() { check(); return snapshot(submitted ?? pending); },
    restore(value) {
      check(); validateSnapshot(value);
      const zoom = configuredLimits || !options.versioned ? clamp(value.scale) : value.scale;
      const changed = apply(centered(pending, value.centerWorld, zoom));
      deferredFit = null;
      preserveFirstCenter = true;
      firstRawBasis = null;
      if (options.versioned) includeZoom(zoom);
      return changed;
    },
    onSettled(listener) {
      check();
      if (typeof listener !== 'function') throw new TypeError('INVALID_SETTLED_LISTENER');
      listeners.add(listener);
      return () => { listeners.delete(listener); if (!listeners.size) clearSettle(); };
    },
  });
  const rotation = {
    get value() { check(); return pending.angle; },
    set value(angle) { check(); setRotation(angle); },
    set(angle) { check(); setRotation(angle); return pending.angle; },
    rotateBy(delta) { check(); finite(delta, 'ROTATION'); setRotation(finite(pending.angle + delta, 'ROTATION')); return pending.angle; },
    reset() { check(); setRotation(0); return pending.angle; },
    animateTo(angle, input = {}) {
      check(); finite(angle, 'ROTATION');
      if (!input || typeof input !== 'object') throw new TypeError('INVALID_ROTATION_ANIMATION');
      const {durationMs = 250, path = 'raw', normalizeOnComplete = false} = input;
      if (finite(durationMs, 'ROTATION_DURATION') < 0) throw new RangeError('INVALID_ROTATION_DURATION');
      if (!['raw', 'clockwise', 'counterclockwise', 'shortest'].includes(path)) throw new TypeError('INVALID_ROTATION_PATH');
      if (typeof normalizeOnComplete !== 'boolean') throw new TypeError('INVALID_ROTATION_NORMALIZE');
      let target = angle;
      if (path !== 'raw') {
        const clockwise = bearing(bearing(angle) - bearing(pending.angle));
        const delta = path === 'clockwise' ? clockwise : path === 'counterclockwise'
          ? (clockwise === 0 ? 0 : clockwise - 360) : (clockwise > 180 ? clockwise - 360 : clockwise);
        target = pending.angle + delta;
        const error = Math.abs(bearing(target) - bearing(angle));
        if (Math.abs(pending.angle) > Number.MAX_SAFE_INTEGER || Math.abs(target) > Number.MAX_SAFE_INTEGER ||
            Math.min(error, 360 - error) > 1e-7) throw new RangeError('INVALID_ROTATION_PATH_RANGE');
      }
      // Validate the final transform before interrupting a running request.
      validateTransform(pending, centered(pending, center(pending), pending.zoom, target));
      finite(target - pending.angle, 'ROTATION_PATH_RANGE');
      stopAnimation(); clearSettle();
      let resolve;
      const finished = new Promise(complete => { resolve = complete; });
      const current = {from: pending.angle, target, durationMs, normalizeOnComplete, start: null, resolve, final: false};
      animation = current;
      if (durationMs === 0 || target === pending.angle || motion?.matches) {
        setRotation(target, false);
        current.final = true;
      }
      request();
      return Object.freeze({finished, cancel() { return animation === current && stopAnimation(); }});
    },
  };
  Object.freeze(rotation);

  return {
    pending, api, rotation,
    resize(width, height) {
      check(); finite(width, 'VIEWPORT_SIZE'); finite(height, 'VIEWPORT_SIZE');
      if (width < 0 || height < 0) throw new RangeError('INVALID_VIEWPORT_SIZE');
      // A transient zero host keeps the previous logical viewport and absolute center.
      if (width === 0 || height === 0) return false;
      if (sized && width === pending.width && height === pending.height) return false;
      const view = {...pending, width, height};
      let next;
      if (deferredFit) {
        next = planFocus(deferredFit, true, view);
      } else if (!sized && !preserveFirstCenter && firstRawBasis) {
        next = centered(view, center({...firstRawBasis, width, height}));
      } else if (sized || preserveFirstCenter) next = centered(view, center(pending));
      const changed = apply({width, height, ...next}, false);
      if (next && options.versioned) includeZoom(next.zoom);
      deferredFit = null; firstRawBasis = null; sized = true;
      return changed;
    },
    setCamera(value) {
      check();
      if (!Number.isFinite(value?.pan?.x) || !Number.isFinite(value?.pan?.y) ||
          !Number.isFinite(value?.zoom) || value.zoom <= 0) throw new Error('INVALID_CAMERA');
      const zoom = configuredLimits ? clamp(value.zoom) : value.zoom;
      const changed = apply({x: value.pan.x, y: value.pan.y, zoom});
      // Legacy setCamera supplies an absolute screen translation, including
      // before measuring the host. Even an identical call overrides auto fit.
      deferredFit = null;
      if (!sized) preserveFirstCenter = false;
      firstRawBasis = null;
      if (options.versioned) includeZoom(zoom);
      return changed;
    },
    advance(now) {
      if (disposed || !animation || animation.final || page?.hidden) return false;
      finite(now, 'FRAME_TIME');
      if (animation.start === null) animation.start = now;
      const fraction = motion?.matches ? 1 : Math.max(0, Math.min(1, (now - animation.start) / animation.durationMs));
      const eased = 1 - (1 - fraction) ** 3;
      const angle = fraction === 1 ? animation.target : animation.from + (animation.target - animation.from) * eased;
      const changed = setRotation(angle, false, false);
      animation.final = fraction === 1;
      return changed;
    },
    published(view) {
      if (disposed) return;
      let changed = !submitted;
      if (submitted) for (const key of fields) {
        if (view[key] !== submitted[key]) { changed = true; break; }
      }
      if (changed) {
        submitted ??= {};
        for (const key of fields) submitted[key] = view[key];
      }
      if (animation?.final && view.angle === animation.target) {
        const complete = animation;
        animation = null;
        if (complete.normalizeOnComplete) {
          pending.angle = bearing(pending.angle);
          submitted.angle = bearing(submitted.angle);
        }
        complete.resolve({status: 'completed', angle: pending.angle});
        scheduleSettle();
      } else if (changed) scheduleSettle();
    },
    dispose(status = 'cancelled') {
      if (disposed) return;
      disposed = true;
      clearSettle(); listeners.clear(); stopAnimation(status);
      page?.removeEventListener?.('visibilitychange', visibilityChanged);
    },
    get animating() { return animation !== null; },
  };
}
