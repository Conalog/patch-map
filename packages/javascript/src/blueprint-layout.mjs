// The renderer's local coordinates are design pixels. Only this boundary
// converts authored metres. Camera offsets, percentages and angles never scale.
import {frameAnchors} from './element-geometry.mjs';
import {transformPoint} from './structure.mjs';
export const scale = 40;
const lengths = new Set([
  'x',
  'y',
  'width',
  'height',
  'inset',
  'top',
  'right',
  'bottom',
  'left',
  'topLeft',
  'topRight',
  'bottomRight',
  'bottomLeft',
  'radius',
  'lineHeight',
  'letterSpacing',
  'size',
  'min',
  'max',
]);
const nested = new Set([
  'elements',
  'overrides',
  'frame',
  'font',
  'inset',
  'size',
  'border',
  'radius',
  'cellOverrides',
  'children',
  'style',
  'update',
  'add',
  'cellBounds',
  'gap',
]);
export function artwork(value, factor = scale) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => artwork(item, factor));
  const result = {};
  for (const key of Object.keys(value)) {
    const v = value[key];
    if (key === 'box') {
      result.box = {...v};
      continue;
    }
    if (key === 'heightFraction' && factor === scale) {
      if (v != null && (!Number.isFinite(v) || v < 0 || v > 1)) throw Error('INVALID_HEIGHT_FRACTION');
      continue;
    }
    if (key === 'frame' && v && Object.hasOwn(v, 'heightFraction')) {
      if (factor === scale) throw Error('RECT_HEIGHT_FRACTION_REQUIRED');
      const {heightFraction, ...frame} = v;
      result.heightFraction = heightFraction;
      if (Object.keys(frame).length) result.frame = artwork(frame, factor);
      continue;
    }
    result[key] =
      typeof v === 'number' && lengths.has(key)
        ? factor === scale
          ? v * scale
          : v / scale
        : nested.has(key)
          ? artwork(v, factor)
          : v;
  }
  if (factor === scale && Object.hasOwn(value, 'heightFraction')) {
    result.frame = {...result.frame, heightFraction: value.heightFraction};
  }
  return result;
}
export const authored = (value) => artwork(value, 1 / scale);
export function pointOrigin(position, bounds, anchor) {
  const a = frameAnchors[anchor];
  if (!Array.isArray(a)) throw Error('INVALID_POINT_ANCHOR');
  return transformPoint(position, -a[0] * (bounds?.width ?? 0), -a[1] * (bounds?.height ?? 0));
}
export function pointPosition(position, bounds, anchor) {
  const [x, y] = frameAnchors[anchor];
  return transformPoint(position, x * (bounds?.width ?? 0), y * (bounds?.height ?? 0));
}
export function layoutOf(row) {
  if (!row?.placement) return;
  const {placement, pointAnchor} = row;
  const bounds =
    row.kind === 'grid'
      ? {
          width: row.columns * row.cellBounds.width + (row.columns - 1) * (row.gap?.x ?? 0),
          height: row.rows * row.cellBounds.height + (row.rows - 1) * (row.gap?.y ?? 0),
        }
      : row.bounds;
  const pos = pointAnchor ? pointPosition(placement, bounds, pointAnchor) : placement;
  return authored({
    x: pos.x,
    y: pos.y,
    angle: placement.angle ?? 0,
    ...bounds,
    ...(pointAnchor && {anchor: pointAnchor}),
  });
}
export function layoutPatch(row, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !row?.placement || row.kind === 'cell')
    throw Error('LAYOUT_REQUIRED');
  const allowed = ['x', 'y', 'angle'];
  if (row.kind === 'object') allowed.push('width', 'height');
  if (row.pointAnchor) allowed.push('anchor');
  for (const [key, value] of Object.entries(patch)) {
    if (
      !allowed.includes(key) ||
      (key === 'anchor'
        ? !Object.hasOwn(frameAnchors, value)
        : !Number.isFinite(value) || (['width', 'height'].includes(key) && value <= 0))
    )
      throw Error('INVALID_LAYOUT:' + key);
  }
  const {x, y, angle, width, height, anchor} = artwork(patch);
  const bounds = {...row.bounds, ...(width !== undefined && {width}), ...(height !== undefined && {height})};
  const old = row.placement;
  const next = {angle: angle ?? old.angle ?? 0};
  if (row.pointAnchor) {
    const p = pointPosition(old, row.bounds, row.pointAnchor);
    Object.assign(next, pointOrigin({x: x ?? p.x, y: y ?? p.y, angle: next.angle}, bounds, anchor ?? row.pointAnchor));
  } else {
    const w = bounds.width ?? row.columns * row.cellBounds.width + (row.columns - 1) * (row.gap?.x ?? 0);
    const h = bounds.height ?? row.rows * row.cellBounds.height + (row.rows - 1) * (row.gap?.y ?? 0);
    const center = transformPoint(old, w / 2, h / 2);
    const origin = angle === undefined ? old : transformPoint({...center, angle}, -w / 2, -h / 2);
    next.x = x ?? origin.x;
    next.y = y ?? origin.y;
  }
  return {
    placement: next,
    ...((width !== undefined || height !== undefined) && {bounds}),
    ...(anchor && {pointAnchor: anchor}),
  };
}
