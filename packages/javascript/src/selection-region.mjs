// Selection regions use world coordinates and radians. Keep projections from
// element-geometry intact so drawing and selection share readable poses.
export function worldRectangle(object, projection) {
  if (!projection && (object.width === undefined || object.height === undefined)) return null;
  const angle = (object.angle ?? 0) * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const width = projection ? projection.width : object.width;
  const height = projection ? projection.height : object.height;
  const x = projection ? projection.x : width / 2;
  const y = projection ? projection.y : height / 2;
  return {cx: object.x + x * cosine - y * sine,
    cy: object.y + x * sine + y * cosine,
    width, height, angle: angle + (projection?.angle ?? 0)};
}

// Region input is aligned with the camera axes before CSS scaling. Rotate
// footprints on demand; the cached world geometry stays independent of cameras.
export function cameraAngle(camera) {
  const angle = (camera?.angle ?? 0) % 360;
  return angle < 0 ? angle + 360 : angle;
}

export function cameraRectangle(rectangle, camera) {
  const angle = cameraAngle(camera);
  if (!angle) return rectangle;
  const c = camera.cos ?? Math.cos(angle * Math.PI / 180);
  const s = camera.sin ?? Math.sin(angle * Math.PI / 180);
  return {...rectangle, cx: rectangle.cx * c - rectangle.cy * s,
    cy: rectangle.cx * s + rectangle.cy * c,
    angle: rectangle.angle + angle * Math.PI / 180};
}

// Conservative inverse of a camera-axis query AABB. Existing world-space
// groups can reject distant owners without rebuilding on pan/zoom/rotation.
export function worldQueryBounds(box, camera) {
  const angle = cameraAngle(camera);
  if (!angle) return box;
  const c = camera.cos ?? Math.cos(angle * Math.PI / 180);
  const s = camera.sin ?? Math.sin(angle * Math.PI / 180);
  const cx = box.minX / 2 + box.maxX / 2, cy = box.minY / 2 + box.maxY / 2;
  const hx = (box.maxX - box.minX) / 2, hy = (box.maxY - box.minY) / 2;
  const x = c * cx + s * cy, y = -s * cx + c * cy;
  const ex = Math.abs(c * hx) + Math.abs(s * hy), ey = Math.abs(s * hx) + Math.abs(c * hy);
  return {minX: x - ex, minY: y - ey, maxX: x + ex, maxY: y + ey};
}

// Roundoff allowance only; interaction tolerance is an explicit brush radius.
function roundoff(a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0) {
  return Number.EPSILON * 16 * Math.max(1, Math.abs(a), Math.abs(b), Math.abs(c),
    Math.abs(d), Math.abs(e), Math.abs(f), Math.abs(g), Math.abs(h));
}

// box must already be normalized: {minX, minY, maxX, maxY}.
export function rectangleIntersectsBox(rectangle, box) {
  const cosine = Math.cos(rectangle.angle);
  const sine = Math.sin(rectangle.angle);
  const hx = Math.abs(rectangle.width) / 2;
  const hy = Math.abs(rectangle.height) / 2;
  const bx = (box.maxX - box.minX) / 2;
  const by = (box.maxY - box.minY) / 2;
  const dx = rectangle.cx - (box.minX + bx);
  const dy = rectangle.cy - (box.minY + by);
  const c = Math.abs(cosine);
  const s = Math.abs(sine);
  const epsilon = roundoff(dx, dy, hx, hy, bx, by);
  // Four separating axes, including zero-size rectangles/boxes.
  return Math.abs(dx) <= bx + hx * c + hy * s + epsilon &&
    Math.abs(dy) <= by + hx * s + hy * c + epsilon &&
    Math.abs(dx * cosine + dy * sine) <= hx + bx * c + by * s + epsilon &&
    Math.abs(-dx * sine + dy * cosine) <= hy + bx * s + by * c + epsilon;
}

