import {frameAnchors} from './element-geometry.mjs';

export function blueprintRotation(attrs = {}) {
  return attrs.angle ?? (attrs.rotation ?? 0) * 180 / Math.PI;
}

export function hasBlueprintScale(attrs) {
  return (attrs?.scaleX ?? 1) !== 1 || (attrs?.scaleY ?? 1) !== 1;
}

// Pixi sizes bars and icons in the padded box, then applies margin only to anchored
// edges. Text also uses all margins for fitting, but still centers on the padded box.
export function blueprintFrame(type, placement, padding, margin, attrs = {}) {
  const anchor = placement ?? (type === 'bar' ? 'bottom' : 'center');
  if (!Object.hasOwn(frameAnchors, anchor)) throw new Error(`Unsupported blueprint placement: ${anchor}`);
  const [ax, ay] = frameAnchors[anchor];
  let x = attrs.x ?? 0, y = attrs.y ?? 0;
  if (type === 'background') return {inset: 0, x, y};
  if (type === 'text') {
    const inset = {
      left: padding.left + margin.left, right: padding.right + margin.right,
      top: padding.top + margin.top, bottom: padding.bottom + margin.bottom,
    };
    if (ax === .5) x += (margin.right - margin.left) / 2;
    if (ay === .5) y += (margin.bottom - margin.top) / 2;
    return {inset, anchor, x, y};
  }
  if (anchor !== 'none') {
    x += ax === 0 ? margin.left : ax === 1 ? -margin.right : 0;
    y += ay === 0 ? margin.top : ay === 1 ? -margin.bottom : 0;
  }
  return {inset: padding, anchor, x, y};
}
