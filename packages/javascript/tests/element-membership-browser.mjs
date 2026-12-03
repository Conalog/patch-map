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
    const oldCancelled = page.waitForEvent('requestfailed', request => new URL(request.url()).pathname === slow);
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
    release();
    assert.match((await oldCancelled).failure()?.errorText, /ERR_ABORTED/u);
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

export async function verifyElementOrder(page, imageAtlas = false) {
  const iconPath = imageAtlas ? '/__test_moved_atlas_icon.svg' : '/__test_moved_icon.svg';
  let release;
  let requests = 0;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**' + iconPath, async route => {
    requests++;
    await gate;
    await route.fulfill({contentType: 'image/svg+xml', body:
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="yellow"/></svg>'});
  });
  try {
    const requested = page.waitForRequest(request => new URL(request.url()).pathname === iconPath);
    const initial = await page.evaluate(async ({asset, imageAtlas}) => {
      const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
      const host = document.body.appendChild(document.createElement('div'));
      host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:160px;height:100px';
      const context = document.createElement('canvas').getContext('2d', {willReadFrequently: true});
      const nativeRequest = window.requestAnimationFrame;
      const nativeCancel = window.cancelAnimationFrame;
      const callbacks = new Map();
      let now = performance.now(), serial = 0;
      window.requestAnimationFrame = callback => { callbacks.set(++serial, callback); return serial; };
      window.cancelAnimationFrame = id => callbacks.delete(id);
      const corner = {anchor: 'left-top', width: 32, height: 28};
      const center = {width: 24, height: 24};
      const viewer = createDiagnosticViewer(host, {
        backend: window.patchmapBackend, capture: true, pixelRatio: 1, imageAtlas,
        initialCamera: {pan: {x: 0, y: 0}, zoom: 1}, selectionOutlineColor: '#ff9900',
        structure: [
          {id: 'owner', kind: 'object', placement: {x: 10, y: 10}, bounds: {width: 80, height: 80}},
          {id: 'front', kind: 'object', placement: {x: 65, y: 10}, bounds: {width: 80, height: 80}},
        ],
        appearance: {layoutView: {scene: [
          {ref: 'owner', elements: [
            {id: 'base', kind: 'rect', fill: '#ffffff'},
            {id: 'red', kind: 'rect', fill: '#ff0000', frame: corner},
            {id: 'green', kind: 'rect', fill: '#00ff00', frame: corner},
            {id: 'bar', kind: 'rect', frame: {width: 10, heightFraction: .25, anchor: 'left-bottom'}},
            {id: 'icon', kind: 'image', asset, frame: center},
            {id: 'label', kind: 'text', text: 'NEW', fill: '#000000', font: {size: 10}, frame: center},
            // Put the cover in the next block in both image paths.
            ...Array.from({length: (imageAtlas ? 768 : 512) - 6}, (_, i) => ({id: 'hidden-' + i, kind: 'rect', visible: false})),
            {id: 'cover', kind: 'rect', fill: '#ff00ff', frame: center},
          ]},
          {ref: 'front', elements: [{id: 'blue', kind: 'rect', fill: '#0000ff'}]},
        ]}},
      });
      const state = window.elementOrderTest = {
        viewer,
        step(ms = 16) {
          now += ms;
          for (const [id, callback] of [...callbacks]) if (callbacks.delete(id)) callback(now);
        },
        pixels(x, y, width = 1, height = 1) {
          context.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
          return context.getImageData(x, y, width, height).data;
        },
        pixel(x, y) { return [...state.pixels(x, y)].slice(0, 3).join(','); },
        bar() { return viewer.diagnostics.snapshot().objects[0].display.bar.frame.heightFraction; },
        finish() {
          viewer.dispose();
          host.remove();
          window.requestAnimationFrame = nativeRequest;
          window.cancelAnimationFrame = nativeCancel;
          delete window.elementOrderTest;
        },
      };
      await window.waitForCanvas(viewer);
      viewer.selection.set(['owner']);
      state.step();
      await viewer.ready;
      context.canvas.width = viewer.diagnostics.frameCanvas.width;
      context.canvas.height = viewer.diagnostics.frameCanvas.height;
      return {rect: state.pixel(25, 24), cover: state.pixel(40, 40), outline: state.pixel(11, 57)};
    }, {asset: iconPath, imageAtlas});
    await requested;
    assert.deepEqual(initial, {rect: '0,255,0', cover: '255,0,255', outline: '255,153,0'});

    const moved = await page.evaluate(() => {
      const state = window.elementOrderTest;
      const {viewer} = state;
      viewer.objects.update('owner', {elements: {update: [{id: 'bar', frame: {heightFraction: 1}}]}});
      state.step();
      state.step(50);
      viewer.objects.update('owner', {elements: {
        add: [{id: 'accent', kind: 'rect', fill: '#0000ff', frame: {anchor: 'left-top', width: 32, height: 28}}],
        move: [{id: 'accent', before: 'green'}, {id: 'red', after: 'green'}, {id: 'icon', after: 'cover'},
          {id: 'label', after: 'icon'}, {id: 'bar', after: 'cover'}],
      }});
      state.step(20);
      const during = state.bar();
      state.step(130);
      const order = viewer.objects.get('owner').appearance.elements.map(({id}) => id);
      return {during, end: state.bar(), rect: state.pixel(25, 24), overlap: state.pixel(75, 45),
        outline: state.pixel(11, 57), first: order.slice(0, 4), last: order.slice(-4)};
    });
    assert.ok(Math.abs(moved.during - (.25 + .75 * (1 - .65 ** 2))) <= 1e-5, JSON.stringify(moved));
    assert.equal(moved.end, 1);
    assert.equal(moved.rect, '255,0,0');
    assert.equal(moved.overlap, '0,0,255');
    assert.equal(moved.outline, initial.outline);
    assert.deepEqual(moved.first, ['base', 'accent', 'green', 'red']);
    assert.deepEqual(moved.last, ['cover', 'bar', 'icon', 'label']);

    release();
    await page.waitForFunction(imageAtlas => {
      const state = window.elementOrderTest;
      state.step();
      return state.pixel(40, 40) === '255,255,0' &&
        (!imageAtlas || state.viewer.diagnostics.imageAtlas().regions === 1);
    }, imageAtlas, {polling: 50});
    const resources = await page.evaluate(() => {
      const state = window.elementOrderTest;
      const {viewer} = state;
      const hasText = () => state.pixels(38, 42, 24, 16).some((channel, index) => index % 4 === 0 && channel < 80);
      if (!hasText()) throw new Error('Moved text did not composite over the moved image');
      let warmed;
      for (let i = 0; i < 12; i++) {
        viewer.objects.update('owner', {elements: {move: [{id: 'icon', before: 'base'}, {id: 'label', after: 'base'}]}});
        state.step();
        if (state.pixel(40, 40) !== '255,0,255') throw new Error('Cover is not in front of the moved image');
        viewer.objects.update('owner', {elements: {move: [{id: 'icon', after: 'bar'}, {id: 'label', after: 'icon'}]}});
        state.step();
        if (state.pixel(40, 40) !== '255,255,0' || !hasText()) throw new Error('Repeated movement changed compositing');
        if (i === 2) warmed = viewer.diagnostics.snapshot().renderer;
      }
      return {warmed, final: viewer.diagnostics.snapshot().renderer, backend: viewer.diagnostics.stats.backend,
        atlas: viewer.diagnostics.imageAtlas()};
    });
    assert.equal(requests, 1);
    for (const [name, value] of Object.entries(resources.warmed)) {
      if (typeof value === 'number' && /buffer|geometr|texture/i.test(name)) {
        assert.ok(resources.final[name] <= value, JSON.stringify({name, resources}));
      }
    }
    if (imageAtlas) assert.equal(resources.atlas.regions, 1);
    return {backend: resources.backend, moved, requests, resources};
  } finally {
    release();
    await page.evaluate(() => window.elementOrderTest?.finish());
    await page.unroute('**' + iconPath);
  }
}
