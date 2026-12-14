import assert from 'node:assert/strict';

export async function verifyLabelDensity(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'width:640px;height:440px';
    const ids = ['first', 'second'];
    const text = {kind: 'text', id: 'text', text: '1234\n안녕하세요', font: {size: 74, weight: 400}};
    const center = [80, 54];
    let nextFrame;
    const viewer = createDiagnosticViewer(host, {
      backend: window.patchmapBackend, pixelRatio: 2,
      structure: ids.map((id, i) => ({id, kind: 'object', placement: {x: 8 + i * 12, y: 6}})),
      appearance: {layoutView: {scene: ids.map(ref => ({ref, elements: [text]}))}},
      camera: {initial: {center, zoom: .5, rotation: 0}, animate: false},
      onFrame() { const done = nextFrame; nextFrame = undefined; done?.(); },
    });
    function presented(action) {
      return new Promise(resolve => { nextFrame = resolve; action(); });
    }
    const stats = viewer.diagnostics.stats;
    const measure = () => ({uploads: stats.textUploads, detailBytes: stats.labelDetailBytes});
    const zoomTo = zoom => viewer.camera.setState({center, zoom, rotation: 0}, {animate: false});
    const waitForDetail = async () => {
      const deadline = performance.now() + 5000;
      while (!stats.labelDetailBytes && performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
      }
      return measure();
    };
    try {
      await viewer.ready;
      const initial = measure();
      await presented(() => zoomTo(2));
      const firstZoomFrame = measure();
      const settled = await waitForDetail();
      await presented(() => zoomTo(.5));
      await presented(() => zoomTo(2));
      await new Promise(resolve => setTimeout(resolve, 160));
      const revisit = measure();
      await presented(() => viewer.objects.updateMany(ids.map(id => ({
        objectId: id, elements: {update: [{id: 'text', text: '설비 교체'}]},
      }))));
      const replaced = measure();
      viewer.dispose();
      await new Promise(resolve => setTimeout(resolve, 160));
      return {initial, firstZoomFrame, settled, revisit, replaced, disposed: measure()};
    } finally {
      viewer.dispose();
      host.remove();
    }
  });
  assert.deepEqual(result.initial, {uploads: 1, detailBytes: 0});
  assert.deepEqual(result.firstZoomFrame, result.initial);
  assert.equal(result.settled.uploads, result.initial.uploads + 1, 'matching labels share the detail texture');
  assert.ok(result.settled.detailBytes > 0 && result.settled.detailBytes <= 24 * 1024 ** 2);
  assert.deepEqual(result.revisit, result.settled, 'zooming back reuses the retained texture');
  assert.deepEqual(result.replaced, {uploads: result.settled.uploads + 1, detailBytes: 0});
  assert.deepEqual(result.disposed, result.replaced, 'a disposed viewer does not complete pending detail work');
  return result;
}
