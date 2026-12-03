export async function loadFontBytes() {
  const url = new URL('../../../shared/assets/fonts/FiraCode-VF.woff2', import.meta.url);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`PATCHMAP_DEFAULT_FONT_HTTP_${response.status}`);
  return response.arrayBuffer();
}
