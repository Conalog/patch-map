import {contains} from './structure.mjs';
import {shapeStrokeEntry} from './connection-picking.mjs';
import {containsProjection} from './element-geometry.mjs';
import {gpuHeightProgress} from './height-motion.mjs';
import {worldRectangle, cameraAngle, cameraRectangle, worldQueryBounds, rectangleContainedByBox, rectangleIntersectsBox, rectangleSegmentEntry} from './selection-region.mjs';

const groupSize = 32;
const indexThreshold = groupSize * 4;
// Exact geometry has CSS-axis scaling and fourth-power intermediates (a squared
// cross product). Bounding world values and both scale directions by 2^100
// leaves ample exponent headroom below Number's 2^1024 overflow. Exceptional
// magnitudes keep the existing precise arithmetic through the linear path.
const broadPhaseLimit = 2 ** 100;

function safeBounds(minX, minY, maxX, maxY) {
  return Math.max(Math.abs(minX), Math.abs(minY), Math.abs(maxX), Math.abs(maxY)) <= broadPhaseLimit;
}

function emptyGroup(start, end) {
  return {start, end, minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity,
    extensions: [], dirty: true, unbounded: false, missingBodies: false, version: 0};
}

function includeBody(group, object) {
  if (!object || object.placement === null) return false;
  const rectangle = worldRectangle(object);
  if (!rectangle) return false;
  const c = Math.cos(rectangle.angle), s = Math.sin(rectangle.angle);
  const x = (Math.abs(rectangle.width * c) + Math.abs(rectangle.height * s)) / 2;
  const y = (Math.abs(rectangle.width * s) + Math.abs(rectangle.height * c)) / 2;
  const minX = rectangle.cx - x, minY = rectangle.cy - y;
  const maxX = rectangle.cx + x, maxY = rectangle.cy + y;
  // Admitted finite values can overflow during projection or later precise
  // arithmetic against a distant query. Keep this whole group on exact tests.
  if (!safeBounds(minX, minY, maxX, maxY)) {
    group.unbounded = true;
    return true;
  }
  group.minX = Math.min(group.minX, minX);
  group.minY = Math.min(group.minY, minY);
  group.maxX = Math.max(group.maxX, maxX);
  group.maxY = Math.max(group.maxY, maxY);
  return true;
}

function overlaps(group, box, metric = 1) {
  if (group.unbounded) return true;
  // Exact region tests allow roundoff in their rotated/local coordinates.
  // This broader allowance also covers conversion to a nonuniform CSS metric.
  const epsilon = Number.EPSILON * 128 * Math.max(1, Math.abs(group.minX),
    Math.abs(group.minY), Math.abs(group.maxX), Math.abs(group.maxY),
    Math.abs(box.minX), Math.abs(box.minY), Math.abs(box.maxX), Math.abs(box.maxY)) * metric;
  return group.minX <= box.maxX + epsilon && group.maxX >= box.minX - epsilon &&
    group.minY <= box.maxY + epsilon && group.maxY >= box.minY - epsilon;
}

function strokeBand(a, b, radius, yScale, camera) {
  const angle = cameraAngle(camera);
  if (!angle) return null;
  const c = camera.cos ?? Math.cos(angle * Math.PI / 180);
  const s = camera.sin ?? Math.sin(angle * Math.PI / 180);
  const dx = b.x - a.x, dy = (b.y - a.y) * yScale;
  return {x: c * dy - s * yScale * dx, y: -s * dy - c * yScale * dx,
    offset: -a.x * dy + a.y * yScale * dx, radius: radius * Math.hypot(dx, dy)};
}

function overlapsBand(group, band) {
  if (!band || group.unbounded) return true;
  const x = band.x * (group.minX / 2 + group.maxX / 2);
  const y = band.y * (group.minY / 2 + group.maxY / 2);
  const support = Math.abs(band.x) * (group.maxX - group.minX) / 2 +
    Math.abs(band.y) * (group.maxY - group.minY) / 2 + band.radius;
  const epsilon = Number.EPSILON * 128 * Math.max(1, Math.abs(x), Math.abs(y), Math.abs(band.offset), support);
  // The inverse AABB of a long diagonal can cover the entire map. A second
  // conservative separating axis rejects distant groups without body queries.
  return Math.abs(x + y + band.offset) <= support + epsilon;
}

