import {screenToWorld} from './camera-geometry.mjs';

const fields = ['x', 'y', 'zoom', 'width', 'height', 'angle', 'cos', 'sin'];
const defaultWheelSettings = Object.freeze({activationModifier: 'none', sensitivity: .001, lineHeight: 1});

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
  const point = screenToWorld(view, view.width / 2, view.height / 2);
  return [finite(point.x, 'VIEWPORT'), finite(point.y, 'VIEWPORT')];
}

function centered(view, point, zoom = view.zoom, angle = view.angle) {
  const radians = (angle % 360) * Math.PI / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  const x = view.width / 2 - zoom * (cos * point[0] - sin * point[1]);
  const y = view.height / 2 - zoom * (sin * point[0] + cos * point[1]);
  finite(x, 'VIEWPORT'); finite(y, 'VIEWPORT');
  return {x, y, zoom, angle, cos, sin};
}

function worldAt(view, point) {
  const world = screenToWorld(view, point[0], point[1]);
  return [finite(world.x, 'VIEWPORT'), finite(world.y, 'VIEWPORT')];
}

function anchored(view, world, screen, zoom, angle) {
  const next = centered(view, world, zoom, angle);
  next.x += screen[0] - view.width / 2;
  next.y += screen[1] - view.height / 2;
  return next;
}

function fitDurationMs(fromZoom, toZoom) {
  const ratio = Math.max(fromZoom, toZoom) / Math.min(fromZoom, toZoom);
  const extraDoublings = Math.max(0, Math.log2(ratio) - 1);
  return Math.min(400, 320 + 20 * extraDoublings);
}

function fitPath(from, to, fromCenter, toCenter) {
  // Track the center of the more detailed view. It starts in the overview on
  // zoom-in, and returns to its place in the overview on zoom-out.
  const zoomingIn = to.zoom > from.zoom;
  const subject = zoomingIn ? toCenter : fromCenter;
  const overview = zoomingIn ? from : to;
  const overviewCenter = zoomingIn ? fromCenter : toCenter;
  const dx = (subject[0] - overviewCenter[0]) * overview.zoom;
  const dy = (subject[1] - overviewCenter[1]) * overview.zoom;
  const logStart = Math.log(from.zoom);
  return {subject, zoomingIn, logStart, logSpan: Math.log(to.zoom) - logStart,
    offsetX: finite(overview.cos * dx - overview.sin * dy, 'VIEWPORT'),
    offsetY: finite(overview.sin * dx + overview.cos * dy, 'VIEWPORT')};
}

function sampleTransition(view, animation, eased) {
  const angle = animation.fromAngle + (animation.to.angle - animation.fromAngle) * eased;
  const path = animation.fitPath;
  if (path) {
    const zoom = Math.exp(path.logStart + path.logSpan * eased);
    const sample = centered(view, path.subject, zoom, angle);
    const offsetFraction = path.zoomingIn ? 1 - eased : eased;
    sample.x += path.offsetX * offsetFraction;
    sample.y += path.offsetY * offsetFraction;
    return sample;
  }
  const zoom = animation.fromZoom + (animation.to.zoom - animation.fromZoom) * eased;
  const point = [animation.fromPoint[0] + (animation.toPoint[0] - animation.fromPoint[0]) * eased,
    animation.fromPoint[1] + (animation.toPoint[1] - animation.fromPoint[1]) * eased];
  return animation.anchor ? anchored(view, point, animation.anchor, zoom, angle) : centered(view, point, zoom, angle);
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
  return {center: center(view), zoom: view.zoom, rotation: view.angle};
}

function state(view) {
  const result = snapshot(view);
  const halfWidth = (Math.abs(view.cos) * (view.width / view.zoom) + Math.abs(view.sin) * (view.height / view.zoom)) / 2;
  const halfHeight = (Math.abs(view.sin) * (view.width / view.zoom) + Math.abs(view.cos) * (view.height / view.zoom)) / 2;
  const [x, y] = result.center;
  return {camera: result, worldBounds: [x - halfWidth, y - halfHeight, x + halfWidth, y + halfHeight]};
}

