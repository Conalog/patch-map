import assert from 'node:assert/strict';

export async function verifyImageRetry(page) {
  const pattern = '**/image-retry.svg';
  const requests = [];
  const gates = Array.from({length: 2}, () => Promise.withResolvers());
  await page.route(pattern, async route => {
    const attempt = requests.push(route.request().resourceType());
    await gates[attempt - 1]?.promise;
    if (attempt === 1) await route.fulfill({status: 404, headers: {'cache-control': 'max-age=600'}});
    else await route.fulfill({contentType: 'image/svg+xml', body:
      '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>'});
  });
  try {
    const first = await page.evaluate(async () => {
      const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
      const host = document.body.appendChild(document.createElement('div'));
      host.style = 'position:fixed;top:0;left:0;width:120px;height:80px';
      const panel = {kind: 'object', id: 'panel', placement: {x: 0, y: 0}, bounds: {width: 20, height: 20}};
      const photo = {...panel, id: 'photo', placement: {x: 30, y: 0}};
      const events = [];
      const viewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, capture: true, pixelRatio: 1,
        initialCamera: {pan: {x: 10, y: 10}, zoom: 1}, document: {schemaVersion: 1, structure: [panel, photo], appearance: {
          assets: {background: {source: '/image-retry.svg'}},
          definitions: {panel: {elements: [{id: 'panel', kind: 'rect', fill: '#0000ff'}]},
            photo: {elements: [{id: 'photo', kind: 'image', asset: 'background'}]}},
          layoutView: {scene: [{ref: 'panel', definition: 'panel'}, {ref: 'photo', definition: 'photo'}]},
        }}});
      viewer.on('assetchange', event => events.push(event));
      window.imageRetry = {host, viewer, events};
      await viewer.ready;
      window.imageRetry.canvas = viewer.diagnostics.canvas;
      return {background: viewer.assets.get('background'), duplicate: viewer.assets.retry('background'),
        unknown: viewer.assets.retry('unknown'), panel: viewer.diagnostics.snapshot().objects[0].elements[0].visible};
    });
    assert.deepEqual(first, {background: 'loading', duplicate: false, unknown: false, panel: true});
    gates[0].resolve();
    await page.waitForFunction(() => imageRetry.viewer.assets.get('background') === 'failed');
    assert.deepEqual(await page.evaluate(() => {
      const {viewer} = imageRetry;
      return [viewer.assets.retry('background'), viewer.assets.get('background'), viewer.assets.retry('background')];
    }), [true, 'loading', false]);
    gates[1].resolve();
    await page.waitForFunction(() => imageRetry.viewer.diagnostics.snapshot().objects[1].elements[0].visible);
    const result = await page.evaluate(() => {
      const {viewer, events, canvas} = imageRetry;
      const context = document.createElement('canvas').getContext('2d');
      context.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
      return {events, sameCanvas: viewer.diagnostics.canvas === canvas,
        pixel: [...context.getImageData(50, 20, 1, 1).data], retryReady: viewer.assets.retry('background')};
    });
    assert.deepEqual(requests, ['image', 'fetch']);
    assert.deepEqual(result, {events: ['failed', 'loading', 'ready'].map(status => ({id: 'background', status})),
      sameCanvas: true, pixel: [255, 0, 0, 255], retryReady: false});
    return result;
  } finally {
    for (const gate of gates) gate.resolve();
    await page.unroute(pattern);
    await page.evaluate(() => {
      window.imageRetry?.viewer.dispose();
      window.imageRetry?.host.remove();
      delete window.imageRetry;
    });
  }
}
