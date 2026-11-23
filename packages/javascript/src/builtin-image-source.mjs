import {builtinImageName} from './builtin-images.mjs';

// The local server serves the shared sources. The tarball embeds the same bytes.
export function builtinImageSource(reference) {
  const name = builtinImageName(reference);
  return name === undefined ? undefined : `/shared/assets/icons/${name}.svg`;
}
