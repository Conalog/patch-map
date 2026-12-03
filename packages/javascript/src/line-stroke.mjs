const miterLimit = 4;
const maxArcStep = Math.PI / 24;

function samePoint(a, b) {
  return a?.[0] === b?.[0] && a?.[1] === b?.[1];
}

/** Render a continuous path through degree-two endpoints. Branches end the path. */
export function connectionStrokePaths(links) {
  const adjacent = new Map();
  for (const [index, {source, target}] of links.entries()) {
    for (const endpoint of [source, target]) {
      let edges = adjacent.get(endpoint);
      if (!edges) adjacent.set(endpoint, edges = []);
      edges.push(index);
    }
  }
  const used = new Uint8Array(links.length);
  const paths = [];
  function walk(endpoint, edge) {
    const ids = [endpoint];
    while (!used[edge]) {
      used[edge] = 1;
      const {source, target} = links[edge];
      endpoint = source === endpoint ? target : source;
      ids.push(endpoint);
      const next = adjacent.get(endpoint);
      if (next.length !== 2) break;
      edge = next[0] === edge ? next[1] : next[0];
    }
    paths.push({ids, closed: ids[0] === endpoint && adjacent.get(endpoint).length === 2});
  }
  for (const [endpoint, edges] of adjacent) {
    if (edges.length === 2) continue;
    for (const edge of edges) if (!used[edge]) walk(endpoint, edge);
  }
  for (const [edge, {source}] of links.entries()) if (!used[edge]) walk(source, edge);
  return paths;
}

function quad(out, a, b, c, d = c) {
  out.push(a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1]);
}

function offset([x, y], dx, dy) {
  return [x + dx, y + dy];
}

