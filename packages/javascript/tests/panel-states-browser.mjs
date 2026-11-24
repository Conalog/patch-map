import assert from 'node:assert/strict';
import {mkdir, realpath, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';

// Run separately from the timing benchmark. Snapshots and pixel reads are intentional here.
const root = new URL('../', import.meta.url);
const origin = process.env.PATCHMAP_TEST_URL ?? 'http://127.0.0.1:4319';
assert.equal((await (await fetch(new URL('/__patchmap_test_identity', origin))).json()).root, await realpath(root));
const output = process.env.PATCHMAP_TEST_ARTIFACT_DIR
  ? pathToFileURL(resolve(process.env.PATCHMAP_TEST_ARTIFACT_DIR) + '/')
  : new URL('artifacts/panel-states/pixels/', root);
await mkdir(output, {recursive: true});
const browser = await chromium.launch({channel: 'chrome', headless: true, args: ['--use-gl=angle', '--use-angle=metal']});
try {
  for (const backend of ['webgl2', 'webgpu']) {
    const page = await browser.newPage({viewport: {width: 1000, height: 640}, deviceScaleFactor: 1});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(new URL('/__patchmap_test_identity', origin).href);
    await page.setContent('<style>*{margin:0}#map{width:1000px;height:640px}</style><div id="map"></div>' +
      '<script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/webgpu":"/node_modules/three/build/three.webgpu.js","three/tsl":"/node_modules/three/build/three.tsl.js"}}</script>');
    const mount = await page.evaluate(async backend => {
      const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
      const {preparePanelStates, panelStateUpdates} = await import('/tools/benchmark-panel-states.mjs');
      const [doc, initial] = await Promise.all(['full-v1.json', 'full-v1-initial.json'].map(async file => {
        const res = await fetch('/artifacts/kuchinashi/' + file);
        if (!res.ok) throw new Error('Generate the local Kuchinashi fixture first: ' + file);
        return res.json();
      }));
      const state = preparePanelStates({document: doc, initial}, 'states');
      const grid = doc.structure.find(row => row.kind === 'grid');
      const centerWorld = [grid.placement.x + grid.cellBounds.width / 2, grid.placement.y + grid.cellBounds.height / 2];
      const events = [];
      let pending = Infinity;
      const viewer = createDiagnosticViewer(document.querySelector('#map'), {document: doc, backend, pixelRatio: 1, capture: true,
        animationMs: 200, camera: {initial: {center: centerWorld, zoom: 2, rotation: 0}, animate: false},
        onFrame: frame => { pending = frame.pending; }});
      const camera = () => JSON.stringify(viewer.camera.getState());
      viewer.on('selectionchange', event => { if (event.source === 'pointer') events.push(event.selected); });
      viewer.objects.updateMany(state.initial);
      await viewer.ready;
      const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
      async function settle(afterFrame) {
        const timeout = performance.now() + 15000;
        while (viewer.diagnostics.stats.frames <= afterFrame || pending) {
          if (performance.now() > timeout || viewer.diagnostics.stats.disposed) throw new Error('Frame failed to settle');
          await sleep(20);
        }
        await sleep(300);
      }
      await settle(0);
      const id = state.panelIds[0];
      const connected = viewer.structure.connectionsOf(id).flatMap(ref => viewer.structure.serialMembersOf(ref) ?? []);
      viewer.highlight.set(connected, {dimMultiplier: .32});
      window.monitor = {variant,id, viewer, state, events, camera, initialCamera: camera(), panelStateUpdates, settle};
      return {backend: viewer.diagnostics.stats.backend, panels: state.panelIds.length, id, connected: connected.length,
        assetsReady: viewer.diagnostics.snapshot().assets.every(asset => asset.ready)};
    }, backend);
    assert.equal(mount.backend, backend);
    assert.equal(mount.panels, 9336);
    assert.ok(mount.connected >= 2 && mount.assetsReady);
    await page.mouse.click(500, 320);
    const records = [];
    for (const tick of [0, 1, 2, 3, 4, 5, 11, 12]) {
      const result = await page.evaluate(async tick => {
        const {id, viewer, state, events, camera, initialCamera, panelStateUpdates, settle} = window.monitor;
        const before = viewer.diagnostics.stats.frames;
        if (tick) viewer.objects.updateMany(panelStateUpdates(state.panelIds, tick, window.monitor.variant));
        await settle(tick ? before : 0);
        const byId = new Map(viewer.diagnostics.snapshot().objects.map(node => [node.id, node]));
        const elements = byId.get(id).elements;
        // The first cell stays at screen (500,320), viewed at 2x. Ignore the wire down its center.
        const ctx = document.createElement('canvas').getContext('2d', {willReadFrequently: true});
        ctx.canvas.width = 80; ctx.canvas.height = 160;
        ctx.drawImage(viewer.diagnostics.frameCanvas, 460, 240, 80, 160, 0, 0, 80, 160);
        const pixels = ctx.getImageData(0, 0, 80, 160).data;
        function count(rgb, left, top, right, bottom) {
          let matches = 0;
          for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
            const i = (y * 80 + x) * 4;
            if (rgb.every((v, channel) => Math.abs(v - pixels[i + channel]) <= 4)) matches++;
          }
          return matches;
        }
        const summary = name => elements.find(element => element.id === name);
        const zeroAtNumber = tick === 4 ? byId.get(state.panelIds[7]).elements.find(e => e.id === 'value') : null;
        return {tick, selected: viewer.selection.get(), events: [...events], sameCamera: camera() === initialCamera,
          visible: elements.filter(e => e.visible).map(e => e.id), height: summary('bar').height,
          label: summary('value').text, zeroAtNumber,
          counts: {blue: count([12,115,191],10,8,70,151), whiteBarArea: count([255,255,255],10,8,70,151),
            yellowIcon: count([255,185,0],20,60,60,100), whiteIcon: count([255,255,255],20,60,60,100),
            darkFill: count([68,68,68],10,30,70,130), grayFill: count([153,153,153],10,30,70,130)},
          crop: ctx.canvas.toDataURL('image/png').split(',')[1]};
      }, tick);
      const {crop, counts, visible} = result;
      await writeFile(new URL(backend + '-' + tick + '.png', output), Buffer.from(crop, 'base64'));
      delete result.crop;
      records.push(result);
      assert.deepEqual(result.selected, [mount.id]);
      assert.deepEqual(result.events, [[mount.id]]);
      assert.ok(result.sameCamera);
      if (tick === 2) {
        assert.deepEqual(visible, ['body', 'status-fill', 'warning']);
        assert.ok(counts.darkFill > 1000 && counts.yellowIcon > 50, JSON.stringify(result));
      } else if (tick === 3) {
        assert.deepEqual(visible, ['body', 'status-fill', 'wifi']);
        assert.ok(counts.grayFill > 1000 && counts.whiteIcon > 30 && !counts.yellowIcon, JSON.stringify(result));
      } else if (tick === 4) {
        assert.deepEqual(visible, ['body', 'status-fill', 'value']);
        assert.equal(result.label, '734\nW');
        assert.equal(result.zeroAtNumber?.text, '0\nW');
        assert.ok(result.zeroAtNumber?.visible && counts.whiteIcon > 10 && !counts.yellowIcon, JSON.stringify(result));
      } else if (tick === 12) {
        assert.deepEqual(visible, ['body', 'status-fill', 'warning']);
        assert.ok(counts.darkFill > 1000 && counts.yellowIcon > 50);
      } else {
        assert.deepEqual(visible, ['body', 'bar']);
        assert.ok(counts.blue > 60 && counts.whiteBarArea > 150 && !counts.yellowIcon, JSON.stringify(result));
        if (tick === 1 || tick === 11) assert.ok(Math.abs(result.height - 74 * .08) < .01, JSON.stringify(result));
      }
    }
    await page.evaluate(() => window.monitor.viewer.dispose());
    assert.deepEqual(errors, []);
    await writeFile(new URL(backend + '.json', output), JSON.stringify({mount, records}, null, 2));
    await page.close();
    console.log(backend, mount.panels, records.length, 'panel-state and selection checkpoints passed');
  }
} finally {
  await browser.close();
}
