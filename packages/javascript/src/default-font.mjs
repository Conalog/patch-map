const family = 'PatchMap Fira Code';
const loadedFonts = new WeakMap();
const supportedTextWeights = new Set([300, 400, 500, 600, 700]);

export const defaultTextWeight = 600;

export function isTextWeight(weight) {
  return supportedTextWeights.has(weight);
}

export function textFont(weight) {
  return `${weight} 64px "${family}", sans-serif`;
}

export const defaultTextFont = textFont(defaultTextWeight);

export function loadDefaultFont(document) {
  let ready = loadedFonts.get(document);
  if (!ready) {
    ready = import('./default-font-source.mjs')
      .then(({loadFontBytes}) => loadFontBytes())
      .then(bytes => new FontFace(family, bytes, {weight: '300 700'}).load())
      .then(face => { document.fonts.add(face); })
      .catch(error => {
        loadedFonts.delete(document);
        throw error;
      });
    loadedFonts.set(document, ready);
  }
  return ready;
}
