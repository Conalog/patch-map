import assert from 'node:assert/strict';

export async function verifyRepeatedLabels(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const {WebGPURenderer} = await import('three/webgpu');
    const originalRender = WebGPURenderer.prototype.render;
    const submittedCopies = new WeakMap();
    WebGPURenderer.prototype.render = function(scene, camera) {
      const result = originalRender.call(this, scene, camera);
      const repeats = [];
      for (const {visible, geometry} of scene.children) {
        const shape = visible && geometry.getAttribute('rectShape');
        const bounds = shape && geometry.getAttribute('rectBounds');
        for (let i = 0; shape && i < geometry.instanceCount; i++) {
          if (shape.getW(i) < 0 && bounds.getZ(i) > 0) repeats.push(shape.getZ(i) > 0);
        }
      }
      submittedCopies.set(this.domElement, repeats);
      return result;
    };
    const units = [];
    const width = 450, height = 275;
    const structure = ['a', 'ab', 'b', 'bc', 'c'].map(id => ({
      id, kind: 'object', placement: {x: 0, y: 0}, bounds: {width: 60, height: 32},
    }));
    const text = {id: 'ink', kind: 'text', text: '123123', font: {size: 15, weight: 700}, fill: '#153253'};
    const barrier = {id: 'barrier', kind: 'rect', alpha: 0};
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', {willReadFrequently: true});

    function mount(reference) {
      const host = document.createElement('div');
      host.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px`;
      document.body.append(host);
      let done;
      const viewer = createDiagnosticViewer(host, {
        structure, appearance: {layoutView: {scene: structure.map(({id}) => ({
          ref: id, elements: id.length === 1 ? [text] : [{...barrier, visible: reference}],
          interactive: id.length === 1,
        }))}},
        initialCamera: {zoom: 6, pan: {x: 10, y: 10}}, pixelRatio: 1,
        capture: true, backend: window.patchmapBackend,
        onFrame() { done?.(); done = undefined; },
      });
      return {host, viewer, change(apply) {
        return new Promise(resolve => { done = resolve; apply(viewer); });
      }};
    }

    function read(unit) {
      context.drawImage(unit.viewer.diagnostics.frameCanvas, 0, 0);
      return context.getImageData(0, 0, width, height).data;
    }
    function compare() {
      const [actual, expected] = units.map(read);
      let matching = true, ink = 0;
      for (let i = 0; i < actual.length; i++) if (actual[i] !== expected[i]) matching = false;
      for (let i = 0; i < expected.length; i += 4) if (expected[i] < 150) ink++;
      const repeats = units.map(({viewer}) => submittedCopies.get(viewer.diagnostics.canvas));
      return {matching, ink, repeats};
    }
    async function change(apply) {
      await Promise.all(units.map(unit => unit.change(apply)));
      return compare();
    }
    try {
      units.push(mount(false), mount(true));
      await Promise.all(units.map(({viewer}) => viewer.ready));
      return {
        stacked: compare(),
        selected: await change(viewer => viewer.selection.set(['b'])),
        deselected: await change(viewer => viewer.selection.set([])),
        moved: await change(viewer => viewer.objects.update('b', {placement: {x: 8}})),
        restored: await change(viewer => viewer.objects.update('b', {placement: {x: 0}})),
        translucent: await change(viewer => viewer.objects.update('b', {elements: {update: [{id: 'ink', alpha: .5}]}})),
      };
    } finally {
      for (const {host, viewer} of units) {
        viewer.dispose();
        host.remove();
      }
      WebGPURenderer.prototype.render = originalRender;
    }
  });
  for (const [name, comparison] of Object.entries(result)) {
    assert.ok(comparison.ink > 500 && comparison.matching, `${name}: ${JSON.stringify(comparison)}`);
    assert.deepEqual(comparison.repeats[1], [false, false, false]);
  }
  assert.deepEqual(result.stacked.repeats[0], [false, true, true]);
  assert.deepEqual(result.selected.repeats[0], [false, true, false]);
  assert.deepEqual(result.deselected.repeats[0], result.stacked.repeats[0]);
  assert.deepEqual(result.moved.repeats[0], [false, false, false]);
  assert.deepEqual(result.restored.repeats[0], result.stacked.repeats[0]);
  assert.deepEqual(result.translucent.repeats[0], result.moved.repeats[0]);
  return result;
}
