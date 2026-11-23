// Element projection is shared by drawing and the owner's extended hit area.
// Coordinates stay in the object's pre-rotation local frame until publication.
// Fractions of the space left after sizing. "none" starts at the owner origin.
export const frameAnchors = Object.freeze({
  center: [.5, .5], top: [.5, 0], bottom: [.5, 1],
  left: [0, .5], right: [1, .5],
  'left-top': [0, 0], 'right-top': [1, 0], 'left-bottom': [0, 1], 'right-bottom': [1, 1],
  none: [0, 0],
});
export function projectElement(object, definition, rectangle) {
  const scaleX = object.scaleX ?? 1;
  const scaleY = object.scaleY ?? 1;
  const radians = (object.angle ?? 0) * Math.PI / 180;
  const x = rectangle.x + rectangle.width / 2;
  const y = rectangle.y + rectangle.height / 2;
  if (definition.orientation !== 'readable') {
    return {x: x * scaleX, y: y * scaleY, angle: 0,
      width: rectangle.width * scaleX, height: rectangle.height * scaleY};
  }

  // Keep the x axis in the readable half-plane and remove reflected handedness.
  // The vertical-axis tie matches alpha.12's readable rectangle projection.
  const axisX = Math.cos(radians) * Math.sign(scaleX);
  const axisY = Math.sin(radians) * Math.sign(scaleX);
  const halfTurn = axisX < -1e-7 || (Math.abs(axisX) <= 1e-7 && axisY >= 0);
  const direction = Math.sign(scaleX) * (halfTurn ? -1 : 1);
  let centerX = x * scaleX;
  let centerY = y * scaleY;
  if (definition.kind === 'rect' && definition.frame?.heightFraction !== undefined) {
    // Readable bars keep their bottom placement around the owner center.
    // Text and images retain the authored center, including asymmetric offsets.
    centerX = object.width * scaleX / 2 + (x - object.width / 2) * Math.abs(scaleX) * direction;
    centerY = object.height * scaleY / 2 + (y - object.height / 2) * Math.abs(scaleY) * direction;
  }
  return {x: centerX, y: centerY, angle: direction < 0 ? Math.PI : 0,
    width: rectangle.width * Math.abs(scaleX), height: rectangle.height * Math.abs(scaleY)};
}

export function containsElement(object, definition, rectangle, x, y) {
  const projection = projectElement(object, definition, rectangle);
  return containsProjection(object, projection, x, y);
}

export function containsProjection(object, projection, x, y) {
  const radians = (object.angle ?? 0) * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const centerX = object.x + projection.x * cosine - projection.y * sine;
  const centerY = object.y + projection.x * sine + projection.y * cosine;
  const angle = radians + projection.angle;
  const localX = (x - centerX) * Math.cos(angle) + (y - centerY) * Math.sin(angle);
  const localY = -(x - centerX) * Math.sin(angle) + (y - centerY) * Math.cos(angle);
  return Math.abs(localX) <= Math.abs(projection.width) / 2 &&
    Math.abs(localY) <= Math.abs(projection.height) / 2;
}

export function resolve(value, inputs) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, 'input')) return value;
  return Object.hasOwn(inputs, value.input) ? inputs[value.input] : undefined;
}

export function bindingFallback(value) {
  return value?.input === undefined ? value : value.fallback;
}

export function autoFrameAxis(value, outerSize) {
  return value === 'auto' || (value === undefined && outerSize === undefined);
}

export function layout(frame = {}, object, inputs = {}, intrinsic) {
  const raw = frame.inset ?? 0;
  const inset = typeof raw === 'number' ? {top: raw, right: raw, bottom: raw, left: raw} : raw;
  const left = inset.left ?? 0, top = inset.top ?? 0;
  const contentWidth = object.width === undefined ? undefined
    : Math.max(0, object.width - left - (inset.right ?? 0));
  const contentHeight = object.height === undefined ? undefined
    : Math.max(0, object.height - top - (inset.bottom ?? 0));
  const size = (value, total) => {
    if (value === undefined) return total;
    if (value === 'auto') return undefined;
    return typeof value === 'string' && value.endsWith('%') ? parseFloat(value) / 100 * total : value;
  };
  let width = size(frame.width, contentWidth);
  const fullHeight = size(frame.height, contentHeight);
  const value = resolve(frame.heightFraction, inputs);
  const fraction = frame.heightFraction === undefined ? 1
    : Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  let height = fullHeight === undefined ? undefined : fullHeight * fraction;
  if (intrinsic && (width === undefined || height === undefined)) {
    ({width, height} = intrinsic(width, height, fraction));
  }
  const anchor = frame.anchor ?? 'center';
  const [alignX, alignY] = frameAnchors[anchor];
  const x = anchor === 'none' ? 0 : left + (contentWidth === undefined ? 0 : (contentWidth - width) * alignX);
  const y = anchor === 'none' ? 0 : top + (contentHeight === undefined ? 0 : (contentHeight - height) * alignY);
  return {x: x + (frame.x ?? 0), y: y + (frame.y ?? 0), width, height};
}
