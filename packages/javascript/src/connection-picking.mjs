import {cameraRectangle, rectangleContainedByBox, rectangleIntersectsBox} from './selection-region.mjs';

export function connectionFootprints(points, width, target = []) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    target.push({
      cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2,
      width: Math.hypot(dx, dy), height: width, angle: Math.atan2(dy, dx),
    });
  }
  return target;
}

export function pickConnectionPoint(connections, {x, y}, zoom, filter, purpose) {
  const tolerance = 4 / zoom;
  for (let i = connections.length - 1; i >= 0; i--) {
    const node = connections[i];
    if (!node.group.visible) continue;
    for (const {cx, cy, width, height, angle} of node.pickFootprints) {
      const c = Math.cos(angle), s = Math.sin(angle);
      const dx = x - cx, dy = y - cy;
      if (Math.abs(dx * c + dy * s) <= width / 2 + tolerance &&
          Math.abs(dy * c - dx * s) <= Math.max(height / 2, tolerance)) {
        if (!filter || filter(node.id, purpose)) return node.id;
        break;
      }
    }
  }
  return null;
}

export function pickConnectionBox(connections, a, b, partial, filter, camera) {
  const box = {minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y),
    maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y)};
  const hit = partial ? rectangleIntersectsBox : rectangleContainedByBox;
  return connections.filter(node => {
    if (!node.group.visible || !node.pickFootprints.length || (filter && !filter(node.id))) return false;
    const matches = rectangle => hit(cameraRectangle(rectangle, camera), box);
    return partial ? node.pickFootprints.some(matches) : node.pickFootprints.every(matches);
  }).map(({id}) => id);
}