function cross(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function winding(polygon) {
  let area = 0;
  for (let i = 2; i < polygon.length; i++) area += cross(polygon[0], polygon[i - 1], polygon[i]);
  return Math.sign(area);
}

function splitPolygon(polygon, a, b, sign) {
  const inside = [], outside = [];
  let previous = polygon.at(-1), previousSide = sign * cross(a, b, previous);
  for (const point of polygon) {
    const side = sign * cross(a, b, point);
    if ((side >= 0) !== (previousSide >= 0)) {
      const t = previousSide / (previousSide - side);
      const intersection = offset(previous, (point[0] - previous[0]) * t, (point[1] - previous[1]) * t);
      inside.push(intersection);
      outside.push(intersection);
    }
    (side >= 0 ? inside : outside).push(point);
    previous = point;
    previousSide = side;
  }
  return [inside, outside];
}

function subtract(polygon, mask, sign) {
  const remainder = [];
  for (let i = 0; i < mask.length && polygon.length >= 3; i++) {
    const [inside, outside] = splitPolygon(polygon, mask[i], mask[(i + 1) % mask.length], sign);
    if (outside.length >= 3) remainder.push(outside);
    polygon = inside;
  }
  return remainder;
}

function overlaps(a, b) {
  return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
}

// Index large strokes by both coordinates. A long horizontal span in the
// sweep must not force every other parallel segment into the clipping loop.
function strokeIndex(polygons, parent = null) {
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  const minimum = [Infinity, Infinity], maximum = [-Infinity, -Infinity];
  for (const polygon of polygons) {
    const box = polygon.bounds;
    for (let axis = 0; axis < 2; axis++) {
      bounds[axis] = Math.min(bounds[axis], box[axis]);
      bounds[axis + 2] = Math.max(bounds[axis + 2], box[axis + 2]);
      const center = box[axis] / 2 + box[axis + 2] / 2;
      minimum[axis] = Math.min(minimum[axis], center);
      maximum[axis] = Math.max(maximum[axis], center);
    }
  }
  const branch = {bounds, parent, covered: false};
  if (polygons.length <= 16) {
    branch.polygons = polygons;
    for (const polygon of polygons) polygon.branch = branch;
  } else {
    const axis = maximum[0] - minimum[0] >= maximum[1] - minimum[1] ? 0 : 1;
    polygons.sort((a, b) => (a.bounds[axis] / 2 + a.bounds[axis + 2] / 2) -
      (b.bounds[axis] / 2 + b.bounds[axis + 2] / 2));
    const middle = Math.floor(polygons.length / 2);
    branch.left = strokeIndex(polygons.slice(0, middle), branch);
    branch.right = strokeIndex(polygons.slice(middle), branch);
  }
  return branch;
}

function collectMasks(index, bounds, masks) {
  if (!index.covered || !overlaps(index.bounds, bounds)) return;
  if (index.polygons) {
    for (const polygon of index.polygons) {
      if (polygon.covered && overlaps(polygon.bounds, bounds)) masks.push(polygon);
    }
  } else {
    collectMasks(index.left, bounds, masks);
    collectMasks(index.right, bounds, masks);
  }
}

// Partition a continuous stroke's coverage so its alpha is applied once.
// Keep the same sweep order for clipping, including when using the index.
function appendUnion(out, quads) {
  const polygons = [];
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (let i = 0; i < quads.length; i += 8) {
    const polygon = [];
    for (let j = i; j < i + 8; j += 2) polygon.push([quads[j], quads[j + 1]]);
    const sign = winding(polygon);
    if (!sign) continue;
    const x = polygon.map(point => point[0]), y = polygon.map(point => point[1]);
    const bounds = [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
    left = Math.min(left, bounds[0]);
    top = Math.min(top, bounds[1]);
    right = Math.max(right, bounds[2]);
    bottom = Math.max(bottom, bounds[3]);
    polygons.push({polygon, bounds, sign});
  }
  const axis = right - left >= bottom - top ? 0 : 1;
  polygons.sort((a,b) => a.bounds[axis] - b.bounds[axis]);
  const index = polygons.length > 64 ? strokeIndex(polygons.slice()) : null;
  if (index) polygons.forEach((polygon, order) => { polygon.order = order; });
  let covered = [];
  const masks = [];
  for (const current of polygons) {
    const {polygon, bounds} = current;
    if (index) {
      masks.length = 0;
      collectMasks(index, bounds, masks);
      masks.sort((a, b) => a.order - b.order);
    } else {
      covered = covered.filter(prior => prior.bounds[axis + 2] > bounds[axis]);
    }
    let pieces = [polygon];
    for (const prior of index ? masks : covered) {
      if (!index && !overlaps(bounds, prior.bounds)) continue;
      pieces = pieces.flatMap(piece => subtract(piece, prior.polygon, prior.sign));
      if (!pieces.length) break;
    }
    for (const piece of pieces) {
      if (!winding(piece)) continue;
      for (let j = 1; j + 1 < piece.length; j += 2) {
        quad(out, piece[j], piece[j + 1], piece[j + 2] ?? piece[j + 1], piece[0]);
      }
    }
    if (!pieces.length) continue;
    if (index) {
      current.covered = true;
      for (let branch = current.branch; branch && !branch.covered; branch = branch.parent) {
        branch.covered = true;
      }
    } else {
      covered.push(current);
    }
  }
}

function arc(out, anchor, center, first, last, sweep) {
  const count = Math.ceil(Math.abs(sweep) / maxArcStep);
  const dx = first[0] - center[0], dy = first[1] - center[1];
  function at(step) {
    if (step === count) return last;
    const angle = sweep * step / count;
    const cosine = Math.cos(angle), sine = Math.sin(angle);
    return offset(center, dx * cosine - dy * sine, dx * sine + dy * cosine);
  }
  let previous = first;
  for (let step = 1; step <= count; step += 2) {
    const middle = at(step);
    const next = step < count ? at(step + 1) : middle;
    quad(out, previous, middle, next, anchor);
    previous = next;
  }
}

function crossSection(point, direction, halfWidth, extension = 0) {
  const {x, y} = direction;
  return [
    offset(point, extension * x - halfWidth * y, extension * y + halfWidth * x),
    offset(point, extension * x + halfWidth * y, extension * y - halfWidth * x),
  ];
}

function join(out, point, before, after, halfWidth, style) {
  const cross = before.x * after.y - before.y * after.x;
  const dot = before.x * after.x + before.y * after.y;
  if (Math.abs(cross) < 1e-10 && dot > 0) return;
  const sign = cross >= 0 ? 1 : -1;
  const size = sign * halfWidth;
  const outerBefore = offset(point, before.y * size, -before.x * size);
  const outerAfter = offset(point, after.y * size, -after.x * size);
  const denominator = 1 + dot;
  if (style === 'round') {
    arc(out, point, point, outerBefore, outerAfter, sign * Math.acos(Math.max(-1, Math.min(1, dot))));
  } else if (style === 'miter' && denominator >= 2 / (miterLimit * miterLimit)) {
    const tip = offset(point, (before.y + after.y) * size / denominator, -(before.x + after.x) * size / denominator);
    quad(out, point, outerBefore, tip, outerAfter);
  } else {
    quad(out, point, outerBefore, outerAfter);
  }
}

function appendContinuousStroke(out, input, halfWidth, style, closed) {
  if (input.length < 2) return;
  const points = [];
  for (const point of input) {
    const last = points.at(-1);
    if (samePoint(last, point)) continue;
    const previous = points.at(-2);
    if (previous && cross(previous,last,point) === 0 &&
        (last[0] - previous[0]) * (point[0] - last[0]) + (last[1] - previous[1]) * (point[1] - last[1]) > 0) {
      points[points.length - 1] = point;
    } else points.push(point);
  }
  if (points.length === 1) {
    const center = points[0];
    if (style.cap === 'round') {
      const a = offset(center,-halfWidth,0), b = offset(center,halfWidth,0);
      arc(out,center,center,a,b,Math.PI);
      arc(out,center,center,b,a,Math.PI);
    } else if (style.cap === 'square') {
      quad(out,offset(center,-halfWidth,-halfWidth),offset(center,halfWidth,-halfWidth),
        offset(center,halfWidth,halfWidth),offset(center,-halfWidth,halfWidth));
    }
    return;
  }
  if (closed && samePoint(points.at(-1), points[0])) points.pop();

  const segmentCount = closed ? points.length : points.length - 1;
  const directions = [];
  const quads = [];
  for (let index = 0; index < segmentCount; index++) {
    const a = points[index], b = points[(index + 1) % points.length];
    const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
    if (!Number.isFinite(length)) return;
    const direction = {x: dx / length, y: dy / length};
    directions.push(direction);
    const start = !closed && index === 0, end = !closed && index === segmentCount - 1;
    const square = style.cap === 'square';
    const [startLeft, startRight] = crossSection(a, direction, halfWidth, square && start ? -halfWidth : 0);
    const [endLeft, endRight] = crossSection(b, direction, halfWidth, square && end ? halfWidth : 0);
    quad(quads, startLeft, startRight, endRight, endLeft);
    if (style.cap === 'round') {
      if (start) arc(quads,a,a,startLeft,startRight,Math.PI);
      if (end) arc(quads,b,b,endRight,endLeft,Math.PI);
    }
  }
  for (let index = closed ? 0 : 1; index < segmentCount; index++) {
    join(quads, points[index], directions.at(index - 1), directions[index], halfWidth, style.join ?? 'miter');
  }
  appendUnion(out, quads);
}

/** Append quads in painter order. Null points split a connection at unplaced endpoints. */
export function appendLineStroke(out, points, style, closed = samePoint(points[0], points.at(-1))) {
  const halfWidth = (style.width ?? 1) / 2;
  if (!halfWidth) return;
  const missing = points.indexOf(null);
  if (missing < 0) {
    appendContinuousStroke(out, points, halfWidth, style, closed);
    return;
  }
  // Start a broken cycle at its missing point so the remaining wraparound links
  // form a continuous open path. The repeated final vertex belongs to the cycle.
  const count = points.length - Number(closed);
  const start = closed ? missing % count : 0;
  let run = [];
  for (let index = 0; index < count; index++) {
    const point = points[(start + index) % count];
    if (point) run.push(point);
    else {
      appendContinuousStroke(out, run, halfWidth, style, false);
      run = [];
    }
  }
  appendContinuousStroke(out, run, halfWidth, style, false);
}
