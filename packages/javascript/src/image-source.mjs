export function isImageSource(value) {
  return typeof value === 'string' && /^(?:https?:\/\/|\/|data:image\/|blob:)/i.test(value);
}
