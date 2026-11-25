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
    const update = (label, fill) => viewer.objects.updateMany(ids.map(objectId => ({objectId, elements:[{id:"text",text:label,fill:fill}]})));
    try {
      viewer = createDiagnosticViewer(host, {
        backend: window.patchmapBackend, pixelRatio: 1, onFrame: f => { pending = f.pending; },
        document: {schemaVersion: 1, structure: ids.map(id => ({kind: 'object', id, placement: {x: 0, y: 0}, bounds: {width: 420, height: 100}})),
        appearance: {definitions: {panel: {elements: [
          {id: 'text', kind: 'text', font: {size: 'contain'}, text: "", fill: '#10243b'},
        ]}}, layoutView: {scene: ids.map(ref => ({ref, definition: 'panel'}))}}},
        initialCamera: {pan: {x: 20, y: 20}, zoom: 1},
      });
      const camera = zoom => viewer.diagnostics.setCamera({animation: false, zoom, pan: {x: 10, y: 10}});
      camera(.4);
      // Keep glyphs small enough to avoid the independent magnification fallback.
      update('1234567890\nW', '#254b72');
      await viewer.ready;
      const start = stats();
      const size = [pageTexture?.image.width, pageTexture?.image.height];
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
          elements:[{id:"text",text:i % 3 === 0 ? '1234567890\nW' : '한국어'}]}))));
        await settle(() => update('1234567890\nW', '#254b72'));
        meshCounts.push(drawing.children.length);
      }
      viewer.dispose();
      return {start, size, newValue, hidden, warm, atLimit, tooLong, ordinary, back,
        disposed: stats(), meshCounts, released, cleared: pageTexture?.image?.width === 0 || pageTexture?.image === null};
    } finally {
      viewer?.dispose();
      host.remove();
      WebGPURenderer.prototype.render = render;
    }
  });
  assert.deepEqual(result.size, [512, 512]);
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
