import assert from 'node:assert/strict';

// Measure the drawn ink in screen pixels. Frame padding is the only difference
// between rows; no renderer layout or texture-size formula enters the oracle.
export async function verifyWideLabels(page) {
  const {results, stressRaster} = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const widths = [128, 512, 200000, 2048, 2048, 2048, 2048];
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;top:0;left:0;width:220px;height:352px';
    const results = [];
    try {
      for (const {size, fitAlign, anchor, angle, scaleX = 1, pixelRatio, text} of [
        {size: 14, fitAlign: 'center', anchor: .5, angle: 0, pixelRatio: 1, text: '설비명'},
        {size: {min: 8, max: 14}, fitAlign: 'left', anchor: 0, angle: 15, pixelRatio: 2, text: '설비명'},
        {size: 'contain', fitAlign: 'right', anchor: 1, angle: 0, pixelRatio: 1, text: '설비명'},
        {size: 14, fitAlign: 'right', anchor: 1, angle: -12, scaleX: -1, pixelRatio: 1, text: '설비명'},
        {size: 14, fitAlign: 'center', anchor: .5, angle: 0, pixelRatio: 1, text: '123'},
      ]) {
        const radians = angle * Math.PI / 180;
        const structure = widths.map((width, i) => ({id: String(i), kind: 'object', bounds: {width, height: 24},
          placement: {angle, scaleX, x: 110 - scaleX * anchor * width * Math.cos(radians) + 12 * Math.sin(radians),
            y: i * 48 + 24 - scaleX * anchor * width * Math.sin(radians) - 12 * Math.cos(radians)}}));
        const doc = {schemaVersion: 1, structure, appearance: {definitions: {title: {elements: [
          {id: 'label', kind: 'text', text, font: {size}, fitAlign, fill: '#000000'},
        ]}}, layoutView: {scene: structure.map(({id}) => ({ref: id, definition: 'title'}))}}};
        const viewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, document: doc, pixelRatio,
          capture: true, camera: {initial: {center: [110, 176], zoom: 1, rotation: 0}}});
        try {
          await viewer.ready;
          const frame = viewer.diagnostics.frameCanvas;
          const copy = document.createElement('canvas');
          copy.width = frame.width; copy.height = frame.height;
          const ctx = copy.getContext('2d', {willReadFrequently: true});
          ctx.drawImage(frame, 0, 0);
          const background = ctx.getImageData(0, 0, 1, 1).data[0];
          const rows = widths.map((_, i) => {
            const data = ctx.getImageData(0, i * 48 * pixelRatio, frame.width, 48 * pixelRatio).data;
            let count = 0, left = frame.width, right = -1, top = 48 * pixelRatio, bottom = -1;
            for (let p = 0; p < data.length / 4; p++) {
              if (background - data[4 * p] <= 128) continue;
              const x = p % frame.width, y = Math.floor(p / frame.width);
              count++; left = Math.min(left, x); right = Math.max(right, x);
              top = Math.min(top, y); bottom = Math.max(bottom, y);
            }
            return {count, bounds: [left, right, top, bottom]};
          });
          const {glyphLabels, textUploads} = viewer.diagnostics.stats;
          viewer.camera.zoomBy(1.1, {animate: false});
          await new Promise(requestAnimationFrame);
          results.push({text, fitAlign, scaleX, pixelRatio, rows, glyphLabels, textUploads, zoom: viewer.camera.getState().zoom,
            zoomUploads: viewer.diagnostics.stats.textUploads - textUploads});
        } finally { viewer.dispose(); }
      }
      // Sample the Canvas actually used to rasterize dense ink on both axes.
      const longLine = '설'.repeat(400);
      const text = Array(100).fill(longLine).join('\n');
      const doc = {schemaVersion: 1, structure: [{id: 'large', kind: 'object', placement: {x: 0, y: 0},
        bounds: {width: 6000, height: 1800}}], appearance: {layoutView: {scene: [{ref: 'large', definition: {
          elements: [{id: 'title', kind: 'text', text, font: {size: 14}}],
        }}]}}};
      let stressRaster;
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (line, ...args) {
        if (line === longLine) stressRaster = [this.canvas.width, this.canvas.height];
        return fillText.call(this, line, ...args);
      };
      let stressViewer;
      try {
        stressViewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, document: doc,
          camera: {initial: {center: [3000, 900], zoom: 1, rotation: 0}}});
        await stressViewer.ready;
      } finally { CanvasRenderingContext2D.prototype.fillText = fillText; stressViewer?.dispose(); }
      return {results, stressRaster};
    } finally { host.remove(); }
  });
  for (const result of results) {
    const reference = result.rows[0];
    const label = JSON.stringify(result);
    assert.ok(reference.count > 60, label);
    for (const row of result.rows.slice(1)) {
      assert.ok(Math.abs(row.count / reference.count - 1) < .15, label);
      assert.ok(row.bounds.every((v, i) => Math.abs(v - reference.bounds[i]) <= 1), label);
    }
    assert.equal(result.zoomUploads, 0, label);
    assert.equal(result.zoom, 1.1, label);
    if (result.text === '123') assert.equal(result.glyphLabels, result.rows.length, label);
    else assert.equal(result.textUploads, 4, label); // Four distinct frames; the 2048-wide repeated run shares its map.
  }
  assert.ok(stressRaster?.every(side => side > 256 && side <= 4096), JSON.stringify(stressRaster));
  assert.ok(stressRaster[0] * stressRaster[1] <= 1024 ** 2, JSON.stringify(stressRaster));
  return {results, stressRaster};
}
