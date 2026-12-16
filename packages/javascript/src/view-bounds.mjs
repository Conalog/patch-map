import {finite, transformPoint} from './structure.mjs';
import {projectElement} from './element-geometry.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Uses the core's live tables: placement and visibility changes need no second
// geometry state. Only non-object scene lookups need a lazily built index.
export function createViewBounds({sequence, objects, graph, bindings, isVisible, selectedRef, duplicates, view, contentFrames}) {
  let entries;
  function sceneEntry(id) {
    entries ??= new Map(sequence.map(entry => [entry.id, entry]));
    return entries.get(id);
  }
  function represented(id) {
    return objects.has(id) && bindings.has(id) && objects.get(id).placement !== null;
  }
  function visibleObject(id) {
    const copies = duplicates?.get(id);
    if (copies) return copies.some(key => represented(key) && isVisible(key, bindings.get(key)));
    return represented(id) && isVisible(id, bindings.get(id));
  }
  function kind(id) {
    if (graph.grids.has(id)) return 'grid';
    if (graph.relations.has(id)) return 'connection';
    const object = graph.objects.get(id);
    return object ? (object.group === undefined ? 'object' : 'cell') : 'decoration';
  }

  return {
    invalidate() { entries = undefined; },
    measure(options = {}, angle = 0) {
      if (!record(options)) throw new Error('INVALID_VIEW_BOUNDS_OPTIONS');
      if (options.filter !== undefined && typeof options.filter !== 'function') throw new Error('INVALID_CAMERA_FILTER');
      finite(angle, 'angle');
      let targets;
      if (options.targets !== undefined) {
        const input = Array.isArray(options.targets) ? options.targets : [options.targets];
        targets = Array.from(input, target => {
          const id = typeof target === 'string' ? target : record(target) ? target.id : undefined;
          if (typeof id !== 'string' || !id) throw new Error('INVALID_CAMERA_TARGET');
          return id;
        });
      }
      const radians = (angle % 360) * Math.PI / 180;
      const cosine = Math.cos(radians), sine = Math.sin(radians);
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      function include(x, y) {
        const rotatedX = x * cosine - y * sine;
        const rotatedY = x * sine + y * cosine;
        left = Math.min(left, rotatedX); right = Math.max(right, rotatedX);
        top = Math.min(top, rotatedY); bottom = Math.max(bottom, rotatedY);
      }
      function includeObject(object) {
        if (!object || object.placement === null) return;
        const binding = bindings.get(object.id);
        const frames = binding && contentFrames?.(object, binding);
        if ((object.width !== undefined && object.height !== undefined) || !frames?.length) {
          for (const u of [0, object.width ?? 0]) for (const v of [0, object.height ?? 0]) {
            const point = transformPoint(object, u, v);
            include(point.x, point.y);
          }
        }
        if (frames) for (const {element, rectangle} of frames) {
          const pose = projectElement(object, element, rectangle);
          // A half-turn keeps the same four corners.
          for (const u of [-pose.width / 2, pose.width / 2]) for (const v of [-pose.height / 2, pose.height / 2]) {
            const point = transformPoint(object, pose.x + u, pose.y + v);
            include(point.x, point.y);
          }
        }
      }
      function includeOccurrences(id, representedOnly = false) {
        const copies = duplicates?.get(id);
        if (!copies) {
          if (!representedOnly || represented(id)) includeObject(objects.get(id));
          return;
        }
        for (const key of copies) {
          if (!representedOnly || represented(key)) includeObject(objects.get(key));
        }
      }
      function matches(id, candidateKind, visible) {
        if (!options.filter) return true;
        const result = options.filter({id, kind: candidateKind, visible});
        if (result && typeof result.then === 'function') throw new Error('SYNC_CAMERA_FILTER_REQUIRED');
        return !!result;
      }
      function includeLine(entry) {
        for (const [x, y] of entry.style.points) include(x, y);
      }
      function includeRelationLine(entry) {
        const relation = graph.relations.get(entry.id);
        if (!relation) return;
        for (const link of relation.links) {
          const a = objects.get(link.source), b = objects.get(link.target);
          if (!a || !b || a.placement === null || b.placement === null) continue;
          for (const object of [a, b]) {
            const point = transformPoint(object, (object.width ?? 0) / 2, (object.height ?? 0) / 2);
            include(point.x, point.y);
          }
        }
      }

      if (targets === undefined) {
        // Preserve the existing whole-scene extent, including hidden entries,
        // independent decorations and the actual (placed) relation segments.
        const visited = options.filter ? new Set() : undefined;
        for (const entry of sequence) {
          if (!options.filter) {
            if (entry.type === 'object') includeObject(objects.get(entry.id));
            else if (entry.type === 'decoration') includeLine(entry);
            else includeRelationLine(entry);
            continue;
          }
          // Generated tree edges connect node boxes; they have no logical ID for a host filter.
          if (view === 'treeView' && entry.type === 'decoration') continue;
          if (entry.type === 'relation' && !graph.relations.has(entry.id)) continue;
          const id = selectedRef(entry.id);
          if (visited.has(id)) continue;
          visited.add(id);
          if (entry.type === 'object') {
            if (matches(id, kind(id), visibleObject(id))) includeOccurrences(id);
          } else if (matches(id, entry.type === 'relation' ? 'connection' : 'decoration', entry.style.visible !== false)) {
            if (entry.type === 'decoration') includeLine(entry);
            else includeRelationLine(entry);
          }
        }
      } else {
        const visited = new Set();
        for (const id of targets) {
          if (visited.has(id) || selectedRef(id) !== id) continue;
          visited.add(id);
          const candidateKind = kind(id);
          if (candidateKind === 'grid' && !(view === 'treeView' && represented(id))) {
            const members = graph.grids.get(id).members;
            if (!matches(id, candidateKind, options.filter ? members.some(visibleObject) : false)) continue;
            for (const member of members) includeOccurrences(member, true);
          } else if (candidateKind === 'connection' && view !== 'treeView') {
            const entry = options.filter ? sceneEntry(id) : undefined;
            if (!matches(id, candidateKind, entry !== undefined && entry.style.visible !== false)) continue;
            const endpoints = new Set();
            for (const link of graph.relations.get(id).links) {
              endpoints.add(link.source); endpoints.add(link.target);
            }
            for (const endpoint of endpoints) includeObject(objects.get(endpoint));
          } else if (objects.has(id)) {
            if (view === 'treeView' && !represented(id)) continue;
            if (matches(id, candidateKind, options.filter ? visibleObject(id) : false)) includeOccurrences(id);
          } else if (candidateKind === 'decoration' && view !== 'treeView') {
            const entry = sceneEntry(id);
            if (entry?.type === 'decoration' && matches(id, candidateKind, entry.style.visible !== false)) includeLine(entry);
          }
        }
      }
      return left === Infinity ? null : {left, top, right, bottom};
    },
    dispose() { entries?.clear(); entries = undefined; },
  };
}
