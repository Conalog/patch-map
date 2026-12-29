import {pointOrigin,pointPosition} from './blueprint-layout.mjs';
import {frameAnchors} from './element-geometry.mjs';
import {transformPoint} from './structure.mjs';

export const transformHandles = [
  ['top-left', -1, -1], ['top-right', 1, -1],
  ['bottom-right', 1, 1], ['bottom-left', -1, 1],
  ['top', 0, -1], ['right', 1, 0], ['bottom', 0, 1], ['left', -1, 0],
];

export function frameCorners(frame) {
  return [[0, 0], [frame.width, 0], [frame.width, frame.height], [0, frame.height]]
    .map(([x, y]) => transformPoint(frame, x, y));
}

export function boundsInFrame(points, origin) {
  if (!points.length) return null;
  const {x, y, angle = 0} = origin;
  const radians = angle * Math.PI / 180;
  const cosine = Math.cos(radians), sine = Math.sin(radians);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const point of points) {
    const dx = point.x - x, dy = point.y - y;
    const u = dx * cosine + dy * sine, v = -dx * sine + dy * cosine;
    left = Math.min(left, u);
    top = Math.min(top, v);
    right = Math.max(right, u);
    bottom = Math.max(bottom, v);
  }
  return {...transformPoint(origin, left, top), angle, width: right - left, height: bottom - top};
}

export function selectionFrame(targets) {
  if (!targets.length) return null;
  if (targets.length === 1) return targets[0].frame;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const {frame: {x, y, width, height, angle = 0}} of targets) {
    const radians = angle * Math.PI / 180;
    const cosine = Math.cos(radians), sine = Math.sin(radians);
    const dx = width * cosine, ex = -height * sine;
    const dy = width * sine, ey = height * cosine;
    left = Math.min(left, x + Math.min(0, dx) + Math.min(0, ex));
    top = Math.min(top, y + Math.min(0, dy) + Math.min(0, ey));
    right = Math.max(right, x + Math.max(0, dx) + Math.max(0, ex));
    bottom = Math.max(bottom, y + Math.max(0, dy) + Math.max(0, ey));
  }
  return {x: left, y: top, angle: 0, width: right - left, height: bottom - top};
}

function snapSize(next, base) {
  if (Math.abs(next - base) <= 1e-6) return Math.max(1, Math.round(base));
  if (next > base) return Math.max(1, Math.ceil(base), Math.floor(next));
  return Math.max(1, Math.min(Math.floor(base), Math.ceil(next)));
}

export function resizeConstraints(frame, targets) {
  let autoX = false, autoY = false, uniform = false;
  for (const target of targets) {
    const turns = ((target.placement.angle ?? 0) - frame.angle) / 90;
    const swap = Math.abs(Math.round(turns)) % 2;
    uniform ||= Math.abs(turns - Math.round(turns)) > 1e-9;
    autoX ||= !!(swap ? target.autoY : target.autoX);
    autoY ||= !!(swap ? target.autoX : target.autoY);
  }
  if (uniform && (autoX || autoY)) autoX = autoY = true;
  return {autoX, autoY, uniform};
}

export function resizeSelection(frame, targets, handle, from, to, keepRatio) {
  if (to.x === from.x && to.y === from.y) return [];
  const [, axisX, axisY] = handle;
  const delta = transformPoint({x: 0, y: 0, angle: -frame.angle}, to.x - from.x, to.y - from.y);
  let width = Math.max(1, frame.width + axisX * delta.x);
  let height = Math.max(1, frame.height + axisY * delta.y);
  const single = targets.length === 1 && targets[0].pointAnchor;
  if (single) {
    const [ax,ay] = frameAnchors[single];
    if (axisX) width = Math.max(1,frame.width + delta.x / ((axisX > 0 ? 1 : 0) - ax));
    if (axisY) height = Math.max(1,frame.height + delta.y / ((axisY > 0 ? 1 : 0) - ay));
  }
  const {uniform} = resizeConstraints(frame, targets);
  if ((keepRatio || uniform) && !targets.some(t => t.autoX || t.autoY)) {
    const ratio = frame.width / frame.height;
    if (axisX) {
      if (axisY) width = Math.max(width, height * ratio);
      height = Math.max(1, width / ratio);
    } else {
      width = Math.max(1, height * ratio);
    }
  }
  const scaleX = width / frame.width, scaleY = height / frame.height;
  const originX = frame.width * (1 - axisX) / 2;
  const originY = frame.height * (1 - axisY) / 2;
  const next = transformPoint(frame, originX * (1 - scaleX), originY * (1 - scaleY));
  return targets.map(({id,placement,bounds,pointAnchor,autoX,autoY})=>{
    const swap = Math.abs(Math.round(((placement.angle??0)-frame.angle)/90)) % 2;
    const size = {};
    if (!autoX) size.width = uniform ? bounds.width * scaleX : snapSize(bounds.width*(swap?scaleY:scaleX),bounds.width);
    if (!autoY) size.height = uniform ? bounds.height * scaleY : snapSize(bounds.height*(swap?scaleX:scaleY),bounds.height);
    const p = pointAnchor ? pointPosition(placement,bounds,pointAnchor) : placement;
    const position = targets.length === 1 ? (pointAnchor ? p : next) : {
      x:next.x+(p.x-frame.x)*scaleX, y:next.y+(p.y-frame.y)*scaleY,
    };
    return {type:'transform-object', id, bounds:size, placement:pointAnchor ?
      pointOrigin({...position,angle:placement.angle},size,pointAnchor) : position};
  });
}

function signedAngle(degrees) {
  const angle = ((degrees % 360) + 360) % 360;
  return angle > 180 ? angle - 360 : angle;
}

export function rotateSelection(frame, targets, from, to, snap) {
  const center = transformPoint(frame, frame.width / 2, frame.height / 2);
  const direction = point => Math.atan2(point.y - center.y, point.x - center.x);
  let angle = signedAngle((direction(to) - direction(from)) * 180 / Math.PI);
  if (snap) {
    const base = targets[0].placement.angle ?? 0;
    angle = signedAngle(Math.round((base + angle) / 15) * 15 - base);
  }
  if (!angle) return [];
  return targets.map(({id, kind, placement}) => ({
    type: kind === 'grid' ? 'transform-grid' : kind === 'polyline' ? 'transform-path' : 'transform-object', id,
    placement: {...transformPoint({...center, angle}, placement.x - center.x, placement.y - center.y),
      angle: (placement.angle ?? 0) + angle},
  }));
}
