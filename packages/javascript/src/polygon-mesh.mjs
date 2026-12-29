import {ShapeUtils, Vector2} from 'three';

// Reuse the ordered stroke batch. A triangle occupies one quad with a
// degenerate second triangle. Earcut works on open rings in local units.
export function appendPolygonFill(quads, rings) {
  const contours = rings.map(ring => ring.slice(0, -1).map(([x, y]) => new Vector2(x, y)));
  const faces = ShapeUtils.triangulateShape(contours[0], contours.slice(1));
  const vertices = contours.flat();
  for (const [a, b, c] of faces) {
    const p = vertices[a], q = vertices[b], r = vertices[c];
    quads.push(p.x, p.y, q.x, q.y, r.x, r.y, r.x, r.y);
  }
}
