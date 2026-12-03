// Canvas coordinates use CSS-sized viewport units and a downward-positive y axis.
export function screenToWorld(view, x, y) {
  const dx = (x - view.x) / view.zoom, dy = (y - view.y) / view.zoom;
  if (!view.angle) return {x: dx, y: dy};
  return {x: view.cos * dx + view.sin * dy, y: view.cos * dy - view.sin * dx};
}

export function labelWindow(view) {
  const {width, height, zoom, x, y, cos, sin} = view;
  if (!view.angle) return {left: -x / zoom, right: (width - x) / zoom, top: -y / zoom, bottom: (height - y) / zoom};
  const center = screenToWorld(view, width / 2, height / 2);
  const halfWidth = width / (2 * zoom), halfHeight = height / (2 * zoom);
  const ac = Math.abs(cos), as = Math.abs(sin);
  const dx = ac * halfWidth + as * halfHeight, dy = as * halfWidth + ac * halfHeight;
  return {left: center.x - dx, right: center.x + dx, top: center.y - dy, bottom: center.y + dy,
    center, halfWidth, halfHeight, cos, sin, ac, as};
}

export function intersectsLabelWindow(box, window) {
  if (!window || !box || box.right <= box.left || box.bottom <= box.top ||
      box.right <= window.left || box.left >= window.right ||
      box.bottom <= window.top || box.top >= window.bottom) return false;
  if (!window.center) return true;
  // The first test used the world axes. Test the other two (viewport) axes for a rotated window.
  const hx = (box.right - box.left) / 2, hy = (box.bottom - box.top) / 2;
  const dx = box.left + hx - window.center.x, dy = box.top + hy - window.center.y;
  return Math.abs(window.cos * dx - window.sin * dy) < window.halfWidth + window.ac * hx + window.as * hy &&
    Math.abs(window.sin * dx + window.cos * dy) < window.halfHeight + window.as * hx + window.ac * hy;
}
