import assert from 'node:assert/strict';

export async function verifyRuntimeStyles(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const svg = width => 'data:image/svg+xml,' + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect fill="white" width="${width}" height="24"/></svg>`);
    const fallback = svg(24), replacement = svg(12);
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:200px;height:90px';
    const structure = [['a', 10], ['b', 60], ['label', 110]].map(([id, x]) => ({
      kind: 'object', id, bounds: {width: 40, height: 60}, placement: {x, y: 10},
    }));
    const icon = {id: 'icon', kind: 'image', asset: {input: 'source', fallback},
      tint: {input: 'tint', fallback: '#fff'}, frame: {width: 40, height: 40}};
    const text = {id: 'text', kind: 'text', text: '88', fill: '#fff',
      font: {size: {input: 'size', fallback: 10}}};
    const definitions = {icon: {elements: [icon]}, label: {elements: [text]}};
    const scene = structure.map(({id}) => ({ref: id, definition: id === 'label' ? 'label' : 'icon'}));
    const viewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, capture: true, pixelRatio: 1,
      initialCamera: {pan: {x: 0, y: 0}, zoom: 1},
      document: {schemaVersion: 1, structure, appearance: {definitions, layoutView: {scene}}}});
    const ctx = document.createElement('canvas').getContext('2d', {willReadFrequently: true});
    ctx.canvas.width = 200;
    ctx.canvas.height = 90;
    function sample() {
      ctx.clearRect(0, 0, 200, 90);
      ctx.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
      const pixel = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data).slice(0, 3);
      const label = ctx.getImageData(110, 10, 40, 60).data;
      let ink = 0;
      for (let i = 0; i < label.length; i += 4) if (label[i] > 245 && label[i + 3] > 245) ink++;
      return {left: pixel(18, 40), right: pixel(42, 40), neighbor: pixel(68, 40), ink};
    }
    async function waitFor(check) {
      const deadline = performance.now() + 5000;
      do {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (check()) return;
      } while (performance.now() < deadline);
      throw new Error('Timed out waiting for runtime style publication');
    }
    try {
      await viewer.ready;
      const assets = () => viewer.diagnostics.snapshot().assets;
      await waitFor(() => assets().some(asset => asset.id === fallback && asset.ready));
      const initial = sample();
      const ids = ['a', 'b'];
      viewer.objects.updateMany(ids, {inputs: {tint: '#ff0000'}});
      await waitFor(() => sample().left[1] === 0);
      const tinted = sample();
      viewer.objects.updateMany(ids, {inputs: {source: replacement}});
      viewer.objects.update('label', {inputs: {size: 30}});
      await waitFor(() => {
        const current = sample();
        return current.left[1] === 0 && current.right[1] > 200 && current.neighbor[1] === 0 &&
          current.ink > initial.ink;
      });
      const replaced = sample();
      viewer.objects.update('a', {visible: false});
      await waitFor(() => viewer.diagnostics.snapshot().objects.find(object => object.id === 'a').visible === false);
      const sharedWhileHidden = assets().filter(asset => asset.id === replacement).length;
      viewer.objects.update('b', {inputs: {tint: '#00ff00'}});
      await waitFor(() => sample().neighbor[0] === 0);
      const unbatched = sample().neighbor;
      viewer.objects.update('b', {inputs: {source: null, tint: null}});
      viewer.objects.update('label', {inputs: {size: null}});
      await waitFor(() => assets().every(asset => asset.id !== replacement) && sample().ink === initial.ink);
      const reset = sample();
      viewer.objects.update('b', {visible: false});
      await waitFor(() => viewer.diagnostics.snapshot().objects.find(object => object.id === 'b').visible === false);
      const fallbackWhileHidden = assets().some(asset => asset.id === fallback && asset.ready);
      viewer.objects.update('b', {visible: true});
      await waitFor(() => sample().neighbor[0] === 255);
      return {initial, tinted, replaced, unbatched, reset, sharedWhileHidden, fallbackWhileHidden};
    } finally {
      viewer.dispose();
      host.remove();
    }
  });
  assert.deepEqual(result.initial.left, [255, 255, 255]);
  assert.deepEqual(result.tinted.left, [255, 0, 0]);
  assert.deepEqual(result.tinted.right, [255, 0, 0]);
  assert.deepEqual(result.replaced.left, [255, 0, 0], JSON.stringify(result));
  assert.notDeepEqual(result.replaced.right, [255, 0, 0]);
  assert.deepEqual(result.replaced.neighbor, [255, 0, 0]);
  assert.ok(result.replaced.ink >= 3 * result.initial.ink && result.initial.ink > 0);
  assert.equal(result.sharedWhileHidden, 1);
  assert.equal(result.fallbackWhileHidden, true);
  assert.deepEqual(result.unbatched, [0, 255, 0]);
  assert.deepEqual(result.reset.neighbor, result.initial.neighbor);
  assert.equal(result.reset.ink, result.initial.ink);
  return result;
}
