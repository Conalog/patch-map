const corners = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];
const nonnegative = value => Number.isFinite(value) && value >= 0;
const hexWithAlpha = /^#(?:[0-9a-f]{4}|[0-9a-f]{8})$/i;

export function isRectangleRadius(value) {
  return nonnegative(value) || (value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === corners.length &&
    corners.every(key => Object.hasOwn(value, key) && nonnegative(value[key])));
}

export function applyRectangleFill(style, color) {
  style.fillOpacity = 1;
  if (typeof color !== 'string') {
    style.color.set(color);
    return;
  }
  if (color.toLowerCase() === 'transparent') {
    style.fillOpacity = 0;
    style.color.set(0x000000);
    return;
  }
  // Three.Color does not preserve the alpha channel of hex colors.
  if ((color.length === 5 || color.length === 9) && hexWithAlpha.test(color)) {
    const rgb = color.slice(0, color.length === 5 ? 4 : 7);
    const alpha = color.slice(rgb.length);
    style.fillOpacity = Number.parseInt(alpha.length === 1 ? alpha.repeat(2) : alpha, 16) / 255;
    style.color.set(rgb);
    return;
  }
  style.color.set(color);
}
