export async function prepareReferenceFont(page) {
  await page.evaluate(async () => {
    const family = 'Fira Code Reference';
    if ([...document.fonts].some(face => face.family === family)) return;
    const face = new FontFace(family, 'url(/shared/assets/fonts/FiraCode-VF.woff2)', {weight: '300 700'});
    document.fonts.add(await face.load());
  });
}
