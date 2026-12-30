import assert from 'node:assert/strict';

export async function verifyGlyphResources(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const {WebGPURenderer} = await import('three/webgpu');
    const render = WebGPURenderer.prototype.render;
    let pageTexture;
    let drawing;
    let released = 0;
    WebGPURenderer.prototype.render = function(scene, camera) {
      const value = render.call(this, scene, camera);
      drawing = scene;
      if (!pageTexture) {
        for (const mesh of scene.children) mesh.material.colorNode?.traverse(node => {
          if (!pageTexture && node.isTextureNode && node.value?.userData.glyphAtlas) {
            pageTexture = node.value;
            pageTexture.addEventListener('dispose', () => released++);
          }
        });
      }
      return value;
    };
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;top:0;left:0;width:480px;height:150px';
    const ids = Array.from({length: 100}, (_, i) => 'label-' + i);
    let viewer;
    let pending;
    const stats = () => {
      const {glyphLabels, glyphInstances, glyphPages, textUploads} = viewer.diagnostics.stats;
      return {glyphLabels, glyphInstances, glyphPages, textUploads};
    };
    async function settle(change) {
      const frame = viewer.diagnostics.stats.frames;
      change();
      const deadline = performance.now() + 10000;
      while (viewer.diagnostics.stats.frames === frame || pending) {
        if (performance.now() > deadline) throw Error('Glyph fixture failed to settle');
        await new Promise(requestAnimationFrame);
      }
    }
    const update = (label, fill) => viewer.objects.updateMany(ids.map(objectId => ({objectId, elements:{update: [{id:"text",text:label,fill:fill}]}})));
    try {
      viewer = createDiagnosticViewer(host, {
        backend: window.patchmapBackend, pixelRatio: 1, onFrame: f => { pending = f.pending; },
        structure: ids.map(id => ({kind: 'object', id, placement: {x: 0, y: 0}, bounds: {width: 420, height: 100}})),
        appearance: {definitions: {tile: {elements: [
          {id: 'text', kind: 'text', font: {size: {min: 1, max: 128}}, text: "", fill: '#10243b'},
        ]}}, layoutView: {scene: ids.map(ref => ({ref, definition: 'tile'}))}},
        initialCamera: {pan: {x: 20, y: 20}, zoom: 1},
      });
      const camera = zoom => viewer.diagnostics.setCamera({animation: false, zoom, pan: {x: 10, y: 10}});
      camera(.4);
      // Keep glyphs small enough to avoid the independent magnification fallback.
      update('1234567890\nW', '#254b72');
      await viewer.ready;
      const start = stats();
      const size = [pageTexture?.image.width, pageTexture?.image.height];
      // Alternating weights must not turn each adjacent pair into a raster upload.
      await settle(() => viewer.objects.updateMany(ids.map((objectId, i) => ({
        objectId, elements: {update: [{id: 'text', font: {weight: i % 2 ? 600 : 400}}]},
      }))));
      const mixed = stats();
      const context = pageTexture.image.getContext('2d');
      const ink = y => {
        const {data} = context.getImageData(0, y, 512, 512);
        let alpha = 0;
        for (let i = 3; i < data.length; i += 4) alpha += data[i];
        return alpha;
      };
      const coverage = [ink(0), ink(512)];
      await settle(() => update('9876543210\nW', '#38539680'));
      const newValue = stats();
      await settle(() => camera(.3));
      const hidden = stats();
      await settle(() => camera(.4));
      const warm = stats();
      // 31 drawn digits plus one newline. 99 complete labels fit in 3072 slots.
      await settle(() => update('123456789012345\n1234567890123456', '#385396'));
      const atLimit = stats();
      await settle(() => update('1234567890123456\n1234567890123456', '#385396'));
      const tooLong = stats();
      await settle(() => update('한국어', '#385396'));
      const ordinary = stats();
      await settle(() => update('1234567890\nW', '#254b72'));
      const back = stats();
      const meshCounts = [];
      for (let cycle = 0; cycle < 3; cycle++) {
        await settle(() => viewer.objects.updateMany(ids.map((objectId, i) => ({objectId,
          elements:{update: [{id:"text",text:i % 3 === 0 ? '1234567890\nW' : '한국어'}]}}))));
        await settle(() => update('1234567890\nW', '#254b72'));
        meshCounts.push(drawing.children.length);
      }
      viewer.dispose();
      return {start, size, mixed, coverage, newValue, hidden, warm, atLimit, tooLong, ordinary, back,
        disposed: stats(), meshCounts, released, cleared: pageTexture?.image?.width === 0 || pageTexture?.image === null};
    } finally {
      viewer?.dispose();
      host.remove();
      WebGPURenderer.prototype.render = render;
    }
  });
  assert.deepEqual(result.size, [512, 1024]);
  assert.deepEqual(result.mixed, result.start);
  assert.ok(result.coverage[0] > 0 && result.coverage[1] > result.coverage[0],
    'the second weight must have its own heavier mask');
  assert.equal(result.start.glyphLabels, 100);
  assert.equal(result.start.glyphInstances, 1100);
  assert.deepEqual(result.newValue, result.start);
  assert.deepEqual(result.hidden, {...result.start, glyphLabels: 0, glyphInstances: 0});
  assert.deepEqual(result.warm, result.start);
  assert.equal(result.atLimit.glyphLabels, 99);
  assert.equal(result.atLimit.glyphInstances, 3069);
  assert.equal(result.atLimit.textUploads, result.warm.textUploads + 1);
  assert.equal(result.tooLong.glyphLabels, 0);
  assert.equal(result.ordinary.glyphLabels, 0);
  assert.equal(result.back.glyphLabels, 100);
  assert.equal(new Set(result.meshCounts).size, 1, 'repeated glyph/Canvas transitions retained new meshes');
  assert.equal(result.disposed.glyphPages, 0);
  assert.equal(result.released, 1);
  assert.equal(result.cleared, true);
  return result;
}
