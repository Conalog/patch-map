import assert from 'node:assert/strict';

export async function verifyElementOpacity(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    const width = 500, height = 72;
    host.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px`;
    const svg = color => ({source: 'data:image/svg+xml,' + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20"><rect width="20" height="20" fill="${color}" fill-opacity=".5"/></svg>`)});
    const colors = {shared: svg('#702020'), single: svg('#207020')};
    const canvasText = {kind: 'text', text: 'MM', fill: 'rgba(112, 32, 32, .5)', font: {size: 24}};
    const entries = [
      {id: 'rect', kind: 'rect', fill: '#702020'},
      {id: 'shared1', kind: 'image', asset: 'shared'},
      {id: 'shared2', kind: 'image', asset: 'shared'},
      {id: 'single', kind: 'image', asset: 'single'},
      {id: 'glyphs', kind: 'text', text: '88', fill: '#70202080', font: {size: 24}},
      {...canvasText, id: 'canvas1'},
      {...canvasText, id: 'canvas2'},
      {...canvasText, id: 'canvas3'},
      {...canvasText, id: 'canvasAlias', text: 'WW'},
    ];
    const elements = entries.map((entry, index) => ({...entry, alpha: 1,
      frame: {width: 50, height: 56, x: index * 55 + 2, anchor: 'none'}}));
    const documentInput = {schemaVersion: 1,
      structure: [
        {id: 'owner', kind: 'object', placement: {x: 0, y: 0}, bounds: {width, height: 56}},
        {id: 'line', kind: 'polyline', points: [[4, 65], [496, 65]]},
      ],
      appearance: {assets: colors, layoutView: {scene: [
        {ref: 'owner', elements},
        {ref: 'line', kind: 'line', width: 6, color: '#000', alpha: .5},
      ]}}};
    const viewer = createDiagnosticViewer(host, {document: documentInput, backend: window.patchmapBackend,
      capture: true, pixelRatio: 1, initialCamera: {pan: {x: 0, y: 0}, zoom: 1}});
    const reader = document.createElement('canvas');
    reader.width = width;
    reader.height = height;
    const context = reader.getContext('2d', {willReadFrequently: true});
    function pixels() {
      context.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
      return context.getImageData(0, 0, width, height).data;
    }
    async function update(alpha) {
      const before = viewer.diagnostics.stats.frames;
      viewer.objects.update('owner', {elements: entries.map(({id})=>({id,alpha}))});
      const deadline = performance.now() + 10000;
      while (viewer.diagnostics.stats.frames === before) {
        if (performance.now() > deadline) throw Error('Element opacity update did not submit');
        await new Promise(requestAnimationFrame);
      }
      return pixels();
    }
    try {
      await viewer.ready;
      const deadline = performance.now() + 10000;
      while (!viewer.diagnostics.snapshot().assets.every(asset => asset.ready)) {
        if (performance.now() > deadline) throw Error('Element opacity assets did not load');
        await new Promise(requestAnimationFrame);
      }
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const full = pixels(), clear = full.slice(0, 3);
      const stats = viewer.diagnostics.stats;
      const {glyphLabels, textUploads} = stats;
      const half = await update(.5), hidden = await update(0), restored = await update(null);
      const checks = elements.map(({id}, index) => {
        const deltas = {id, ink: 0, half: 0, hidden: 0, restored: 0};
        for (let y = 0; y < 56; y++) for (let x = index * 55 + 2; x < index * 55 + 52; x++) {
          const p = (y * width + x) * 4;
          for (let c = 0; c < 3; c++) {
            deltas.ink = Math.max(deltas.ink, Math.abs(full[p+c] - clear[c]));
            deltas.half = Math.max(deltas.half, Math.abs(half[p+c] - (full[p+c] + clear[c]) / 2));
            deltas.hidden = Math.max(deltas.hidden, Math.abs(hidden[p+c] - clear[c]));
            deltas.restored = Math.max(deltas.restored, Math.abs(restored[p+c] - full[p+c]));
          }
        }
        return deltas;
      });
      const line = Array.from(full.slice((65 * width + 40) * 4, (65 * width + 40) * 4 + 3));
      return {checks, line, clear: Array.from(clear), glyphLabels, newUploads: stats.textUploads - textUploads};
    } finally { viewer.dispose(); host.remove(); }
  });
  assert.equal(result.glyphLabels, 1);
  assert.equal(result.newUploads, 0);
  assert.ok(result.line.every((value, index) => Math.abs(value - result.clear[index] / 2) <= 2));
  for (const entry of result.checks) {
    assert.ok(entry.ink > 20 && entry.half <= 2 && entry.hidden <= 2 && entry.restored <= 2, JSON.stringify(entry));
  }
  return result;
}
