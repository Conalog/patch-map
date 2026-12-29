import {cameraAngle, cameraRectangle, rectangleSegmentEntry, rectangleContainedByBox, rectangleIntersectsBox} from './selection-region.mjs';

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

// Even-odd containment is independent of ring winding. Polygon borders use
// the same explicit stroke footprints as paths and connections.
export function insidePolygon(rings, x, y) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
      if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
    }
  }
  return inside;
}

export function pickConnectionPoint(connections, {x, y}, zoom, filter, purpose) {
  const tolerance = 4 / zoom;
  for (let i = connections.length - 1; i >= 0; i--) {
    const node = connections[i];
    if (!node.group.visible) continue;
    if (node.style.polygonFill !== undefined && insidePolygon(node.style.rings, x, y)) {
      if (!filter || filter(node.id, purpose)) return node.id;
      continue;
    }
    if (node.style.polygonBorder === false) continue;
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

function insideCameraFill(node, point, camera) {
  if (node.style.polygonFill === undefined) return false;
  const angle = cameraAngle(camera) * Math.PI / 180;
  const c = Math.cos(angle), s = Math.sin(angle);
  return insidePolygon(node.style.rings, point.x * c + point.y * s, point.y * c - point.x * s);
}

export function shapeStrokeEntry(node, a, b, radius, yScale, camera) {
  if (insideCameraFill(node, a, camera)) return 0;
  let first = Infinity;
  for (const edge of node.pickFootprints) {
    const t = rectangleSegmentEntry(cameraRectangle(edge, camera), a, b, radius, yScale);
    if (t === 0) return 0;
    first = Math.min(first, t);
  }
  return first;
}

export function pickConnectionBox(connections, a, b, partial, filter, camera) {
  const box = {minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y),
    maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y)};
  const hit = partial ? rectangleIntersectsBox : rectangleContainedByBox;
  return connections.filter(node => {
    if (!node.group.visible || !node.pickFootprints.length || (filter && !filter(node.id))) return false;
    const matches = rectangle => hit(cameraRectangle(rectangle, camera), box);
    if (!partial) return node.pickFootprints.every(matches);
    if (node.pickFootprints.some(matches)) return true;
    // If no edge crosses the box, it can still lie entirely inside the fill.
    return insideCameraFill(node, a, camera);
  }).map(({id}) => id);
}