/** Camera commands share the viewer's pending state and frame submission loop. */
export function createViewport(options = {}, {bounds, request, alive, geometryPending = false}) {
  const config = options.camera ?? {};
  if (options.camera !== undefined && (!options.camera || typeof options.camera !== 'object' || Array.isArray(options.camera))) {
    throw new TypeError('INVALID_CAMERA_OPTIONS');
  }
  let configuredLimits = config.zoomLimits !== undefined;
  const limits = config.zoomLimits ?? [.1, 8];
  pair(limits, 'ZOOM_LIMITS');
  let minZoom = positive(limits[0], 'ZOOM_LIMITS');
  let maxZoom = positive(limits[1], 'ZOOM_LIMITS');
  if (minZoom > maxZoom) throw new RangeError('INVALID_ZOOM_LIMITS');
  let animationEnabled = config.animate === undefined ? true : config.animate;
  if (typeof animationEnabled !== 'boolean') throw new TypeError('INVALID_CAMERA_ANIMATION');
  function readWheelSettings(wheel, previous = defaultWheelSettings) {
    if (wheel === undefined) return previous;
    if (!wheel || typeof wheel !== 'object' || Array.isArray(wheel)) throw new TypeError('INVALID_WHEEL_OPTIONS');
    const {
      activationModifier = previous.activationModifier,
      sensitivity = previous.sensitivity,
      lineHeight = previous.lineHeight,
    } = wheel;
    if (!['none', 'control'].includes(activationModifier) ||
        !Number.isFinite(sensitivity) || sensitivity <= 0 ||
        !Number.isFinite(lineHeight) || lineHeight <= 0) {
      throw new TypeError('INVALID_WHEEL_OPTIONS');
    }
    return Object.freeze({activationModifier, sensitivity, lineHeight});
  }
  let wheelSettings = readWheelSettings(config.wheel);
  const initialCamera = options.initialCamera;
  if (initialCamera !== undefined && (!Number.isFinite(initialCamera?.pan?.x) ||
      !Number.isFinite(initialCamera?.pan?.y) || !Number.isFinite(initialCamera?.zoom) || initialCamera.zoom <= 0)) {
    throw new Error('INVALID_INITIAL_CAMERA');
  }
  const initial = config.initial;
  if (initial !== undefined) validatePose(initial);
  const pending = {x: initialCamera?.pan.x ?? 20, y: initialCamera?.pan.y ?? 20,
    zoom: initialCamera?.zoom ?? 1, width: 1, height: 1, angle: 0, cos: 1, sin: 0};
  if (configuredLimits) pending.zoom = clamp(pending.zoom);
  else includeZoom(pending.zoom);
  if (initial !== undefined) {
    pending.zoom = configuredLimits ? clamp(initial.zoom) : initial.zoom;
    includeZoom(pending.zoom);
    Object.assign(pending, centered(pending, initial.center, pending.zoom, initial.rotation));
  }
  validateTransform(pending);
  let disposed = false;
  let submitted;
  let sized = false;
  // An absolute center can be established even before the first measured size.
  let preserveFirstCenter = initial !== undefined;
  let firstRawBasis = null;
  let deferredFit = initial === undefined && initialCamera === undefined ? {padding: 24} : null;
  let startupNavigation = null;
  let animation = null;
  let frameTime = null;
  let settleTimer = null;
  const listeners = new Set();
  const motion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const page = globalThis.document;
  let hiddenAt = page?.hidden ? globalThis.performance.now() : null;

  function check() {
    alive();
    if (disposed) throw new Error('DISPOSED');
  }

  function clamp(zoom, minimum = minZoom, maximum = maxZoom) {
    return Math.max(minimum, Math.min(maximum, zoom));
  }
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
      // One delivery describes one settled submission, even when a callback
      // synchronously changes the camera and publishes another frame. Each
      // recipient still gets its own detached payload.
      const settled = {...submitted};
      for (const listener of [...listeners]) {
        if (disposed || !listeners.has(listener)) continue;
        try { listener(state(settled)); }
        catch (error) { console.error('HOST_CALLBACK_FAILURE', error); }
      }
    }, 100);
  }
  function stopAnimation(status = 'cancelled') {
    if (!animation) return false;
    const previous = animation;
    animation = null;
    previous.resolve?.({status, angle: pending.angle});
    scheduleSettle();
    return true;
  }
  function apply(next, notify = true) {
    let changed = false;
    for (const key in next) {
      finite(next[key], 'VIEWPORT');
      if (pending[key] !== next[key]) changed = true;
    }
    if (!changed) return false;
    validateTransform(pending, next);
    clearSettle();
    Object.assign(pending, next);
    if (notify) request();
    return true;
  }
  function destination() { return animation?.to ?? pending; }
  function animationChoice(input) {
    if (input === undefined) return animationEnabled;
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('INVALID_CAMERA_ANIMATION');
    if (input.animate !== undefined && typeof input.animate !== 'boolean') throw new TypeError('INVALID_CAMERA_ANIMATION');
    return input.animate ?? animationEnabled;
  }
  function launch(next, enabled, {durationMs = 250, normalizeRotation = false, resolve, anchor, fit = false} = {}) {
    const to = {...destination(), ...next};
    for (const key of fields) finite(to[key], 'VIEWPORT');
    validateTransform(pending, to);
    const changed = fields.some(key => to[key] !== destination()[key]);
    if (!changed && !resolve) {
      if (!enabled && animation) { stopAnimation(); apply(to); }
      return {changed: false, current: animation};
    }
    const immediate = !enabled || !submitted || !sized || motion?.matches || durationMs === 0 ||
      fields.every(key => to[key] === pending[key]);
    let fromPoint, toPoint, path;
    if (!immediate) {
      fromPoint = anchor ? worldAt(pending, anchor) : center(pending);
      toPoint = anchor ? worldAt(to, anchor) : center(to);
      finite(to.angle - pending.angle, 'ROTATION_PATH_RANGE');
      finite(toPoint[0] - fromPoint[0], 'VIEWPORT');
      finite(toPoint[1] - fromPoint[1], 'VIEWPORT');
      if (fit && pending.zoom !== to.zoom) path = fitPath(pending, to, fromPoint, toPoint);
    }
    const retargeting = animation && !animation.final && animation.start !== null;
    const interrupted = stopAnimation();
    clearSettle();
    if (immediate && !resolve) {
      const applied = apply(to);
      if (interrupted && !applied) scheduleSettle();
      return {changed, current: null};
    }
    const current = {to, fromPoint, toPoint, fit, fitPath: path, fromZoom: pending.zoom, fromAngle: pending.angle,
      start: retargeting ? frameTime : null, durationMs: fit ? fitDurationMs(pending.zoom, to.zoom) : durationMs,
      normalizeRotation, resolve, anchor: anchor && [...anchor], final: immediate};
    animation = current;
    if (immediate) apply(to, false);
    request();
    return {changed, current};
  }
  function validatePose(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('INVALID_CAMERA_STATE');
    pair(value.center, 'CAMERA_STATE'); positive(value.zoom, 'CAMERA_STATE'); finite(value.rotation, 'CAMERA_STATE');
  }
  function padding(value = 16) {
    const result = typeof value === 'number' ? [value, value] : pair(value, 'PADDING');
    for (const component of result) if (finite(component, 'PADDING') < 0) throw new RangeError('INVALID_PADDING');
    return result;
  }
  function planFocus(input = {}, fit = false, view = destination(), zoomLimits) {
    // The filter is host code and can issue another camera command. This
    // navigation keeps one complete camera basis through measurement and apply.
    view = {...view};
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('INVALID_VIEWPORT_TARGETS');
    if (input.filter !== undefined && typeof input.filter !== 'function') throw new TypeError('INVALID_VIEWPORT_FILTER');
    const [padX, padY] = padding(input.padding);
    const box = bounds(input, view.angle);
    check();
    if (!box) return null;
    for (const key of ['left', 'top', 'right', 'bottom']) finite(box[key], 'VIEWPORT_BOUNDS');
    const width = finite(box.right - box.left, 'VIEWPORT_BOUNDS');
    const height = finite(box.bottom - box.top, 'VIEWPORT_BOUNDS');
    if (width < 0 || height < 0) throw new RangeError('INVALID_VIEWPORT_BOUNDS');
    let zoom = view.zoom;
    if (fit) {
      zoom = Math.min(Math.max(1, view.width - 2 * padX) / Math.max(1, width),
        Math.max(1, view.height - 2 * padY) / Math.max(1, height));
    }
    if (zoomLimits) zoom = clamp(zoom, ...zoomLimits);
    else if (zoomLimits === undefined && configuredLimits) zoom = clamp(zoom);
    else positive(zoom, 'ZOOM');
    const x = view.width / 2 - (box.left / 2 + box.right / 2) * zoom;
    const y = view.height / 2 - (box.top / 2 + box.bottom / 2) * zoom;
    finite(x, 'VIEWPORT'); finite(y, 'VIEWPORT');
    return {...view, x, y, zoom};
  }
  function focus(input, fit) {
    check();
    const enabled = animationChoice(input);
    let measuredInput = input;
    if (geometryPending && input.filter) {
      const decisions = new Map();
      measuredInput = {...input, filter(candidate) {
        if (!decisions.has(candidate.id)) decisions.set(candidate.id, input.filter(candidate));
        return decisions.get(candidate.id);
      }};
    }
    if (Array.isArray(measuredInput.targets)) measuredInput = {...measuredInput, targets: [...measuredInput.targets]};
    const basis = {...destination()};
    const next = planFocus(measuredInput, fit, basis);
    if (!next) return {status: 'empty', changed: false};
    const zoomLimits = geometryPending && configuredLimits ? [minZoom, maxZoom] : null;
    const {changed} = launch(next, enabled, {fit});
    // Explicit navigation establishes an absolute center even if its current
    // 1×1 placeholder projection happens to be identical to the default view.
    deferredFit = null;
    preserveFirstCenter = true;
    firstRawBasis = null;
    if (fit) includeZoom(next.zoom);
    if (fit && !sized) deferredFit = measuredInput;
    if (geometryPending) startupNavigation = {input: measuredInput, fit, basis, pose: next, zoomLimits};
    return {status: 'applied', changed};
  }
  function setRotation(angle, input) {
    finite(angle, 'ROTATION');
    const enabled = animationChoice(input);
    const view = destination();
    if (angle === view.angle) {
      if (!enabled && animation) { stopAnimation(); apply(view); }
      return false;
    }
    const next = centered(view, center(view), view.zoom, angle);
    const rawBasis = !sized && !preserveFirstCenter && !deferredFit && !firstRawBasis ? {...pending} : null;
    const {changed} = launch(next, enabled);
    if (rawBasis) firstRawBasis = rawBasis;
    return changed;
  }
  function panBy(delta, input, drag = false) {
    check(); pair(delta, 'PAN');
    const enabled = drag ? false : animationChoice(input);
    if (delta[0] === 0 && delta[1] === 0) return false;
    const view = drag ? pending : destination();
    let rawChange;
    if (firstRawBasis) {
      const cos = view.cos * firstRawBasis.cos + view.sin * firstRawBasis.sin;
      const sin = view.sin * firstRawBasis.cos - view.cos * firstRawBasis.sin;
      rawChange = {x: firstRawBasis.x + cos * delta[0] + sin * delta[1],
        y: firstRawBasis.y - sin * delta[0] + cos * delta[1]};
      validateTransform(firstRawBasis, rawChange);
    }
    const {changed} = launch({...view, x: view.x + delta[0], y: view.y + delta[1]}, enabled);
    if (changed) {
      deferredFit = null;
      if (rawChange) Object.assign(firstRawBasis, rawChange);
    }
    return changed;
  }
  function zoomBy(factor, anchor, input, wheel = false) {
    check(); positive(factor, 'ZOOM_FACTOR');
    if (anchor !== undefined && !Array.isArray(anchor)) {
      if (input !== undefined) throw new TypeError('INVALID_ZOOM_ANCHOR');
      input = anchor; anchor = undefined;
    }
    const enabled = wheel ? false : animationChoice(input);
    const point = anchor === undefined ? [pending.width / 2, pending.height / 2] : pair(anchor, 'ZOOM_ANCHOR');
    const view = wheel ? pending : destination();
    const zoom = clamp(view.zoom * factor);
    if (zoom === view.zoom) return false;
    const world = worldAt(view, point);
    const next = anchored(view, world, point, zoom, view.angle);
    launch(next, enabled, {anchor: point});
    deferredFit = null; preserveFirstCenter = true; firstRawBasis = null;
    return true;
  }
  function visibilityChanged() {
    const now = globalThis.performance.now();
    if (page.hidden) hiddenAt = now;
    else {
      if (hiddenAt !== null) {
        if (animation && animation.start !== null) animation.start += now - hiddenAt;
        if (frameTime !== null) frameTime += now - hiddenAt;
      }
      hiddenAt = null;
      if (animation) request();
    }
  }
  page?.addEventListener?.('visibilitychange', visibilityChanged);

  function onSettled(listener) {
    check();
    if (typeof listener !== 'function') throw new TypeError('INVALID_SETTLED_LISTENER');
    listeners.add(listener);
    return () => { listeners.delete(listener); if (!listeners.size) clearSettle(); };
  }
  const camera = Object.freeze({
    getState() { check(); return submitted && snapshot(submitted); },
    setState(value, input) {
      check(); validatePose(value);
      const enabled = animationChoice(input);
      const zoom = configuredLimits ? clamp(value.zoom) : value.zoom;
      const view = destination();
      const {changed} = launch(centered(view, value.center, zoom, value.rotation), enabled);
      deferredFit = null;
      startupNavigation = null;
      preserveFirstCenter = true;
      firstRawBasis = null;
      includeZoom(zoom);
      return changed;
    },
    focus: (targets, input) => focus(targetOptions(targets, input), false),
    fit: (targets, input) => focus(targetOptions(targets, input), true),
    panBy: (delta, input) => panBy(delta, input),
    zoomBy(factor, input) {
      check();
      const enabled = animationChoice(input);
      return zoomBy(factor, input?.anchor, {animate: enabled});
    },
    rotateBy(delta, input) {
      check(); finite(delta, 'ROTATION');
      const angle = finite(destination().angle + delta, 'ROTATION');
      setRotation(angle, input);
      return angle;
    },
    rotateTo(angle, input = {}) {
      check(); finite(angle, 'ROTATION');
      if (!input || typeof input !== 'object') throw new TypeError('INVALID_ROTATION_ANIMATION');
      const enabled = animationChoice(input);
      const {durationMs = 250, path = 'raw'} = input;
      if (finite(durationMs, 'ROTATION_DURATION') < 0) throw new RangeError('INVALID_ROTATION_DURATION');
      if (!['raw', 'clockwise', 'counterclockwise', 'shortest'].includes(path)) throw new TypeError('INVALID_ROTATION_PATH');
      const directed = path !== 'raw';
      let target = angle;
      const view = destination();
      if (directed) {
        const clockwise = bearing(bearing(angle) - bearing(pending.angle));
        const delta = path === 'clockwise' ? clockwise : path === 'counterclockwise'
          ? (clockwise === 0 ? 0 : clockwise - 360) : (clockwise > 180 ? clockwise - 360 : clockwise);
        target = pending.angle + delta;
        const requestedBearing = bearing(angle);
        target = requestedBearing + 360 * Math.round((target - requestedBearing) / 360);
        const error = Math.abs(bearing(target) - bearing(angle));
        if (Math.abs(pending.angle) > Number.MAX_SAFE_INTEGER || Math.abs(target) > Number.MAX_SAFE_INTEGER ||
            Math.min(error, 360 - error) > 1e-7) throw new RangeError('INVALID_ROTATION_PATH_RANGE');
      }
      // Validate the final transform before interrupting a running request.
      let resolve;
      const finished = new Promise(complete => { resolve = complete; });
      const rawBasis = !sized && !preserveFirstCenter && !deferredFit && !firstRawBasis ? {...pending} : null;
      const {current} = launch(centered(view, center(view), view.zoom, target), enabled,
        {durationMs, normalizeRotation: directed, resolve});
      if (rawBasis) firstRawBasis = rawBasis;
      return Object.freeze({finished, cancel() { return animation === current && stopAnimation(); }});
    },
    configure(input) {
      check();
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('INVALID_CAMERA_OPTIONS');
      const enabled = animationChoice(input);
      const nextWheel = readWheelSettings(input.wheel, wheelSettings);
      let limits;
      if (input.zoomLimits !== undefined) {
        limits = pair(input.zoomLimits, 'ZOOM_LIMITS');
        positive(limits[0], 'ZOOM_LIMITS'); positive(limits[1], 'ZOOM_LIMITS');
        if (limits[0] > limits[1]) throw new RangeError('INVALID_ZOOM_LIMITS');
      }
      const view = destination();
      const zoom = limits ? Math.max(limits[0], Math.min(limits[1], view.zoom)) : view.zoom;
      const next = zoom === view.zoom ? view : {...view, ...centered(view, center(view), zoom)};
      validateTransform(pending, next);
      // Configuration validates every field before changing policy or interrupting a command.
      if (zoom !== view.zoom) launch(next, enabled);
      if (!enabled && animation) {
        apply(animation.to, false);
        animation.final = true;
        request();
      }
      if (limits) { [minZoom, maxZoom] = limits; configuredLimits = true; }
      animationEnabled = enabled;
      wheelSettings = nextWheel;
    },
  });
  function targetOptions(targets, input) {
    if (input !== undefined && (!input || typeof input !== 'object' || Array.isArray(input))) {
      throw new TypeError('INVALID_VIEWPORT_TARGETS');
    }
    if (targets !== undefined && typeof targets !== 'string' &&
        (!Array.isArray(targets) || targets.some(id => typeof id !== 'string'))) {
      throw new TypeError('INVALID_VIEWPORT_TARGETS');
    }
    return {...input, targets};
  }

  return {
    pending, camera, onSettled,
    geometryReady() {
      if (!geometryPending || disposed) return;
      geometryPending = false;
      const navigation = startupNavigation;
      startupNavigation = null;
      if (!navigation) return;
      // Measure the geometry change under the zoom policy that accepted this
      // navigation. Subsequent commands already applied any newer limits.
      const {input, fit, basis, pose, zoomLimits} = navigation;
      const next = planFocus(input, fit, basis, zoomLimits);
      if (!next || (next.x === pose.x && next.y === pose.y && next.zoom === pose.zoom)) return;
      const before = center(pose), after = center(next);
      const scale = pose.zoom / next.zoom;
      const rebase = view => {
        const point = center(view);
        const zoom = configuredLimits ? clamp(view.zoom / scale) : view.zoom / scale;
        return centered(view, [after[0] + (point[0] - before[0]) * scale,
          after[1] + (point[1] - before[1]) * scale], zoom, view.angle);
      };
      const target = animation && {...animation.to, ...rebase(animation.to)};
      apply(rebase(pending));
      if (animation) animation.to = target;
      includeZoom(pending.zoom);
    },
    zoomRange: () => [minZoom, maxZoom],
    get wheelSettings() { check(); return wheelSettings; },
    dragPanBy: delta => panBy(delta, undefined, true),
    wheelZoomBy: (factor, anchor) => zoomBy(factor, anchor, undefined, true),
    resize(width, height) {
      check(); finite(width, 'VIEWPORT_SIZE'); finite(height, 'VIEWPORT_SIZE');
      if (width < 0 || height < 0) throw new RangeError('INVALID_VIEWPORT_SIZE');
      // A transient zero host keeps the previous logical viewport and absolute center.
      if (width === 0 || height === 0) return false;
      if (sized && width === pending.width && height === pending.height) return false;
      const view = {...pending, width, height};
      let resizedTarget;
      if (animation && !animation.final) {
        resizedTarget = {...animation.to, width, height,
          ...centered(view, center(animation.to), animation.to.zoom, animation.to.angle)};
        validateTransform(pending, resizedTarget);
      }
      let next;
      if (deferredFit) {
        next = planFocus(deferredFit, true, view);
      } else if (!sized && !preserveFirstCenter && firstRawBasis) {
        next = centered(view, center({...firstRawBasis, width, height}));
      } else if (sized || preserveFirstCenter) next = centered(view, center(pending));
      // Initialization and reduced-motion handles already accepted their final
      // pose. Initial fit/resize becomes that pose before its first submission.
      if (animation?.final) resizedTarget = {...pending, width, height, ...next};
      const changed = apply({width, height, ...next});
      if (animation) {
        if (animation.anchor) {
          animation.anchor[0] += (width - animation.to.width) / 2;
          animation.anchor[1] += (height - animation.to.height) / 2;
        }
        animation.to = resizedTarget;
      }
      if (next) includeZoom(next.zoom);
      deferredFit = null; firstRawBasis = null; sized = true;
      return changed;
    },
    setCamera(value) {
      check();
      if (!Number.isFinite(value?.pan?.x) || !Number.isFinite(value?.pan?.y) ||
          !Number.isFinite(value?.zoom) || value.zoom <= 0) throw new Error('INVALID_CAMERA');
      const zoom = configuredLimits ? clamp(value.zoom) : value.zoom;
      const {changed} = launch({x: value.pan.x, y: value.pan.y, zoom}, animationChoice({animate: value.animation}));
      // An explicit camera supplies an absolute screen translation, including
      // before measuring the host. Even an identical call overrides auto fit.
      deferredFit = null;
      startupNavigation = null;
      if (!sized) preserveFirstCenter = false;
      firstRawBasis = null;
      includeZoom(zoom);
      return changed;
    },
    advance(now) {
      if (disposed || page?.hidden) return false;
      finite(now, 'FRAME_TIME');
      frameTime = now;
      if (!animation || animation.final) return false;
      if (animation.start === null) animation.start = now;
      const fraction = motion?.matches ? 1 : Math.max(0, Math.min(1, (now - animation.start) / animation.durationMs));
      if (fraction === 0) return false;
      const eased = animation.fit ? fraction * fraction * (3 - 2 * fraction) : 1 - (1 - fraction) ** 3;
      const sample = fraction === 1 ? animation.to : sampleTransition(pending, animation, eased);
      const changed = apply(sample, false);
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
      if (animation?.final && fields.every(key => view[key] === animation.to[key])) {
        const complete = animation;
        animation = null;
        if (complete.normalizeRotation) {
          pending.angle = bearing(pending.angle);
          submitted.angle = bearing(submitted.angle);
        }
        complete.resolve?.({status: 'completed', angle: pending.angle});
        scheduleSettle();
      } else if (changed) scheduleSettle();
    },
    dispose(status = 'cancelled') {
      if (disposed) return;
      disposed = true;
      startupNavigation = null;
      deferredFit = null;
      clearSettle(); listeners.clear(); stopAnimation(status);
      page?.removeEventListener?.('visibilitychange', visibilityChanged);
    },
    get animating() { return animation !== null; },
  };
}
