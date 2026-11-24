import assert from 'node:assert/strict';

export async function verifyBackendLifetime(page) {
  const session = await page.context().newCDPSession(page);
  try {
    await page.evaluate(async () => {
      const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
      const mode = window.patchmapBackend;
      const state = window.backendLifetimeTest = {retained: [], units: [], hits: []};
      const structure = [{kind: 'object', id: 'A', placement: {x: 0, y: 0}, bounds: {width: 40, height: 40}}];
      const appearance = {
        definitions: {box: {elements: [{id: 'fill', kind: 'rect', fill: '#10243b'}]}},
        layoutView: {scene: [{ref: 'A', definition: 'box'}]},
      };
      function mount(backend, capture = false) {
        const host = document.createElement('div');
        host.style.cssText = 'position:fixed;left:0;top:0;width:80px;height:80px;z-index:10000';
        if (!capture) host.style.pointerEvents = 'none';
        document.body.append(host);
        const viewer = createDiagnosticViewer(host, {backend, document: {schemaVersion: 1, structure, appearance}, capture, pixelRatio: 1,
          initialCamera: {pan: {x: 20, y: 20}, zoom: 1}});
        viewer.on('click', event => state.hits.push(event.objectId));
        state.units.push({host, viewer});
        return viewer;
      }
      state.live = mount(mode, true);
      await state.live.ready;
      const ownedGpu = Object.getOwnPropertyDescriptor(navigator, 'gpu');
      try {
        // Exercise Three's actual fallback path, even on a GPU-capable Chrome.
        if (mode === 'webgl2') {
          Object.defineProperty(navigator, 'gpu', {configurable: true, value: {requestAdapter: async () => null}});
        }
        for (let i = 0; i < 20; i++) {
          const backend = mode === 'webgl2' && i % 2 ? 'auto' : mode;
          const viewer = mount(backend);
          await viewer.ready;
          const canvas = viewer.diagnostics.canvas;
          const actual = viewer.diagnostics.stats.backend;
          if (actual !== state.live.diagnostics.stats.backend) throw new Error('Unexpected lifetime test backend');
          const context = canvas.getContext(actual);
          const device = actual === 'webgpu' ? context.getConfiguration().device : null;
          const unit = {viewer, canvas, context, device, frames: viewer.diagnostics.stats.frames};
          state.retained.push(unit);
          if (device) device.lost.then(info => { unit.deviceLoss = info.reason; });
          viewer.dispose();
          viewer.dispose();
        }
        if (mode === 'webgl2') {
          const rejected = mount('webgpu');
          const failure = await rejected.ready.then(() => null, error => error.message);
          if (failure !== 'BACKEND_UNAVAILABLE:webgpu') throw new Error('Expected explicit WebGPU rejection');
        }
      } finally {
        if (ownedGpu) Object.defineProperty(navigator, 'gpu', ownedGpu);
        else delete navigator.gpu;
      }
      state.live.objects.updateMany([{objectId: 'A', elements:[{id:"fill",fill:'#22aa44'}]}]);
    });
    await page.waitForFunction(() => {
      const {retained, live} = backendLifetimeTest;
      return live.diagnostics.snapshot().objects[0]?.display.fill.fill === '#22aa44' && retained.every(({device, context, deviceLoss}) =>
        device ? deviceLoss && context.getConfiguration() === null && device.onuncapturederror === null : context.isContextLost());
    });
    await page.mouse.click(34, 34);
    const result = await page.evaluate(() => {
      const {live, retained, hits} = backendLifetimeTest;
      const readback = document.createElement('canvas').getContext('2d');
      readback.drawImage(live.diagnostics.frameCanvas, 0, 0);
      const devices = retained.filter(unit => unit.device);
      return {
        held: retained.length, backend: live.diagnostics.stats.backend, live: !live.diagnostics.stats.disposed,
        pixel: [...readback.getImageData(34, 34, 1, 1).data], hits,
        released: retained.every(({viewer, canvas, frames}) =>
          viewer.diagnostics.stats.disposed && viewer.diagnostics.stats.frames === frames && !canvas.isConnected),
        destroyed: devices.map(({deviceLoss}) => deviceLoss),
      };
    });
    assert.equal(result.held, 20);
    assert.equal(result.live, true);
    assert.equal(result.released, true);
    assert.deepEqual(result.hits, ['A']);
    assert.deepEqual(result.pixel, [34, 170, 68, 255]);
    assert.deepEqual(result.destroyed, result.backend === 'webgpu' ? Array(20).fill('destroyed') : []);
    const listeners = await session.send('Runtime.evaluate', {
      expression: 'backendLifetimeTest.retained.map(({canvas}) => Object.keys(getEventListeners(canvas)))',
      includeCommandLineAPI: true, returnByValue: true,
    });
    assert.deepEqual(listeners.result.value, Array.from({length: 20}, () => []));
    if (result.backend === 'webgl2') await verifyUnpublishedContexts(page);
    return {backend: result.backend, released: result.held, activePixel: result.pixel, activeHit: result.hits[0]};
  } finally {
    await page.evaluate(() => {
      for (const {host, viewer} of window.backendLifetimeTest?.units ?? []) {
        viewer.dispose();
        host.remove();
      }
      delete window.backendLifetimeTest;
    });
    await session.detach();
  }
}

async function verifyUnpublishedContexts(page) {
  const result = await page.evaluate(async () => {
    const {openBackend} = await import('/src/three-backend.mjs');
    const {WebGPURenderer} = await import('three/webgpu');
    const prototype = WebGPURenderer.prototype;
    const originalInit = prototype.init;
    const originalGet = WebGL2RenderingContext.prototype.getParameter;
    const canvasGet = HTMLCanvasElement.prototype.getContext;
    const contexts = [];
    HTMLCanvasElement.prototype.getContext = function(name, ...args) {
      const context = canvasGet.call(this, name, ...args);
      if (name === 'webgl2' && context) contexts.push(context);
      return context;
    };
    try {
      // Fail inside the real GL backend after Three attached its loss listener.
      WebGL2RenderingContext.prototype.getParameter = () => { throw new Error('TEST_GL_INIT'); };
      const failed = await openBackend('webgl2', false, 1, () => {}).then(() => null, error => error.message);
      WebGL2RenderingContext.prototype.getParameter = originalGet;
      let resume, entered;
      const gate = new Promise(resolve => { resume = resolve; });
      const entering = new Promise(resolve => { entered = resolve; });
      prototype.init = async function(...args) {
        entered();
        await gate;
        return originalInit.apply(this, args);
      };
      const controller = new AbortController();
      const pending = openBackend('webgl2', false, 1, () => {}, controller.signal);
      await entering;
      controller.abort();
      resume();
      const cancelled = await pending.then(() => null, error => error.name);
      return {failed, cancelled, lost: contexts.map(gl => gl.isContextLost())};
    } finally {
      HTMLCanvasElement.prototype.getContext = canvasGet;
      WebGL2RenderingContext.prototype.getParameter = originalGet;
      prototype.init = originalInit;
    }
  });
  assert.deepEqual(result, {failed: 'RENDERER_INIT_FAILED', cancelled: 'AbortError', lost: [true, true]});
}
