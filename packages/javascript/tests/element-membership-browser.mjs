import assert from 'node:assert/strict';

export async function verifyElementMembership(page) {
  const slow = '/__test_removed_icon.svg';
  const fast = '/__test_replacement_icon.svg';
  const svg = color => ({contentType: 'image/svg+xml',
    body: `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="${color}"/></svg>`});
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**' + slow, async route => {
    await gate;
    await route.fulfill(svg('#ff00ff'));
  });
  await page.route('**' + fast, route => route.fulfill(svg('#ffff00')));

  try {
    const oldRequested = page.waitForRequest(request => new URL(request.url()).pathname === slow);
    await page.evaluate(async slow => {
      const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
      const host = document.body.appendChild(document.createElement('div'));
      host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:160px;height:100px';
      const context = document.createElement('canvas').getContext('2d', {willReadFrequently: true});
      const viewer = createDiagnosticViewer(host, {
        backend: window.patchmapBackend, capture: true, pixelRatio: 1,
        initialCamera: {pan: {x: 0, y: 0}, zoom: 1},
        structure: [
          {id: 'back', kind: 'object', placement: {x: 10, y: 10}, bounds: {width: 80, height: 80}},
          {id: 'front', kind: 'object', placement: {x: 65, y: 10}, bounds: {width: 80, height: 80}},
        ],
        appearance: {layoutView: {scene: [
          {ref: 'back', elements: [
            {id: 'base', kind: 'rect', fill: '#ffffff'},
            {id: 'old-authored', kind: 'image', asset: slow, frame: {width: 16, height: 16}},
            ...Array.from({length: 765}, (_, i) => ({id: 'hidden-' + i, kind: 'rect', visible: false})),
          ]},
          {ref: 'front', elements: [{id: 'blue', kind: 'rect', fill: '#0000ff'}]},
        ]}},
      });
      window.membershipTest = {viewer, host, pixel(x, y) {
        const source = viewer.diagnostics.frameCanvas;
        context.drawImage(source, 0, 0);
        return [...context.getImageData(x, y, 1, 1).data].slice(0, 3).join(',');
      }};
      await viewer.ready;
      const source = viewer.diagnostics.frameCanvas;
      context.canvas.width = source.width;
      context.canvas.height = source.height;
    }, slow);
    await oldRequested;
    await page.evaluate(slow => {
      const {viewer} = window.membershipTest;
      viewer.objects.update('back', {elements: {add: [
        {id: 'bar', kind: 'rect', fill: '#ff0000', frame: {heightFraction: 1, anchor: 'bottom'}},
        {id: 'icon', kind: 'image', asset: slow, frame: {width: 16, height: 16}},
        {id: 'label', kind: 'text', text: 'NEW', frame: {height: 14, anchor: 'top'}},
      ]}});
    }, slow);
    await page.waitForFunction(() => {
      const {viewer, pixel} = window.membershipTest;
      const {objects} = viewer.diagnostics.snapshot();
      return pixel(18, 72) === '255,0,0' && pixel(75, 72) === '0,0,255' &&
        objects.find(({id}) => id === 'back').elements.find(({id}) => id === 'label')?.visible;
    });
    const animateFrame = await page.evaluate(() => {
      const {viewer} = window.membershipTest;
      viewer.objects.update('back', {elements: {update: [{id: 'bar', frame: {heightFraction: 0.1}}]}});
      return viewer.diagnostics.stats.frames;
    });
    await page.waitForFunction(frame => window.membershipTest.viewer.diagnostics.stats.frames > frame, animateFrame);
    await page.evaluate(fast => {
      const {viewer} = window.membershipTest;
      // Both the old pending image and the active height tween have now been submitted.
      viewer.objects.updateMany([
        {objectId: 'back', elements: {remove: ['bar', 'icon', 'label', 'old-authored']}},
        {objectId: 'back', elements: {add: [
          {id: 'bar', kind: 'rect', fill: '#00ff00', frame: {heightFraction: .25, anchor: 'bottom'}},
          {id: 'icon', kind: 'image', asset: fast, frame: {width: 16, height: 16}},
        ]}},
      ]);
    }, fast);
    await page.waitForFunction(() => window.membershipTest.pixel(50, 50) === '255,255,0');
    const oldResponse = page.waitForResponse(response => new URL(response.url()).pathname === slow);
    release();
    await (await oldResponse).finished();
    await page.waitForTimeout(250);
    const observed = await page.evaluate(() => {
      const {viewer, pixel} = window.membershipTest;
      const {assets, objects} = viewer.diagnostics.snapshot();
      const back = objects.find(({id}) => id === 'back');
      return {backend: viewer.diagnostics.stats.backend, top: pixel(18, 40), bottom: pixel(18, 80),
        overlap: pixel(75, 80), icon: pixel(50, 50), height: back.display.bar.frame.heightFraction,
        assets: assets.map(({id}) => id), labelRemoved: !back.elements.some(({id}) => id === 'label')};
    });
    assert.deepEqual(observed, {backend: observed.backend, top: '255,255,255', bottom: '0,255,0',
      overlap: '0,0,255', icon: '255,255,0', height: .25, assets: [fast], labelRemoved: true});
    return observed;
  } finally {
    release();
    await page.evaluate(() => {
      window.membershipTest?.viewer.dispose();
      window.membershipTest?.host.remove();
      delete window.membershipTest;
    });
    await page.unroute('**' + slow);
    await page.unroute('**' + fast);
  }
}