// A mesh can move on the GPU between two JS updates. Use the submitted frame's
// time and the same signed height and anchor shift as the renderer.
function projection(mesh, time, duration) {
  const pose = {x: mesh.position.x, y: mesh.position.y, angle: mesh.rotation.z,
    width: mesh.scale.x, height: -mesh.scale.y};
  const motion = mesh.userData.heightMotion;
  if (motion) {
    const progress = gpuHeightProgress(time, motion.start, duration);
    pose.height += (motion.height - pose.height) * progress;
    pose.x -= Math.sin(pose.angle) * motion.shiftY * progress;
    pose.y += Math.cos(pose.angle) * motion.shiftY * progress;
  }
  return pose;
}

export function createSelectionPicker(order, frameTime, duration, shapes) {
  let bodyBounds = new WeakMap();
  let cameraBounds = new WeakMap();
  let groups;
  let memberships;
  let indexedLength = 0;
  function orderChanged() {
    if (groups) groups.length = 0;
    groups = memberships = undefined;
    indexedLength = 0;
  }
  function regionGroups() {
    if (order.length <= indexThreshold) return null;
    // Painter order is fixed by the viewer. Rebuild on a length change too so
    // internal consumers that append/remove occurrences retain the linear path's order.
    if (!groups || indexedLength !== order.length) {
      groups = [];
      memberships = new WeakMap();
      indexedLength = order.length;
      for (let start = 0; start < order.length; start += groupSize) {
        const group = emptyGroup(start, Math.min(start + groupSize, order.length));
        groups.push(group);
        for (let i = group.start; i < group.end; i++) memberships.set(order[i], group);
      }
    }
    return groups;
  }
  function refreshGroup(group) {
    if (!group.dirty) return;
    group.minX = group.minY = Infinity;
    group.maxX = group.maxY = -Infinity;
    group.extensions.length = 0;
    group.unbounded = false;
    group.missingBodies = false;
    for (let i = group.start; i < group.end; i++) {
      const node = order[i];
      // Mesh geometry/visibility and GPU height interpolation stay live. A node
      // with extensions always gets its exact test, outside the static bounds too.
      if (node.hitElements) group.extensions.push(i);
      else if (!includeBody(group, node.hitByAppearance ? node.hitFrame : node.placement)) group.missingBodies = true;
    }
    group.dirty = false;
  }
  function extensions(node, test) {
    for (const {mesh} of node.hitElements) {
      if (!mesh.visible) continue;
      const pose = projection(mesh, frameTime(), duration);
      if (pose.width && pose.height && test(pose)) return true;
    }
    return false;
  }
  function body(node, camera) {
    // The renderer replaces the placement on publication. Only region queries
    // need this cache, and retired placements can be collected immediately.
    const placement = node.hitByAppearance ? node.hitFrame : node.placement;
    if (!placement) return null;
    let bounds = bodyBounds.get(placement);
    if (bounds === undefined) {
      bounds = worldRectangle(placement);
      bodyBounds.set(placement, bounds);
    }
    const angle = cameraAngle(camera);
    if (!bounds || !angle) return bounds;
    // Pan/zoom do not change camera-axis geometry. Reuse touched footprints
    // throughout a stroke instead of rotating/allocating them on every sample.
    let projected = cameraBounds.get(placement);
    if (!projected || projected.cameraAngle !== angle) {
      projected = cameraRectangle(bounds, camera);
      projected.cameraAngle = angle;
      cameraBounds.set(placement, projected);
    }
    return projected;
  }
  return {
    // Placement is replaced by the existing frame owner. This method does no
    // work before the first region query, and visibility needs no invalidation.
    invalidate(node) {
      const group = memberships?.get(node);
      if (group) {
        group.dirty = true;
        group.version++;
      }
    },
    orderChanged,
    dispose() {
      orderChanged();
      bodyBounds = new WeakMap();
      cameraBounds = new WeakMap();
    },
    point({x, y}, filter, purpose) {
      for (let i = order.length - 1; i >= 0; i--) {
        const node = order[i];
        if (!node.visible || !node.interactive) continue;
        const placement = node.hitByAppearance ? node.hitFrame : node.placement;
        const hit = (placement && contains(placement, x, y)) || (node.hitElements &&
          extensions(node, pose => containsProjection(node.placement, pose, x, y)));
        if (hit && (!filter || filter(node.selectionId, purpose))) return node.selectionId;
      }
      return null;
    },
    box(a, b, partial, filter, camera) {
      const rotated = !!cameraAngle(camera);
      const box = {minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y),
        maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y)};
      const ids = new Set();
      function visit(node, contained = false) {
        if (!node || !node.visible || !node.interactive || ids.has(node.selectionId)) return;
        if (contained && !node.hitElements) {
          if (!filter || filter(node.selectionId)) ids.add(node.selectionId);
          return;
        }
        const region = body(node, camera);
        let matches;
        if (partial) {
          matches = (region && rectangleIntersectsBox(region, box)) || (node.hitElements && extensions(node,
            pose => rectangleIntersectsBox(cameraRectangle(worldRectangle(node.placement, pose), camera), box)));
        } else if (!region || rectangleContainedByBox(region, box)) {
          let hasFootprint = Boolean(region);
          const outside = node.hitElements && extensions(node, pose => {
            hasFootprint = true;
            return !rectangleContainedByBox(cameraRectangle(worldRectangle(node.placement, pose), camera), box);
          });
          matches = hasFootprint && !outside;
        }
        if (matches && (!filter || filter(node.selectionId))) ids.add(node.selectionId);
      }
      const query = worldQueryBounds(box, camera);
      const indexed = safeBounds(query.minX, query.minY, query.maxX, query.maxY) ? regionGroups() : null;
      if (!indexed) for (const node of order) visit(node);
      else for (const group of indexed) {
        refreshGroup(group);
        if (!overlaps(group, query) && (!filter || !group.extensions.length)) {
          for (const i of group.extensions) visit(order[i]);
        } else {
          // Containment implies both intersection and full containment. A host
          // filter may publish placements and reenter: version persists even
          // if that nested query already refreshed the group's dirty bounds.
          const version = group.version;
          const contained = !group.unbounded && !group.missingBodies && (rotated
            ? rectangleContainedByBox(cameraRectangle({cx: group.minX / 2 + group.maxX / 2,
              cy: group.minY / 2 + group.maxY / 2, width: group.maxX - group.minX,
              height: group.maxY - group.minY, angle: 0}, camera), box)
            : group.minX >= box.minX && group.maxX <= box.maxX && group.minY >= box.minY && group.maxY <= box.maxY);
          for (let i = group.start; i < group.end; i++) visit(order[i], contained && group.version === version);
        }
      }
      return [...ids];
    },
    stroke(a, b, radius, visited, filter, yScale = 1, camera) {
      const hits = [];
      // Stable sort retains the topmost occurrence for simultaneous contacts.
      function visit(node) {
        if (!node || !node.visible || !node.interactive || visited.has(node.selectionId)) return;
        const region = body(node, camera);
        let t = region ? rectangleSegmentEntry(region, a, b, radius, yScale) : Infinity;
        if (t !== 0 && node.hitElements) extensions(node, pose => {
          t = Math.min(t, rectangleSegmentEntry(cameraRectangle(worldRectangle(node.placement, pose), camera), a, b, radius, yScale));
          return t === 0;
        });
        if (Number.isFinite(t) && (!filter || filter(node.selectionId))) hits.push({t, id: node.selectionId, index: node.paintIndex});
      }
      const indexable = safeBounds(a.x, a.y, b.x, b.y) &&
        Math.max(radius, yScale, 1 / yScale) <= broadPhaseLimit;
      const box = indexable && order.length > indexThreshold ? worldQueryBounds({
        minX: Math.min(a.x, b.x) - radius, maxX: Math.max(a.x, b.x) + radius,
        minY: Math.min(a.y, b.y) - radius / yScale, maxY: Math.max(a.y, b.y) + radius / yScale}, camera) : null;
      const indexed = box && safeBounds(box.minX, box.minY, box.maxX, box.maxY) ? regionGroups() : null;
      if (!indexed) for (let i = order.length - 1; i >= 0; i--) visit(order[i]);
      else {
        const metric = Math.max(1, yScale, 1 / yScale);
        const band = strokeBand(a, b, radius, yScale, camera);
        for (let index = indexed.length - 1; index >= 0 && index < indexed.length; index--) {
          const group = indexed[index];
          refreshGroup(group);
          if ((!overlaps(group, box, metric) || (band && !overlapsBand(group, band))) && (!filter || !group.extensions.length)) {
            for (let i = group.extensions.length - 1; i >= 0; i--) visit(order[group.extensions[i]]);
          } else for (let i = group.end - 1; i >= group.start; i--) visit(order[i]);
        }
      }
      if (shapes?.length) for (const node of shapes) {
        if (!node.group.visible || visited.has(node.id)) continue;
        const t = shapeStrokeEntry(node, a, b, radius, yScale, camera);
        if (Number.isFinite(t) && (!filter || filter(node.id))) hits.push({t, id: node.id, index: node.paintIndex});
      }
      const added = [];
      for (const {id} of hits.sort((a, b) => a.t - b.t || b.index - a.index)) {
        if (!visited.has(id)) { visited.add(id); added.push(id); }
      }
      return added;
    },
  };
}
