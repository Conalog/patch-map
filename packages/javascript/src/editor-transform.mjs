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

export function resizeSelection(frame, targets, handle, from, to, keepRatio) {
  if (to.x === from.x && to.y === from.y) return [];
  const [, axisX, axisY] = handle;
  const delta = transformPoint({x: 0, y: 0, angle: -frame.angle}, to.x - from.x, to.y - from.y);
  let width = Math.max(1, frame.width + axisX * delta.x);
  let height = Math.max(1, frame.height + axisY * delta.y);
  if (keepRatio) {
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
  if (targets.length === 1) {
    const [target] = targets;
    return [{type: 'transform-object', id: target.id, placement: next,
      bounds: {width: snapSize(width, target.bounds.width), height: snapSize(height, target.bounds.height)}}];
  }
  return targets.map(({id, placement, bounds}) => ({
    type: 'transform-object', id, placement: {
      x: next.x + (placement.x - frame.x) * scaleX,
      y: next.y + (placement.y - frame.y) * scaleY,
    },
    bounds: {width: snapSize(bounds.width * scaleX, bounds.width), height: snapSize(bounds.height * scaleY, bounds.height)},
  }));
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
    type: kind === 'grid' ? 'transform-grid' : 'transform-object', id,
    placement: {...transformPoint({...center, angle}, placement.x - center.x, placement.y - center.y),
      angle: (placement.angle ?? 0) + angle},
  }));
}