export function rectangleContainedByBox(rectangle, box) {
  const cosine = Math.abs(Math.cos(rectangle.angle));
  const sine = Math.abs(Math.sin(rectangle.angle));
  const x = (Math.abs(rectangle.width) * cosine + Math.abs(rectangle.height) * sine) / 2;
  const y = (Math.abs(rectangle.width) * sine + Math.abs(rectangle.height) * cosine) / 2;
  const epsilon = roundoff(rectangle.cx, rectangle.cy, x, y,
    box.minX, box.minY, box.maxX, box.maxY);
  return rectangle.cx - x >= box.minX - epsilon && rectangle.cx + x <= box.maxX + epsilon &&
    rectangle.cy - y >= box.minY - epsilon && rectangle.cy + y <= box.maxY + epsilon;
}

function localRectangleEntry(ax, ay, dx, dy, hx, hy) {
  let enter = 0;
  let leave = 1;
  if (dx !== 0) {
    const t1 = (-hx - ax) / dx;
    const t2 = (hx - ax) / dx;
    enter = Math.max(enter, Math.min(t1, t2));
    leave = Math.min(leave, Math.max(t1, t2));
  } else if (Math.abs(ax) > hx) return Infinity;
  if (dy !== 0) {
    const t1 = (-hy - ay) / dy;
    const t2 = (hy - ay) / dy;
    enter = Math.max(enter, Math.min(t1, t2));
    leave = Math.min(leave, Math.max(t1, t2));
  } else if (Math.abs(ay) > hy) return Infinity;
  return enter <= leave ? enter : Infinity;
}

function localCircleEntry(ax, ay, dx, dy, x, y, radius, lengthSquared) {
  const ox = ax - x;
  const oy = ay - y;
  const outside = ox * ox + oy * oy - radius * radius;
  const epsilon = roundoff(ox, oy, radius);
  if (outside <= epsilon * (Math.abs(ox) + Math.abs(oy) + radius)) return 0;
  if (lengthSquared === 0) return Infinity;
  const dot = ox * dx + oy * dy;
  if (dot >= 0) return Infinity;
  // A perpendicular distance avoids cancellation between two large quadratic
  // terms when a long sparse segment only grazes a corner.
  const cross = ox * dy - oy * dx;
  const gap = radius * radius - cross * cross / lengthSquared;
  if (gap < -epsilon * (2 * radius + epsilon)) return Infinity;
  // Stable near root: avoid subtracting almost equal positive quantities.
  const entry = outside / (-dot + Math.sqrt(lengthSquared * Math.max(0, gap)));
  return entry <= 1 ? entry : Infinity;
}

function edgeStripEntry(ax, ay, dx, dy, x, y, ux, uy, halfLength, radius) {
  ax -= x;
  ay -= y;
  return localRectangleEntry(ax * ux + ay * uy, -ax * uy + ay * ux,
    dx * ux + dy * uy, -dx * uy + dy * ux, halfLength, radius);
}

