import assert from 'node:assert/strict';

export async function verifyOffscreenRetention(page) {
  const result = await page.evaluate(async () => {
    const {WebGPURenderer} = await import('three/webgpu');
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const render = WebGPURenderer.prototype.render;
    let submittedScene;
    WebGPURenderer.prototype.render = function (scene, camera) {
      const result = render.call(this, scene, camera);
      submittedScene = scene;
      return result;
    };
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;width:150px;height:80px';
    document.body.append(host);
    let viewer;
    let logical;
    function submittedLabelTextures() {
      const textures = new Set();
      for (const child of submittedScene.children) {
        child.material.colorNode?.traverse(node => {
          if (node.isTextureNode && node.value?.isCanvasTexture) textures.add(node.value);
        });
      }
      return textures;
    }
    async function afterFrame() {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
    try {
      viewer = createDiagnosticViewer(host, {
        backend: window.patchmapBackend, pixelRatio: 1,
        document: {schemaVersion: 1, structure: ['a', 'b'].map((id, i) =>
          ({kind: 'object', id, placement: {x: i * 50, y: 0}, bounds: {width: 40, height: 40}})),
        appearance: {definitions: {label: {elements: [{id: 'title', kind: 'text', text: ''}]}},
          layoutView: {scene: ['a', 'b'].map(ref => ({ref, definition: 'label'}))}}},
        initialCamera: {pan: {x: 20, y: 20}, zoom: 1},
        onFrame(frame) { logical = frame.logical; },
      });
      viewer.objects.updateMany(['a', 'b'].map(objectId => ({objectId, elements:[{id:"title",text:'shared'}]})));
      let timer;
      try {
        await Promise.race([viewer.ready,new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(new Error('Offscreen startup timed out: '+JSON.stringify(viewer.diagnostics.stats))),10000);
        })]);
      } finally { clearTimeout(timer); }

      const textures = submittedLabelTextures();
      const [texture] = textures;
      let releases = 0;
      texture.addEventListener('dispose', () => releases++);
      viewer.objects.update('a', {visible: false});
      await afterFrame();
      const stillShared = releases === 0 && submittedLabelTextures().has(texture);
      viewer.diagnostics.setCamera({animation: false, pan: {x: 2000, y: 2000}, zoom: 1});
      await afterFrame();
      const retained = submittedLabelTextures().has(texture);
      const before = viewer.diagnostics.stats.frames;
      for (let i = 0; i < 1000; i++) {
        viewer.objects.updateMany([{objectId: 'b', elements:[{id:"title",text:String(i)}]}]);
      }
      const revision = viewer.diagnostics.core.revision;
      await afterFrame();
      const idleFrames = viewer.diagnostics.stats.frames - before;
      viewer.diagnostics.setCamera({animation: false, pan: {x: 20, y: 20}, zoom: 1});
      await afterFrame();
      const label = viewer.diagnostics.snapshot().objects.find(o => o.id === 'b').elements[0];
      return {initialTextures: textures.size, stillShared, releases, retained, idleFrames,
        queued: logical.length, latestRevision: logical.at(-1)?.[1] === revision,
        restored: label.visible && label.text === '999'};
    } finally {
      viewer?.dispose();
      host.remove();
      WebGPURenderer.prototype.render = render;
    }
  });
  assert.deepEqual(result, {initialTextures: 1, stillShared: true, releases: 1, retained: false,
    idleFrames: 0, queued: 1, latestRevision: true, restored: true});
  return result;
}
