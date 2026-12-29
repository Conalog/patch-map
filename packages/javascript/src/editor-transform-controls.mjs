import {frameAnchors} from './element-geometry.mjs';
import {screenToWorld} from './camera-geometry.mjs';
import {frameCorners, resizeConstraints, resizeSelection, rotateSelection, selectionFrame, transformHandles} from './editor-transform.mjs';
import {transformCursor} from './editor-transform-cursors.mjs';
import {contains} from './structure.mjs';

const namespace = 'http://www.w3.org/2000/svg';
const edgeIndices = [[0, 1], [1, 2], [2, 3], [3, 0]];

function svg(document, tag, attributes) {
  const element = document.createElementNS(namespace, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

function screenPoint(view, {x, y}) {
  return {x: view.x + view.zoom * (view.cos * x - view.sin * y),
    y: view.y + view.zoom * (view.sin * x + view.cos * y)};
}

function screenCorners(view, frame) {
  return frameCorners(frame).map(point => screenPoint(view, point));
}

function polygon(points) {
  return 'M' + points.map(({x, y}) => `${x},${y}`).join('L') + 'Z';
}

function screenPolygon(view, frame) {
  const {x, y} = screenPoint(view, frame);
  const radians = (frame.angle ?? 0) * Math.PI / 180;
  const cosine = Math.cos(radians), sine = Math.sin(radians);
  const u = view.zoom * (view.cos * cosine - view.sin * sine);
  const v = view.zoom * (view.sin * cosine + view.cos * sine);
  const dx = frame.width * u, dy = frame.width * v;
  const ex = -frame.height * v, ey = frame.height * u;
  return `M${x},${y}L${x + dx},${y + dy}L${x + dx + ex},${y + dy + ey}L${x + ex},${y + ey}Z`;
}

function requestDirection(value, size, margin) {
  const edge = Math.min(size / 2, margin);
  return value < edge ? 1 : value > size - edge ? -1 : 0;
}

export function createEditorTransformControls({document, color, getSelection, getTarget, keepAspectRatio,
  preview, reset, commit, request, edgePan, pan, canTransform, canvasPressed, cancelCanvasGesture}) {
  const wrapper = document.createElement('div');
  wrapper.style.cssText = 'position:relative;width:100%;height:100%;';
  const overlay = svg(document, 'svg', {'data-patchmap-transform-controls': '', 'aria-hidden': 'true',
    preserveAspectRatio: 'none'});
  overlay.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden;touch-action:none;';
  const wire = svg(document, 'path', {fill: 'none', 'stroke-width': '1.5'});
  const resizeWire = wire.cloneNode();
  const corners = [], edges = [], rotates = [];
  const handles = new Map();
  function handle(tag, name, attributes, gesture) {
    const element = svg(document, tag, {...attributes, 'data-patchmap-transform-handle': name});
    element.style.pointerEvents = 'all';
    handles.set(element, gesture);
    return element;
  }
  for (let i = 0; i < 4; i++) {
    corners.push(handle('rect', transformHandles[i][0], {width: 12, height: 12, fill: 'transparent'}, transformHandles[i]));
    edges.push(handle('line', transformHandles[i + 4][0], {stroke: 'transparent', 'stroke-width': 12}, transformHandles[i + 4]));
    rotates.push(handle('rect', 'rotate-' + transformHandles[i][0], {width: 18, height: 18, fill: 'transparent'}, 'rotate'));
  }
  const squares = corners.map(() => svg(document, 'rect', {width: 8, height: 8, fill: 'white', 'stroke-width': '1.5'}));
  overlay.append(wire, resizeWire, ...edges, ...rotates, ...corners, ...squares);
  overlay.style.display = 'none';
  const lifetime = new AbortController();
  let published, context, active;
  let resizeCursorAngle, rotateCursorAngle, previousColor;
  let dirty = true;
  let mounted = false;
  let enabled = true;
  let boundsMode = 'all';

  function contextForSelection() {
    const ids = getSelection();
    const targets = ids.map(getTarget).filter(Boolean);
    const resizable = targets.filter(({resize}) => resize);
    const rotatable = targets.filter(({rotate}) => rotate);
    const outline = selectionFrame(targets);
    return {
      ids,
      targets,
      resizable,
      rotatable,
      movable: targets.length === ids.length && targets.every(({move}) => move),
      outline,
      resizeFrame: resizable.length === targets.length ? outline : selectionFrame(resizable),
      rotateFrame: rotatable.length && targets.some(({kind}) => kind === 'connection')
        ? selectionFrame(targets.filter(({kind}) => kind !== 'connection')) : outline,
    };
  }

  function positionRect(element, point, size) {
    element.setAttribute('x', point.x - size / 2);
    element.setAttribute('y', point.y - size / 2);
  }

  function show(elements, visible) {
    for (const element of elements) element.style.display = visible ? '' : 'none';
  }

  function draw(view) {
    const {targets, outline, resizeFrame, rotateFrame, rotatable} = context;
    overlay.style.display = outline ? '' : 'none';
    if (!outline) return;
    overlay.setAttribute('viewBox', `0 0 ${view.width} ${view.height}`);
    const ink = color();
    if (ink !== previousColor) {
      for (const line of [wire, resizeWire, ...squares]) line.setAttribute('stroke', ink);
      previousColor = ink;
    }
    let path = '';
    for (const {frame} of targets) path += screenPolygon(view, frame);
    if (boundsMode === 'all' && targets.length > 1) path += screenPolygon(view, outline);
    wire.setAttribute('d', path);
    const interactive = enabled && canTransform();
    const canResize = interactive && resizeFrame && resizeFrame.width > 0 && resizeFrame.height > 0;
    show([...corners, ...edges, ...squares, resizeWire], canResize);
    show(rotates, interactive && rotatable.length > 0);

    if (canResize) {
      const {resizable} = context;
      const anchor = resizable.length===1 && frameAnchors[resizable[0].pointAnchor];
      const {autoX, autoY} = resizeConstraints(resizeFrame, resizable);
      for (const [i,element] of [...corners,...edges].entries()) {
        const [,x,y] = transformHandles[i];
        const disabled = (x && (autoX || anchor && (x+1)/2===anchor[0])) ||
          (y && (autoY || anchor && (y+1)/2===anchor[1]));
        element.style.display = disabled ? 'none' : '';
        if (i<4) squares[i].style.display=element.style.display;
      }
      const points = screenCorners(view, resizeFrame);
      resizeWire.setAttribute('d', polygon(points));
      for (const [i, point] of points.entries()) {
        positionRect(corners[i], point, 12);
        positionRect(squares[i], point, 8);
      }
      for (const [i, [a, b]] of edgeIndices.entries()) {
        const edge = edges[i], start = points[a], end = points[b];
        for (const [key, value] of [['x1', start.x], ['y1', start.y], ['x2', end.x], ['y2', end.y]]) edge.setAttribute(key, value);
      }
      const base = Math.round(view.angle + resizeFrame.angle);
      if (base !== resizeCursorAngle) {
        [...corners, ...edges].forEach((element, i) => {
          const [, x, y] = transformHandles[i];
          element.style.cursor = transformCursor(base + Math.atan2(y, x) * 180 / Math.PI);
        });
        resizeCursorAngle = base;
      }
    }

    if (interactive && rotatable.length) {
      const points = screenCorners(view, rotateFrame);
      const center = {x: (points[0].x + points[2].x) / 2, y: (points[0].y + points[2].y) / 2};
      const base = Math.round(view.angle + rotateFrame.angle);
      for (const [i, point] of points.entries()) {
        const x = point.x - center.x, y = point.y - center.y;
        const length = Math.hypot(x, y) || 1;
        positionRect(rotates[i], {x: point.x + 18 * x / length, y: point.y + 18 * y / length}, 18);
        if (base !== rotateCursorAngle) rotates[i].style.cursor = transformCursor(base + i * 90 - 45, true);
      }
      rotateCursorAngle = base;
    }
  }

  function toWorld(view, point, rect) {
    return screenToWorld(view, point.x * view.width / rect.width, point.y * view.height / rect.height);
  }

  function sample(event) {
    const rect = overlay.getBoundingClientRect();
    return {rect, point: {x: event.clientX - rect.left, y: event.clientY - rect.top}};
  }

  function update(view) {
    const drag = active;
    const {gesture, from, frame, targets, shift, meta, ctrl, alt, sample: {point, rect}} = drag;
    if (!(rect.width > 0 && rect.height > 0)) return;
    const to = toWorld(view, point, rect);
    try {
      const operations = gesture === 'rotate' ? rotateSelection(frame, targets, from, to, shift) :
        resizeSelection(frame, targets, gesture, from, to, shift || keepAspectRatio?.({shift, meta, ctrl, alt}));
      if (active !== drag) return;
      const hadPreview = drag.operations?.length;
      drag.operations = operations;
      if (operations.length) preview(operations);
      else if (hadPreview) reset(targets.map(({id}) => id));
      dirty = true;
    } catch (error) {
      if (active === drag) finish(true);
      throw error;
    }
  }

  function captureSample(event) {
    active.sample = sample(event);
    active.shift = event.shiftKey;
    active.meta = event.metaKey;
    active.ctrl = event.ctrlKey;
    active.alt = event.altKey;
  }

  function start(event) {
    const gesture = handles.get(event.target);
    if (!gesture || event.button !== 0 || event.isPrimary === false || active || !published ||
        !enabled || !canTransform() || canvasPressed()) return;
    cancelCanvasGesture();
    if (!mounted || active || !enabled || !canTransform() || canvasPressed()) return;
    event.preventDefault();
    event.stopPropagation();
    const targets = gesture === 'rotate' ? context.rotatable : context.resizable;
    const frame = gesture === 'rotate' ? context.rotateFrame : context.resizeFrame;
    const start = sample(event);
    if (!targets.length || !frame || !start.rect.width || !start.rect.height) return;
    overlay.setPointerCapture(event.pointerId);
    active = {pointerId: event.pointerId, pointerType: event.pointerType, gesture, targets, frame, start: start.point,
      from: toWorld(published, start.point, start.rect)};
    captureSample(event);
  }

  function move(event) {
    if (active?.pointerId !== event.pointerId) return;
    captureSample(event);
    const {point} = active.sample;
    if (!active.moved && point.x === active.start.x && point.y === active.start.y) return;
    active.moved = true;
    update(published);
    request();
  }

  function finish(cancelled, restore = true) {
    if (!active) return false;
    const {pointerId, targets, operations} = active;
    active = null;
    if (overlay.hasPointerCapture(pointerId)) overlay.releasePointerCapture(pointerId);
    if (operations?.length) {
      if (cancelled) {
        if (restore) reset(targets.map(({id}) => id));
      } else {
        try {
          if (!commit(operations)) reset(targets.map(({id}) => id));
        } catch (error) {
          if (mounted) reset(targets.map(({id}) => id));
          throw error;
        }
      }
    }
    dirty = true;
    request();
    return true;
  }

  function up(event) {
    const drag = active;
    if (drag?.pointerId !== event.pointerId) return;
    if (drag.moved) {
      captureSample(event);
      update(published);
    }
    if (active === drag) finish(false);
  }

  function cancelPointer(event) {
    if (active?.pointerId === event.pointerId) finish(true);
  }

  function key(event) {
    if (!active) {
      if (event.type === 'keydown' && event.key === 'Escape' && canvasPressed() && cancelCanvasGesture()) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (event.key === 'Escape' && event.type === 'keydown') {
      event.preventDefault();
      event.stopPropagation();
      finish(true);
    } else if (event.key === 'Shift' && active.moved) {
      active.shift = event.type === 'keydown';
      update(published);
      request();
    }
  }

  return {
    get active() { return Boolean(active); },
    selectionAt(point, selected) {
      if (!published || boundsMode !== 'all' || !context?.outline ||
          context.ids.length !== selected.length || !context.ids.every((id, index) => id === selected[index]) ||
          !contains(context.outline, point.x, point.y)) return null;
      return {id: context.targets[0].id, movable: context.movable};
    },
    mount(host, canvas) {
      wrapper.append(canvas, overlay);
      host.append(wrapper);
      mounted = true;
      const options = {signal: lifetime.signal};
      overlay.addEventListener('pointerdown', start, options);
      overlay.addEventListener('pointermove', move, options);
      overlay.addEventListener('pointerup', up, options);
      overlay.addEventListener('pointercancel', cancelPointer, options);
      overlay.addEventListener('lostpointercapture', cancelPointer, options);
      for (const type of ['keydown', 'keyup']) document.defaultView.addEventListener(type, key, {...options, capture: true});
      return wrapper;
    },
    invalidate() { dirty = true; },
    setEnabled(value) {
      if (lifetime.signal.aborted) throw new Error('DISPOSED');
      if (typeof value !== 'boolean') throw new TypeError('INVALID_EDITOR_TRANSFORM_CONTROLS');
      if (enabled === value) return;
      enabled = value;
      if (!enabled) finish(true);
      dirty = true;
      request();
    },
    setBoundsMode(value) {
      if (lifetime.signal.aborted) throw new Error('DISPOSED');
      if (value !== 'all' && value !== 'elementOnly') throw new TypeError('INVALID_EDITOR_TRANSFORM_BOUNDS_MODE');
      if (boundsMode === value) return;
      boundsMode = value;
      dirty = true;
      request();
    },
    cancel(restore = true) { return finish(true, restore); },
    cancelIfTarget(matches) {
      return !!active?.targets.some(({id}) => matches(id)) && finish(true);
    },
    publish(view, now) {
      if (!mounted) return;
      const cameraChanged = !published || published.x !== view.x || published.y !== view.y ||
        published.width !== view.width || published.height !== view.height ||
        published.zoom !== view.zoom || published.angle !== view.angle;
      published = view;
      const geometryChanged = dirty;
      dirty = false;
      if (geometryChanged) context = contextForSelection();
      if (!mounted) return;
      if (geometryChanged || cameraChanged) draw(view);
      if (!active?.moved) return;
      if (cameraChanged) update(view);
      if (!edgePan || active?.pointerType !== 'mouse') return;
      const {point, rect} = active.sample;
      const x = requestDirection(point.x, rect.width, edgePan.distance);
      const y = requestDirection(point.y, rect.height, edgePan.distance);
      const elapsed = Math.max(0, Math.min(32, now - (active.edgeTime ?? now)));
      active.edgeTime = x || y ? now : undefined;
      if (x || y) {
        const distance = elapsed / 1000 * edgePan.speed * view.zoom;
        pan(x * distance, y * distance);
        request();
      }
    },
    dispose() {
      mounted = false;
      finish(true, false);
      lifetime.abort();
      context = published = undefined;
      wrapper.remove();
    },
  };
}
