import {isBuiltinImage} from './builtin-images.mjs';

export function isImageSource(value) {
  return typeof value === 'string' && /^(?:https?:\/\/|\/|data:image\/|blob:)/i.test(value);
}

export function isImageReference(value, assets) {
  return typeof value === 'string' &&
    (isBuiltinImage(value) || Object.hasOwn(assets, value) || isImageSource(value));
}
