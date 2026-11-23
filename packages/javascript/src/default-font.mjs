const family = 'PatchMap Fira Code';
const loadedFonts = new WeakMap();

export const defaultTextFont = `600 64px "${family}", sans-serif`;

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
