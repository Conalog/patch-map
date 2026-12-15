import assert from 'node:assert/strict';

export async function verifyDepthOcclusion(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const {WebGPURenderer} = await import('three/webgpu');
    const render = WebGPURenderer.prototype.render;
    const depthUsed = new WeakMap();
    WebGPURenderer.prototype.render = function(scene, camera) {
      depthUsed.set(this.domElement, scene.children.some(mesh => mesh.visible && mesh.material.depthWrite));
      return render.call(this, scene, camera);
    };
    const width = 410, height = 246;
    const units = [];
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', {willReadFrequently: true});
    const asset = 'data:image/svg+xml,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="14">' +
      '<path fill="#499fb2" d="M0 0H24V14H0Z"/><path fill="#ffcc44" d="M3 3H9V11H3Z"/></svg>',
    );
    const structure = Array.from({length: 264}, (_, i) => ({id: 'rect-' + i, kind: 'object',
      placement: {x: i % 10 * 2, y: i % 8 * 2, angle: i % 2 ? 8 : 0}, bounds: {width: 24, height: 14}}));
    for (const id of ['back-text', 'front-img', 'front-text']) {
      structure.push({id, kind: 'object', placement: {x: 12, y: 6}, bounds: {width: 24, height: 14}});
    }
    const rect = {id: 'paint', kind: 'rect', fill: '#734316', radius: 2, border: {color: '#93af86', width: 1}};
    const text = {id: 'paint', kind: 'text', text: 'A1', font: {size: 10, weight: 700}, fill: '#171822'};
    const picture = {id: 'paint', kind: 'image', asset: 'tile'};
    const scene = structure.map(({id}, i) => ({ref: id, elements: [id.includes('text') ? text :
      id === 'front-img' ? picture : {...rect, ...(i % 3 ? {alpha: .6, fill: '#294675'} : {})}]}));

    function mount(depthOcclusion) {
      const host = document.createElement('div');
      host.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px`;
      document.body.append(host);
      let tick, done;
      const viewer = createDiagnosticViewer(host, {
        structure, appearance: {assets: {tile: {source: asset}}, layoutView: {scene}},
        backend: window.patchmapBackend, capture: true, pixelRatio: 1, depthOcclusion,
        initialCamera: {pan: {x: 15, y: 19}, zoom: 4},
        onFrame() { clearTimeout(tick); done?.(); done = undefined; },
      });
      return {host, viewer, change(apply) {
        return new Promise((resolve, reject) => {
          done = resolve;
          tick = setTimeout(() => reject(new Error('Depth fixture did not submit a frame')), 4000);
          apply(viewer);
        });
      }};
    }

    function read(unit) {
      context.drawImage(unit.viewer.diagnostics.frameCanvas, 0, 0);
      return context.getImageData(0, 0, width, height).data;
    }

    function compare(previous) {
      const [actual, expected] = units.map(read);
      return {matched: actual.every((value, i) => value === expected[i]),
        changed: previous ? actual.some((value, i) => value !== previous[i]) : undefined,
        passes: units.map(({viewer}) => depthUsed.get(viewer.diagnostics.canvas))};
    }
    async function change(apply, previous) {
      await Promise.all(units.map(unit => unit.change(apply)));
      return compare(previous);
    }
    try {
      units.push(mount(true));
      units.push(mount(false));
      await Promise.all(units.map(({viewer}) => viewer.ready));
      for (let i = 0; !units.every(({viewer}) => viewer.diagnostics.snapshot().assets.every(asset => asset.ready)); i++) {
        if (i === 120) throw new Error('Depth fixture image did not load');
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const initial = read(units[0]);
      const stacked = compare();
      const moved = await change(viewer => viewer.objects.update('front-img', {placement: {x: 47}}), initial);
      const hidden = await change(viewer => viewer.objects.update('front-img', {visible: false}), read(units[0]));
      const unfilled = await change(viewer => viewer.objects.update('rect-263', {elements:{update:[
        {id:'paint',radius:{topLeft:6,topRight:1,bottomRight:3,bottomLeft:0},fill:'#00000000'},
      ]}}), read(units[0]));
      const selected = await change(viewer => viewer.selection.set(['rect-99']), read(units[0]));
      return {stacked, moved, hidden, unfilled, selected, ids: units.map(({viewer}) => viewer.selection.get())};
    } finally {
      for (const {host, viewer} of units) {
        viewer.dispose();
        host.remove();
      }
      WebGPURenderer.prototype.render = render;
    }
  });
  for (const state of ['stacked', 'moved', 'hidden', 'unfilled', 'selected']) {
    assert.equal(result[state].matched, true, `${state}: ${JSON.stringify(result[state])}`);
    assert.deepEqual(result[state].passes, [true, false]);
  }
  assert.equal(result.moved.changed, true);
  assert.equal(result.hidden.changed, true);
  assert.equal(result.unfilled.changed, true);
  assert.deepEqual(result.ids, [['rect-99'], ['rect-99']]);
  return result;
}
