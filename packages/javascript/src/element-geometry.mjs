import {transformPoint} from './structure.mjs';

// Diagram projection is shared by drawing, bounds and the owner's extended hit area.
// Coordinates stay in the object's pre-rotation local frame until publication.
// Fractions of the space left after sizing. "none" starts at the owner origin.
export const frameAnchors = Object.freeze({
  center: [.5, .5], top: [.5, 0], bottom: [.5, 1],
  left: [0, .5], right: [1, .5],
  'left-top': [0, 0], 'right-top': [1, 0], 'left-bottom': [0, 1], 'right-bottom': [1, 1],
  none: [0, 0],
});

export function connectionEndpoint(object) {
  const [x, y] = frameAnchors[object.pointAnchor ?? 'center'];
  return transformPoint(object, (object.width ?? 0) * x, (object.height ?? 0) * y);
}

export function rectangleBorderOutset(view, object, element, rect) {
  const {border} = element;
  if (!border?.width || border.align === 'inside') return 0;
  if (border.align === 'center') return border.width / 2;
  // Full-cell frames share the cell boundary. Partial and animated fills stay inside.
  return view === 'layoutView' && object.group !== undefined && element.frame?.heightFraction === undefined &&
    rect.x === 0 && rect.y === 0 && rect.width === object.width && rect.height === object.height
    ? border.width / 2 : 0;
}

export function needsReadableHalfTurn(cosine, sine) {
  // A vertical label has one stable reading direction: -90°.
  return cosine < -1e-7 || (Math.abs(cosine) <= 1e-7 && sine >= 0);
}

export function projectElement(object, definition, rectangle) {
  const x = rectangle.x + rectangle.width / 2;
  const y = rectangle.y + rectangle.height / 2;
  const {width, height} = rectangle;
  if (definition.orientation !== 'readable' || (object.angle ?? 0) === 0) {
    return {x, y, angle: 0, width, height};
  }

  const radians = object.angle * Math.PI / 180;
  const halfTurn = needsReadableHalfTurn(Math.cos(radians), Math.sin(radians));
  if (halfTurn && definition.kind === 'rect') {
    return {x: object.width - x, y: object.height - y, angle: Math.PI, width, height};
  }
  return {x, y, angle: halfTurn ? Math.PI : 0, width, height};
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

export function autoFrameAxis(value, outerSize) {
  return value === 'auto' || (value === undefined && outerSize === undefined);
}

export function layout(frame = {}, object, intrinsic) {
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
  const value = frame.heightFraction;
  const fraction = frame.heightFraction === undefined ? 1
    : Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  let height = fullHeight === undefined ? undefined : fullHeight * fraction;
  if (intrinsic && (width === undefined || height === undefined)) {
    ({width, height} = intrinsic(width, height));
  }
  const anchor = frame.anchor ?? 'center';
  const [alignX, alignY] = frameAnchors[anchor];
  const x = anchor === 'none' ? 0 : left + (contentWidth === undefined ? 0 : (contentWidth - width) * alignX);
  const y = anchor === 'none' ? 0 : top + (contentHeight === undefined ? 0 : (contentHeight - height) * alignY);
  // An unresolved Point axis starts at the anchor. Explicit axes have
  // already been shifted to the box origin by the geometry reader.
  const origin = object.pointAnchor && frameAnchors[object.pointAnchor];
  const dx = origin && object.width === undefined ? width * origin[0] : 0;
  const dy = origin && object.height === undefined ? height * origin[1] : 0;
  return {x: x + (frame.x ?? 0) - dx, y: y + (frame.y ?? 0) - dy, width, height};
}
