import {transformPoint} from './structure.mjs';

export function viewBounds(sequence, objects, relations) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  function include(x, y) {
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  function includeObject(object) {
    if (!object || object.placement === null) return;
    for (const u of [0, object.width]) for (const v of [0, object.height]) {
      const point = transformPoint(object,u,v);
      include(point.x, point.y);
    }
  }
  for (const entry of sequence) {
    if (entry.type === 'object') includeObject(objects.get(entry.id));
    else if (entry.type === 'decoration') {
      for (const [x,y] of entry.style.points) include(x,y);
    } else {
      for (const link of relations.get(entry.id).links) {
        const a = objects.get(link.source), b = objects.get(link.target);
        if (!a || !b || a.placement === null || b.placement === null) continue;
        for (const object of [a,b]) {
          const p = transformPoint(object,object.width/2,object.height/2);
          include(p.x,p.y);
        }
      }
    }
  }
  return left === Infinity ? null : {left,top,right,bottom};
}