// A nonuniform canvas scale turns the rotated rectangle into a parallelogram.
// Its disk expansion is the filled parallelogram plus four edge strips and
// corner disks. Keep scalar coordinates so this exceptional path adds no
// per-footprint arrays or transformed-geometry cache.
function scaledRectangleEntry(rectangle, start, end, radius, yScale, cosine, sine) {
  const sx = start.x - rectangle.cx;
  const sy = start.y - rectangle.cy;
  const ex = end.x - rectangle.cx;
  const ey = end.y - rectangle.cy;
  const hx = Math.abs(rectangle.width) / 2;
  const hy = Math.abs(rectangle.height) / 2;
  const ax = sx;
  const ay = sy * yScale;
  const dx = ex - sx;
  const dy = (ey - sy) * yScale;
  const ux = hx * cosine;
  const uy = hx * sine * yScale;
  const vx = -hy * sine;
  const vy = hy * cosine * yScale;
  const epsilon = roundoff(ax, ay, ex, ey * yScale, ux, uy, vx, vy);
  const r = radius + epsilon;
  const extentX = Math.abs(ux) + Math.abs(vx) + r;
  const extentY = Math.abs(uy) + Math.abs(vy) + r;
  if (Math.min(ax, ax + dx) > extentX || Math.max(ax, ax + dx) < -extentX ||
      Math.min(ay, ay + dy) > extentY || Math.max(ay, ay + dy) < -extentY) return Infinity;
  const lengthSquared = dx * dx + dy * dy;
  // The segment's normal rejects distant footprints even when a long diagonal
  // stroke spans their whole AABB. Compare squared distances without a sqrt.
  const gap = Math.abs(ax * dy - ay * dx) -
    Math.abs(ux * dy - uy * dx) - Math.abs(vx * dy - vy * dx);
  if (gap > 0 && gap * gap > r * r * lengthSquared) return Infinity;
  let entry = localRectangleEntry(sx * cosine + sy * sine, -sx * sine + sy * cosine,
    (ex - sx) * cosine + (ey - sy) * sine,
    -(ex - sx) * sine + (ey - sy) * cosine, hx, hy);
  if (entry === 0) return 0;
  const uLength = Math.hypot(ux, uy);
  const vLength = Math.hypot(vx, vy);
  if (uLength) {
    entry = Math.min(entry,
      edgeStripEntry(ax, ay, dx, dy, vx, vy, ux / uLength, uy / uLength, uLength, r),
      edgeStripEntry(ax, ay, dx, dy, -vx, -vy, ux / uLength, uy / uLength, uLength, r));
  }
  if (vLength) {
    entry = Math.min(entry,
      edgeStripEntry(ax, ay, dx, dy, ux, uy, vx / vLength, vy / vLength, vLength, r),
      edgeStripEntry(ax, ay, dx, dy, -ux, -uy, vx / vLength, vy / vLength, vLength, r));
  }
  if (entry === 0) return 0;
  return Math.min(entry,
    localCircleEntry(ax, ay, dx, dy, -ux - vx, -uy - vy, radius, lengthSquared),
    localCircleEntry(ax, ay, dx, dy, ux - vx, uy - vy, radius, lengthSquared),
    localCircleEntry(ax, ay, dx, dy, ux + vx, uy + vy, radius, lengthSquared),
    localCircleEntry(ax, ay, dx, dy, -ux + vx, -uy + vy, radius, lengthSquared));
}

// Earliest contact on the directed segment, or Infinity. All inputs are finite;
// radius is nonnegative and expressed in world units by the interaction owner.
// Optional positive yScale maps world y to the same CSS metric as world x;
// radius stays in world-x units. Uniform scale and zero-radius retain the fast path.
export function rectangleSegmentEntry(rectangle, start, end, radius = 0, yScale = 1) {
  const cosine = Math.cos(rectangle.angle);
  const sine = Math.sin(rectangle.angle);
  if (radius > 0 && yScale !== 1) {
    return scaledRectangleEntry(rectangle, start, end, radius, yScale, cosine, sine);
  }
  const startX = start.x - rectangle.cx;
  const startY = start.y - rectangle.cy;
  const endX = end.x - rectangle.cx;
  const endY = end.y - rectangle.cy;
  const ax = startX * cosine + startY * sine;
  const ay = -startX * sine + startY * cosine;
  const bx = endX * cosine + endY * sine;
  const by = -endX * sine + endY * cosine;
  const dx = bx - ax;
  const dy = by - ay;
  const hx = Math.abs(rectangle.width) / 2;
  const hy = Math.abs(rectangle.height) / 2;
  const epsilon = roundoff(ax, ay, bx, by, hx, hy, radius);
  if (radius === 0) return localRectangleEntry(ax, ay, dx, dy, hx + epsilon, hy + epsilon);
  const r = radius + epsilon;
  if (Math.min(ax, bx) > hx + r || Math.max(ax, bx) < -hx - r ||
      Math.min(ay, by) > hy + r || Math.max(ay, by) < -hy - r) return Infinity;
  // Minkowski sum of the rectangle and brush disk: two strips and four disks.
  // A single padded rectangle would incorrectly enter rounded corner gaps.
  let entry = Math.min(localRectangleEntry(ax, ay, dx, dy, hx + r, hy),
    localRectangleEntry(ax, ay, dx, dy, hx, hy + r));
  if (entry === 0) return 0;
  const lengthSquared = dx * dx + dy * dy;
  entry = Math.min(entry,
    localCircleEntry(ax, ay, dx, dy, -hx, -hy, radius, lengthSquared),
    localCircleEntry(ax, ay, dx, dy, hx, -hy, radius, lengthSquared),
    localCircleEntry(ax, ay, dx, dy, hx, hy, radius, lengthSquared),
    localCircleEntry(ax, ay, dx, dy, -hx, hy, radius, lengthSquared));
  return entry;
}
