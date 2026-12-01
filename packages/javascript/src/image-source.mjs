export function isImageSource(value) {
  return typeof value === 'string' && /^(?:https?:\/\/|\/|data:image\/|blob:)/i.test(value);
}

export function isImageReference(value, assets) {
  return typeof value === 'string' &&
    (Object.hasOwn(assets, value) || isImageSource(value));
}

export function isSvgSource(source) {
  if (/^data:/i.test(source)) return /^data:image\/svg\+xml[;,]/i.test(source);
  return /^[^?#]*\.svg(?:[?#]|$)/i.test(source);
}
