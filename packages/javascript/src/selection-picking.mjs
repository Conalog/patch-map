import {contains} from './core.mjs';
import {containsProjection} from './element-geometry.mjs';
import {worldRectangle, rectangleContainedByBox, rectangleIntersectsBox, rectangleSegmentEntry} from './selection-region.mjs';

// A mesh can move on the GPU between two JS updates. Use the submitted frame's
// time and the same signed height and anchor shift as the renderer.
function projection(mesh, time, duration) {
  const pose = {x: mesh.position.x, y: mesh.position.y, angle: mesh.rotation.z,
    width: mesh.scale.x, height: -mesh.scale.y};
  const motion = mesh.userData.heightMotion;
  if (motion) {
    const progress = Math.max(0, Math.min(1, (time - motion.start) / duration));
    pose.height += (motion.height - pose.height) * progress;
    pose.x -= Math.sin(pose.angle) * motion.shiftY * progress;
    pose.y += Math.cos(pose.angle) * motion.shiftY * progress;
  }
  return pose;
}

export function createSelectionPicker(order, frameTime, duration) {
  const bodyBounds = new WeakMap();
  function extensions(node, test) {
    for (const {mesh} of node.hitElements) {
      if (!mesh.visible) continue;
      const pose = projection(mesh, frameTime(), duration);
      if (pose.width && pose.height && test(pose)) return true;
    }
    return false;
  }
  function body(node) {
    // The renderer replaces the placement on publication. Only region queries
    // need this cache, and retired placements can be collected immediately.
    const placement = node.placement;
    let bounds = bodyBounds.get(placement);
    if (!bounds) {
      bounds = worldRectangle(placement);
      bodyBounds.set(placement, bounds);
    }
    return bounds;
  }
  return {
    point({x, y}) {
      for (let i = order.length - 1; i >= 0; i--) {
        const node = order[i];
        if (!node.visible || !node.selectable) continue;
        const hit = contains(node.placement, x, y) || (node.hitElements &&
          extensions(node, pose => containsProjection(node.placement, pose, x, y)));
        if (hit) return node.selectionId;
      }
      return null;
    },
    box(a, b, partial, filter) {
      const box = {minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y),
        maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y)};
      const ids = new Set();
      for (const node of order) {
        if (!node.visible || !node.selectable || ids.has(node.selectionId)) continue;
        const region = body(node);
        const matches = partial
          ? rectangleIntersectsBox(region, box) || (node.hitElements && extensions(node,
            pose => rectangleIntersectsBox(worldRectangle(node.placement, pose), box)))
          : rectangleContainedByBox(region, box) && !(node.hitElements && extensions(node,
            pose => !rectangleContainedByBox(worldRectangle(node.placement, pose), box)));
        if (matches && (!filter || filter(node.selectionId))) ids.add(node.selectionId);
      }
      return [...ids];
    },
    stroke(a, b, radius, visited, filter, yScale = 1) {
      const hits = [];
      // Stable sort retains the topmost occurrence for simultaneous contacts.
      for (let i = order.length - 1; i >= 0; i--) {
        const node = order[i];
        if (!node.visible || !node.selectable || visited.has(node.selectionId)) continue;
        let t = rectangleSegmentEntry(body(node), a, b, radius, yScale);
        if (t !== 0 && node.hitElements) extensions(node, pose => {
          t = Math.min(t, rectangleSegmentEntry(worldRectangle(node.placement, pose), a, b, radius, yScale));
          return t === 0;
        });
        if (Number.isFinite(t) && (!filter || filter(node.selectionId))) hits.push({t, id: node.selectionId});
      }
      const added = [];
      for (const {id} of hits.sort((a, b) => a.t - b.t)) {
        if (!visited.has(id)) { visited.add(id); added.push(id); }
      }
      return added;
    },
  };
}
