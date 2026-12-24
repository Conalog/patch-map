import {verifyDirectElements,verifyConvertedDefaults,verifyConvertedStructureObjects,verifyConvertedVariants} from './element-updates-browser.mjs';
import {chromium} from 'playwright-core';import assert from 'node:assert/strict';import fs from 'node:fs/promises';
import path from 'node:path';
import {verifySelectionGestures, verifySelectionStroke, verifyTreeSelectionOutlines} from './selection-browser.mjs';
import {verifyCamera} from './camera-browser.mjs';
import {verifyGridBorders} from './grid-border-browser.mjs';
import {verifyRectangleStyle} from './rectangle-style-browser.mjs';
import {verifyViewerInterface} from './viewer-interface-browser.mjs';
import {verifyViewHighlight} from './view-highlight-browser.mjs';
import {verifyBackendLifetime} from './backend-lifetime.mjs';
import {verifyFrameReentry} from './frame-reentry.mjs';
import {verifyOffscreenRetention} from './offscreen.mjs';
import {verifyOrderedImages, verifySvgDensity} from './ordered-images.mjs';
import {verifyRuntimeStyles} from './runtime-styles-browser.mjs';
import {verifyZoomRules} from './zoom-rules-browser.mjs';
import {verifyElementOpacity} from './element-opacity-browser.mjs';
import {verifyElementMembership, verifyElementOrder} from './element-membership-browser.mjs';
import {verifyLineStrokes} from './line-stroke-browser.mjs';
import {verifyOrderedLabels} from './ordered-labels.mjs';
import {verifyRepeatedLabels} from './repeated-labels-browser.mjs';
import {verifyDepthOcclusion} from './depth-occlusion-browser.mjs';
import {verifyGlyphLabels} from './glyph-labels.mjs';
import {verifyGlyphResources} from './glyph-resources.mjs';
import {verifyLabelCullingAfterPaste, verifyLabelDensity, verifyLabelDetailAfterReplace} from './label-density-browser.mjs';
import {verifyEditorReconciliation, verifyOutlineAfterPaletteChange} from './editor-reconciliation-browser.mjs';
import {verifyAutoTextFrames, verifyTextLayout, verifyTextSpacing} from './text-layout-browser.mjs';
import {verifySchemaGeometry, verifySchemaPublishedHit, verifySchemaImageOrientation} from './schema-geometry-browser.mjs';

async function verifyViewerOwnership(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    const viewer = createDiagnosticViewer(host, {...window.fixture, backend: window.patchmapBackend});
    try {
      await viewer.ready;
      const stats = viewer.diagnostics.stats;
      const query = viewer.structure;
      viewer.objects.update('I1', {placement: {x: 800}});
      query.get('I1').placement.x = 0;
      const observedX = query.get('I1').placement.x;
      const statsProtected = !Reflect.set(stats, 'disposed', true);
      viewer.diagnostics.core.dispose();
      return {statsProtected, closed: stats.disposed && viewer.diagnostics.core.disposed,
        observedX, detached: !viewer.diagnostics.canvas && !viewer.diagnostics.frameCanvas && !host.childElementCount};
    } finally {
      viewer.dispose();
      host.remove();
    }
  });
  assert.deepEqual(result, {statsProtected: true, closed: true, observedX: 800, detached: true});
  return result;
}
async function verifyFramePublication(page) {
  await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const previous = {request: window.requestAnimationFrame, cancel: window.cancelAnimationFrame};
    const callbacks = new Map();
    let nextId = 0;
    let now = performance.now();
    window.requestAnimationFrame = fn => { callbacks.set(++nextId, fn); return nextId; };
    window.cancelAnimationFrame = id => callbacks.delete(id);

    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;width:100px;height:100px;z-index:1000';
    document.body.append(host);
    const structure = [
      {kind: 'object', id: 'A', placement: {x: 0, y: 0}, bounds: {width: 40, height: 40}},
      {kind: 'object', id: 'B', placement: {x: 0, y: 0}, bounds: {width: 40, height: 40}},
      {kind: 'object', id: 'end', placement: {x: 62, y: 46}, bounds: {width: 12, height: 12}},
      {kind: 'connection', id: 'R', links: [{source: 'end', target: 'B'}]},
      {kind: 'polyline', id: 'divider', points: [[0, 35], [40, 35]]},
    ];
    const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"><path fill="#00ff00" d="M0 0h10v10H0z"/></svg>');
    const appearance = {
      assets: {icon: {source: image}},
      definitions: {
        a: {elements: [
          {id: 'bg', kind: 'rect', fill: '#ff0000'},
          {id: 'bar', kind: 'rect', fill: '#ffffff', frame: {width: 10, heightFraction: 0, anchor: 'bottom'}},
          {id: 'label', kind: 'text', text: '', frame: {height: 14, anchor: 'top'}, fill: '#ffffff'},
          {id: 'icon', kind: 'image', asset: 'icon', frame: {width: 10, height: 10}},
        ]},
        b: {elements: [
          {id: 'bg', kind: 'rect', fill: '#0000ff', alpha: .5},
          {id: 'caption', kind: 'text', text: "", frame: {height: 10, anchor: 'top'}},
        ]},
      },
      layoutView: {scene: [
        {ref: 'A', definition: 'a'},
        {ref: 'B', definition: 'b'},
        {ref: 'divider', kind: 'line', color: '#ff00ff', width: 4},
        {ref: 'R', kind: 'line', color: '#00ff00', width: 4},
      ]},
    };
    const selected = [];
    const setup = input => {
      const viewer = createDiagnosticViewer(host, {
        structure, appearance: input, backend: window.patchmapBackend, capture: true, pixelRatio: 1,
        initialCamera: {pan: {x: 20, y: 20}, zoom: 1}, camera: {animate: false},
      });
      viewer.on('click', result => selected.push(result.objectId));
      return viewer;
    };
    const state = {
      viewer: setup(appearance), host, selected, setup, appearance,
      advance(ms = 16) {
        now += ms;
        for (const [id, fn] of [...callbacks]) {
          if (!callbacks.delete(id)) continue;
          fn(now);
        }
      },
      sample(x, y) {
        const source = state.viewer.diagnostics.frameCanvas;
        const readback = document.createElement('canvas');
        readback.width = source.width;
        readback.height = source.height;
        const context = readback.getContext('2d');
        context.drawImage(source, 0, 0);
        return [...context.getImageData(x, y, 1, 1).data];
      },
      queued: () => callbacks.size,
      finish() {
        state.viewer.dispose();
        host.remove();
        window.requestAnimationFrame = previous.request;
        window.cancelAnimationFrame = previous.cancel;
        delete window.frameTest;
      },
    };
    state.viewer.objects.updateMany([{objectId: 'A', elements:{update: [{id:"bar",frame:{heightFraction:0}},{id:"label",text:'TEST'}]}}]);
    window.frameTest = state;
    await window.waitForCanvas(state.viewer);
  });

  async function pick(x, y) {
    await page.mouse.click(x, y);
    return page.evaluate(() => frameTest.selected.at(-1));
  }

  async function sample(x, y, expected) {
    const actual = await page.evaluate(([x, y]) => frameTest.sample(x, y), [x, y]);
    assert.ok(actual.every((channel, i) => Math.abs(channel - expected[i]) <= 2), JSON.stringify({x, y, actual, expected}));
  }

  await pick(30, 32);
  assert.equal(await page.evaluate(() => frameTest.selected.length), 0);
  await page.waitForFunction(() => frameTest.viewer.diagnostics.snapshot().assets[0]?.ready, undefined, {polling: 50});
  await page.evaluate(() => frameTest.advance());
  await sample(28, 37, [128, 0, 127, 255]);
  await sample(40, 44, [0, 128, 127, 255]);
  await sample(30, 55, [255, 0, 255, 255]);
  assert.equal(await page.evaluate(() => frameTest.viewer.diagnostics.snapshot().objects[0].elements[2].text), 'TEST');
  const labelVisible = await page.evaluate(() => {
    for (let y = 22; y < 31; y++) {
      for (let x = 21; x < 59; x++) {
        const pixel = frameTest.sample(x, y);
        if (pixel[1] > 20 && pixel[2] > 127) return true;
      }
    }
    return false;
  });
  assert.ok(labelVisible);

  // The outer corner joins/leaves the hit area on the same frame as the larger
  // body and its connection. Geometry changes preserve an existing selection.
  const initialView = await page.evaluate(() => frameTest.viewer.camera.getState());
  await page.evaluate(() => frameTest.viewer.objects.update('B', {
    bounds: {width: 60, height: 70}, elements:{update: [{id:'caption',text:'BOX'}]},
  }));
  const displayedCaption = () => page.evaluate(() => frameTest.viewer.diagnostics.snapshot().objects
    .find(o => o.id === 'B').elements.find(e => e.id === 'caption'));
  assert.equal((await displayedCaption()).visible, false);
  assert.equal(await pick(73, 82), null);
  await sample(73, 82, [250, 250, 250, 255]);
  await page.evaluate(() => frameTest.advance());
  assert.equal((await displayedCaption()).text, 'BOX');
  assert.equal((await displayedCaption()).visible, true);
  assert.equal(await pick(73, 82), 'B');
  await sample(73, 82, [125, 125, 252, 255]);
  await sample(65, 62, [0, 255, 0, 255]);
  await page.evaluate(() => frameTest.viewer.objects.update('B', {
    bounds: {width: 40, height: 40}, elements:{update: [{id:"caption",text:null}]},
  }));
  assert.equal(await pick(73, 82), 'B');
  await page.evaluate(() => frameTest.advance());
  assert.deepEqual(await page.evaluate(() => frameTest.viewer.selection.get()), ['B']);
  assert.deepEqual(await page.evaluate(() => frameTest.viewer.camera.getState()), initialView);
  assert.equal(await pick(73, 82), null);
  await sample(73, 82, [250, 250, 250, 255]);
  await sample(65, 57, [0, 255, 0, 255]);

  await page.evaluate(() => frameTest.viewer.objects.update('B', {visible: false}));
  assert.equal(await pick(30, 33), 'B');
  await sample(28, 37, [128, 0, 127, 255]);
  await page.evaluate(() => frameTest.advance());
  assert.equal(await pick(30, 33), 'A');
  await sample(28, 37, [255, 0, 0, 255]);

  await page.evaluate(() => {
    frameTest.viewer.objects.update('B', {visible: true});
    frameTest.advance();
    frameTest.viewer.objects.update('B', {placement: {x: 35}});
  });
  assert.equal(await pick(30, 33), 'B');
  await sample(68, 59, [0, 255, 0, 255]);
  await page.evaluate(() => frameTest.advance());
  assert.equal(await pick(30, 33), 'A');
  await sample(68, 61, [250, 250, 250, 255]);
  await sample(83, 60, [0, 255, 0, 255]);

  await page.evaluate(() => { frameTest.host.style.width = '200px'; });
  assert.equal(await pick(60, 33), 'A');
  await page.waitForTimeout(40);
  await page.evaluate(() => frameTest.advance());
  // Growing the surface by 100 CSS pixels moves the old center right by 50.
  assert.equal(await pick(60, 33), null);
  assert.equal(await pick(110, 33), 'B');

  await page.mouse.move(51, 1);
  await page.mouse.wheel(0, -693);
  assert.equal(await pick(80, 33), 'A');
  await page.evaluate(() => frameTest.advance());
  assert.equal(await pick(80, 33), null);

  const changes = await page.evaluate(() => {
    const {viewer: v} = frameTest;
    const read = () => v.diagnostics.snapshot().objects.find(o => o.id === 'A');
    const updates = values => v.objects.update('A', {elements: {update: [...(Object.hasOwn(values,'level') ? [{id:'bar',frame:{heightFraction:values.level}}] : []), ...(Object.hasOwn(values,'title') ? [{id:'label',text:values.title}] : [])]}});
    const before = v.diagnostics.stats.orderBuilds;
    updates({level: .4});
    updates({title: '40 W'});
    updates({level: .5});
    frameTest.advance();
    frameTest.advance(100);
    const halfway = read();
    updates({title: 'new'});
    frameTest.advance(50);
    const continued = read();
    updates({level: 1});
    frameTest.advance();
    const restarted = read();
    frameTest.advance(200);
    const full = read();
    updates({level: 0, title: '0'});
    frameTest.advance();
    frameTest.advance(200);
    const zero = read();
    updates({level: null, title: '데이터 없음'});
    frameTest.advance();
    const missing = read();
    v.objects.update('A', {visible: false});
    frameTest.advance();
    updates({level: .8, title: '정상'});
    frameTest.advance();
    v.objects.update('A', {visible: true});
    frameTest.advance();
    const restored = read();
    updates({level: .2});
    frameTest.advance();
    frameTest.advance(50);
    const inMotion = read().display.bar.frame.heightFraction;
    v.objects.update('A', {elements:{update: [{id:"bar",frame:{heightFraction:.2}}]}, animate: false});
    frameTest.advance();
    const snapped = read().display.bar.frame.heightFraction;
    updates({level: .6});
    frameTest.advance();
    frameTest.advance(100);
    const resumed = read().display.bar.frame.heightFraction;
    updates({level:.8});
    frameTest.advance();
    frameTest.advance(50);
    const beforeStyle=read().display.bar.frame.heightFraction;
    v.objects.update('A',{animate:false,elements:{update: [{id:'bar',fill:'#00ff00'}]}});
    frameTest.advance(50);
    const afterStyle=read().display.bar.frame.heightFraction;

    return {before, after: v.diagnostics.stats.orderBuilds, halfway, continued, restarted, full, zero, missing, restored,
      inMotion, snapped, resumed, beforeStyle, afterStyle};
  });
  assert.equal(changes.halfway.display.bar.frame.heightFraction, .375);
  assert.equal(changes.halfway.elements[2].text, '40 W');
  assert.equal(changes.continued.display.bar.frame.heightFraction, .46875);
  assert.equal(changes.restarted.display.bar.frame.heightFraction, .46875);
  assert.equal(changes.full.display.bar.frame.heightFraction, 1);
  assert.equal(changes.zero.display.bar.frame.heightFraction, 0);
  assert.equal(changes.zero.elements[1].height, 0);
  assert.equal(changes.missing.display.bar.frame.heightFraction, 0);
  assert.equal(changes.missing.elements[2].text, '데이터 없음');
  assert.equal(changes.restored.display.bar.frame.heightFraction, .8);
  assert.equal(changes.restored.elements[2].text, '정상');
  assert.ok(changes.inMotion > .2 && changes.inMotion < .8);
  assert.equal(changes.snapped, .2);
  assert.equal(changes.resumed, .5);
  assert.ok(changes.afterStyle>changes.beforeStyle && changes.afterStyle<.8,'Style-only immediate patches must preserve the active height animation');
  assert.equal(changes.before, changes.after);

  await page.mouse.move(2, 2);
  await page.mouse.wheel(0, 2500);
  await page.evaluate(() => {
    frameTest.advance();
    frameTest.viewer.objects.updateMany([{objectId: 'A', elements:{update: [{id:"label",text:'latest'}]}}]);
    frameTest.advance();
  });
  assert.equal(await page.evaluate(() => frameTest.viewer.diagnostics.snapshot().objects[0].elements[2].visible), false);
  await page.mouse.wheel(0, -2500);
  await page.evaluate(() => frameTest.advance());
  assert.equal(await page.evaluate(() => frameTest.viewer.diagnostics.snapshot().objects[0].elements[2].text), 'latest');

  await page.evaluate(async () => {
    frameTest.viewer.dispose();
    const input = structuredClone(frameTest.appearance);
    input.layoutView.scene.find(n => n.ref === 'B').interactive = false;
    frameTest.viewer = frameTest.setup(input);
    await window.waitForCanvas(frameTest.viewer);
    frameTest.advance();
  });
  assert.equal(await pick(30, 33), 'A');
  await page.evaluate(async () => {
    frameTest.viewer.dispose();
    frameTest.host.style.width = '100px';
    frameTest.viewer = frameTest.setup(frameTest.appearance);
    frameTest.viewer.objects.update('B', {visible: false});
    frameTest.viewer.objects.updateMany([{objectId: 'A', elements:{update: [{id:"bar",frame:{heightFraction:0}}]}}]);
    await window.waitForCanvas(frameTest.viewer);
    frameTest.advance();
  });
  await page.waitForFunction(() => frameTest.viewer.diagnostics.snapshot().assets[0]?.ready, undefined, {polling: 50});
  const geometryUpdates = await page.evaluate(() => {
    frameTest.viewer.objects.updateMany([{objectId: 'A', elements:{update: [{id:"bar",frame:{heightFraction:1}}]}}]);
    frameTest.advance();
    return frameTest.viewer.diagnostics.stats.elementRefreshes;
  });
  await sample(40, 48, [255, 0, 0, 255]);
  await page.evaluate(() => frameTest.advance(100));
  await sample(40, 48, [255, 255, 255, 255]);
  await sample(40, 34, [255, 255, 255, 255]);
  await sample(40, 25, [255, 0, 0, 255]);
  assert.equal(await page.evaluate(() => frameTest.viewer.diagnostics.stats.elementRefreshes), geometryUpdates);
  // Freeze a real submitted intermediate frame between the source pan (20) and destination (90).
  const mid = await page.evaluate(() => {
    const v = frameTest.viewer;
    v.camera.configure({animate: true});
    v.camera.panBy([70,0]);
    frameTest.advance();
    frameTest.advance(60);
    return v.diagnostics.snapshot().camera.pan.x;
  });
  assert.ok(mid > 20 && mid < 83);
  const midX = Math.min(Math.round(mid) + 6, 86);
  await sample(midX, 39, [255, 0, 0, 255]);
  assert.equal(await pick(midX, 39), 'A');
  await page.evaluate(() => frameTest.advance(250));
  assert.equal(await pick(midX, 39), null);
  const beforeDrag = await page.evaluate(() => {
    frameTest.viewer.camera.panBy([-75,0]);
    frameTest.advance(); frameTest.advance(80);
    return frameTest.viewer.diagnostics.snapshot().camera.pan.x;
  });
  assert.ok(beforeDrag > 15 && beforeDrag < 90);
  await page.mouse.move(5,3); await page.mouse.down(); await page.mouse.move(25,3); await page.mouse.up();
  const dragPosition = await page.evaluate(() => {
    frameTest.advance();
    const submitted = frameTest.viewer.diagnostics.snapshot().camera.pan.x;
    frameTest.advance(500);
    return [submitted,frameTest.viewer.diagnostics.snapshot().camera.pan.x];
  });
  for (const x of dragPosition) assert.ok(Math.abs(x - beforeDrag - 20) < 1e-7);
  await page.evaluate(() => frameTest.finish());
  return {beforeHiddenDraw: 'B', afterHiddenDraw: 'A', placementAndLine: true, resize: true, mixedOrder: true, lod: true, gpuBarTween: true};
}

async function verifyLifecycle(page) {
  let release;
  await page.route('**/late-patchmap.svg', async route => {
    await new Promise(resolve => { release = resolve; });
    await route.abort();
  });
  const pendingRequest = page.waitForRequest('**/late-patchmap.svg');
  await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const create = (source, direct = false) => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:100px;height:100px';
      document.body.append(host);
      const structure = [{kind: 'object', id: 'A', placement: {x: 0, y: 0}, bounds: {width: 40, height: 40}}];
      const appearance = {
        ...(direct ? {} : {assets: {icon: {source}}}),
        definitions: {a: {elements: [{id: 'icon', kind: 'image', asset: direct ? source : 'icon'}, {id: 'square', kind: 'rect'}]}},
        layoutView: {scene: [{ref: 'A', definition: 'a'}]},
      };
      return {host, viewer: createDiagnosticViewer(host, {structure, appearance, backend: window.patchmapBackend})};
    };
    const {host, viewer} = create('/late-patchmap.svg', true);
    window.lifecycleTest = {host, viewer, create};
  });
  await pendingRequest;
  const disposed = await page.evaluate(() => {
    const {host, viewer} = lifecycleTest;
    viewer.dispose();
    viewer.dispose();
    return {count: host.querySelectorAll('canvas').length, stats: {...viewer.diagnostics.stats}};
  });
  assert.equal(disposed.count, 0);
  await page.waitForTimeout(30);
  assert.ok(release);
  release();
  await page.waitForTimeout(70);
  assert.deepEqual(await page.evaluate(() => lifecycleTest.viewer.diagnostics.stats), disposed.stats);

  await page.route('**/active-patchmap.svg', route => route.abort());
  await page.evaluate(() => { lifecycleTest.active = lifecycleTest.create('/active-patchmap.svg'); });
  await page.waitForFunction(() => lifecycleTest.active.viewer.diagnostics.snapshot().assets.some(asset => asset.id === 'icon' && asset.failed));
  await page.evaluate(() => {
    lifecycleTest.active.viewer.dispose();
    lifecycleTest.active.host.remove();
  });
  let completeSuccess;
  await page.route('**/late-success-patchmap.svg', async route => {
    await new Promise(resolve => { completeSuccess = resolve; });
    await route.fulfill({contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><path fill="black" d="M0 0h10v10H0z"/></svg>'});
  });
  const successRequest = page.waitForRequest('**/late-success-patchmap.svg');
  await page.evaluate(() => { lifecycleTest.success = lifecycleTest.create('/late-success-patchmap.svg'); });
  await successRequest;
  const beforeSuccess = await page.evaluate(() => {
    lifecycleTest.success.viewer.dispose();
    return {...lifecycleTest.success.viewer.diagnostics.stats};
  });
  assert.ok(completeSuccess);
  completeSuccess();
  await page.waitForTimeout(80);
  assert.deepEqual(await page.evaluate(() => lifecycleTest.success.viewer.diagnostics.stats), beforeSuccess);
  await page.evaluate(() => lifecycleTest.success.host.remove());

  const repeated = await page.evaluate(async () => {
    const {create, host} = lifecycleTest;
    host.remove();
    for (let i = 0; i < 3; i++) {
      const run = create('/tests/fixtures/warning.svg');
      await run.viewer.ready;
      run.host.style.width = '120px';
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (run.viewer.diagnostics.canvas.width !== 120 * Math.min(devicePixelRatio, 2)) return false;
      run.viewer.dispose();
      const frames = run.viewer.diagnostics.stats.frames;
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (run.host.childElementCount || run.viewer.diagnostics.stats.frames !== frames) return false;
      run.host.remove();
    }
    const realRequest = window.requestAnimationFrame;
    const realCancel = window.cancelAnimationFrame;
    const {WebGPURenderer} = await import('three/webgpu');
    const original = WebGPURenderer.prototype.render;
    let initialize;
    window.requestAnimationFrame = callback => { initialize = callback; return 1; };
    window.cancelAnimationFrame = () => {};
    const broken = create('/tests/fixtures/warning.svg');
    try {
      await window.waitForCanvas(broken.viewer);
      WebGPURenderer.prototype.render = () => { throw new Error('TEST_RENDER_FAILED'); };
      initialize(performance.now());
      try { await broken.viewer.ready; } catch (error) {
        return error.message === 'TEST_RENDER_FAILED' && broken.viewer.diagnostics.stats.disposed &&
          broken.viewer.diagnostics.stats.frames === 0 && broken.host.childElementCount === 0;
      }
      return false;
    } finally {
      WebGPURenderer.prototype.render = original;
      window.requestAnimationFrame = realRequest;
      window.cancelAnimationFrame = realCancel;
      broken.viewer.dispose();
      broken.host.remove();
      delete window.lifecycleTest;
    }
  });
  assert.ok(repeated);
  return {lateAssetCallback: true, lateAssetSuccess: true, activeAssetFailure: true, repeatedResizeAndDispose: 3, renderFailure: true};
}

async function verifyConvertedSample(page, url) {
  const probes = await page.evaluate(async ({url, initialUrl}) => {
    const documentResponse = await fetch(url);
    if (!documentResponse.ok) throw new Error('Converted sample unavailable');
    const data = await documentResponse.json();
    const initialResponse = await fetch(initialUrl);
    if (!initialResponse.ok) throw new Error('Converted sample runtime updates unavailable');
    const initial = await initialResponse.json();
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;width:960px;height:660px;z-index:1000';
    document.body.append(host);
    const selected = [];
    const viewer = createDiagnosticViewer(host, {...data, backend: window.patchmapBackend, capture: true, pixelRatio: 1});
    viewer.on('click', event => selected.push(event.objectId));
    const ids = [...data.structure.filter(row => row.kind === 'grid').flatMap(row => viewer.structure.cellsOf(row.id)),
      ...data.structure.filter(row => row.kind === 'object' && row.placement !== null).map(row => row.id)];
    const bounds = ids.map(id => viewer.diagnostics.core.object(id));
    const left = Math.min(...bounds.map(o => o.x));
    const top = Math.min(...bounds.map(o => o.y));
    const width = Math.max(...bounds.map(o => o.x + o.width)) - left;
    const height = Math.max(...bounds.map(o => o.y + o.height)) - top;
    const zoom = Math.min(880 / width, 580 / height);
    const x = (960 - width * zoom) / 2 - left * zoom;
    const y = (660 - height * zoom) / 2 - top * zoom;
    viewer.diagnostics.setCamera({pan: {x, y}, zoom});
    viewer.objects.updateMany(initial);
    const [cell] = bounds;
    viewer.objects.updateMany([{objectId: cell.id, elements: {update: [{id:'bar',visible:true,fill:'#3959af',frame:{heightFraction:.5}}]}}]);
    const node = bounds.find(obj => viewer.objects.get(obj.id).appearance.elements.some(e => e.kind === 'image' && e.visible !== false));
    if (!node) throw new Error('Sample needs an object with a visible image');
    function focus(object, u, v) {
      const zoom = 2;
      const point = [130, 130];
      const pan = {x: point[0] - (object.x + object.width * u) * zoom, y: point[1] - (object.y + object.height * v) * zoom};
      viewer.diagnostics.setCamera({pan, zoom, animation: false});
      return point;
    }
    window.convertedSample = {viewer, host, selected, focus, cell, node};
    return {cell: cell.id, node: node.id, count: ids.length};
  }, {url, initialUrl: process.env.PATCHMAP_TEST_SCENE_INITIAL
    ? new URL(process.env.PATCHMAP_TEST_SCENE_INITIAL, url).href : url.replace(/\.json$/, '-initial.json')});
  await page.waitForFunction(() => {
    const snapshot = convertedSample.viewer.diagnostics.snapshot();
    return snapshot.stats.frames > 0 && snapshot.assets.length > 0 && snapshot.assets.every(asset => asset.ready);
  });
  const cellPoint = await page.evaluate(async () => {
    const {viewer, cell, focus} = convertedSample;
    const point = focus(cell, .27, .77);
    await new Promise(resolve => requestAnimationFrame(resolve));
    const readback = document.createElement('canvas');
    readback.width = viewer.diagnostics.canvas.width;
    readback.height = viewer.diagnostics.canvas.height;
    const context = readback.getContext('2d');
    context.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
    return {point, pixel: [...context.getImageData(...point, 1, 1).data]};
  });
  assert.ok(cellPoint.pixel.every((channel, i) => Math.abs(channel - [57, 89, 175, 255][i]) <= 2), JSON.stringify(cellPoint));
  await page.mouse.click(...cellPoint.point);
  const sample = await page.evaluate(async () => {
    const {viewer, node, focus} = convertedSample;
    const point = focus(node, .5, .5);
    await new Promise(resolve => requestAnimationFrame(resolve));
    const canvas = document.createElement('canvas');
    canvas.width = viewer.diagnostics.canvas.width;
    canvas.height = viewer.diagnostics.canvas.height;
    const context = canvas.getContext('2d');
    const radius = 24;
    const [x, y] = point;
    const read = () => {
      context.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
      return context.getImageData(x - radius, y - radius, 2 * radius, 2 * radius).data;
    };
    const snapshot = viewer.diagnostics.snapshot();
    const visible = read();
    const image = viewer.objects.get(node.id).appearance.elements.find(e => e.kind === 'image' && e.visible !== false);
    const show = async visible => {
      viewer.objects.update(node.id, {elements:{update:[{id:image.id, visible}]}});
      await new Promise(resolve => requestAnimationFrame(resolve));
    };
    await show(false);
    const hidden = read();
    await show(true);
    let ink = 0;
    for (let i = 0; i < visible.length; i += 4) {
      if (visible[i] !== hidden[i] || visible[i+1] !== hidden[i+1] || visible[i+2] !== hidden[i+2]) ink++;
    }
    return {point, ink, objects: snapshot.objects.length, assetCount: snapshot.assets.length};
  });
  assert.equal(sample.objects, probes.count);
  assert.ok(sample.assetCount > 0 && sample.ink > 0, JSON.stringify(sample));
  await page.mouse.click(...sample.point);
  const picked = await page.evaluate(() => {
    const {viewer, host, selected} = convertedSample;
    viewer.dispose();
    host.remove();
    delete window.convertedSample;
    return selected;
  });
  assert.deepEqual(picked, [probes.cell, probes.node]);
  return {...sample, pixel: cellPoint.pixel, picked};
}

async function verifyValueQueue(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.createElement('div');
    host.style.cssText = 'width:200px;height:100px';
    document.body.append(host);
    let sequence = 0;
    let time = performance.now();
    const callbacks = new Map();
    const request = requestAnimationFrame;
    const cancel = cancelAnimationFrame;
    const clock = performance.now;
    window.requestAnimationFrame = callback => { callbacks.set(++sequence, callback); return sequence; };
    window.cancelAnimationFrame = id => callbacks.delete(id);
    const ids = ['A', 'B', 'C'];
    const frames = [];
    const viewer = createDiagnosticViewer(host, {
      structure: ids.map((id, index) => ({kind: 'object', id, placement: {x: index * 44, y: 0}, bounds: {width: 40, height: 40}})),
      appearance: {
        definitions: {tile: {elements: [
          {id: 'base', kind: 'rect'},
          {id: 'bar', kind: 'rect', frame: {heightFraction: 0}},
          {id: 'text', kind: 'text', text: ""},
        ]}},
        layoutView: {scene: ids.map(ref => ({ref, definition: 'tile'}))},
      },
      initialCamera: {pan: {x: 20, y: 20}, zoom: 1}, backend: window.patchmapBackend,
      onFrame: frame => frames.push(frame.applied.map(([id]) => id)),
    });
    function step() {
      time += 16;
      for (const [id, callback] of [...callbacks]) {
        if (callbacks.delete(id)) callback(time);
      }
    }
    try {
      viewer.objects.updateMany(ids.map(objectId => ({objectId, animate: false, elements:{update: [{id:"bar",frame:{heightFraction:.1}},{id:"text",text:'old'}]}})));
      await window.waitForCanvas(viewer);
      step();
      frames.length = 0;
      let budgetTime = performance.now();
      Object.defineProperty(performance, 'now', {value: () => budgetTime += 3, configurable: true});
      const start = viewer.diagnostics.stats.elementRefreshes;
      viewer.objects.updateMany(ids.map(objectId => ({objectId, animate: false, elements:{update: [{id:"bar",frame:{heightFraction:.5}},{id:"text",text:'pending'}]}})));
      step();
      const first = viewer.diagnostics.snapshot().objects;
      const elementUpdates = viewer.diagnostics.stats.elementRefreshes - start;
      viewer.objects.updateMany([
        {objectId: 'B', animate: false, elements:{update: [{id:"bar",frame:{heightFraction:.8}}]}},
        {objectId: 'A', animate: false, elements:{update: [{id:"bar",frame:{heightFraction:.7}}]}},
      ]);
      step();
      const second = viewer.diagnostics.snapshot().objects;
      step();
      step();
      const last = viewer.diagnostics.snapshot().objects;
      return {frames, first, second, last, elementUpdates, pendingFrames: callbacks.size};
    } finally {
      viewer.dispose();
      host.remove();
      Object.defineProperty(performance, 'now', {value: clock, configurable: true});
      window.requestAnimationFrame = request;
      window.cancelAnimationFrame = cancel;
    }
  });
  assert.deepEqual(result.frames, [['A'], ['B'], ['C'], ['A']]);
  assert.deepEqual(result.first[0].display, {base:{id:'base',kind:'rect'},bar:{id:'bar',kind:'rect',frame:{heightFraction:.5}},text:{id:'text',kind:'text',text:'pending'}});
  assert.deepEqual(result.first[1].display, {base:{id:'base',kind:'rect'},bar:{id:'bar',kind:'rect',frame:{heightFraction:.1}},text:{id:'text',kind:'text',text:'old'}});
  assert.deepEqual(result.second[1].display, {base:{id:'base',kind:'rect'},bar:{id:'bar',kind:'rect',frame:{heightFraction:.8}},text:{id:'text',kind:'text',text:'pending'}});
  assert.deepEqual(result.last.map(item => item.display.bar.frame.heightFraction), [.7, .8, .5]);
  assert.equal(result.elementUpdates, 2);
  assert.equal(result.pendingFrames, 0);
  return {order: result.frames.flat(), elementUpdates: result.elementUpdates};
}

async function verifyBulkValueQueue(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'width:200px;height:100px';
    const originals = {requestAnimationFrame, cancelAnimationFrame, now: performance.now};
    const callbacks = new Map();
    const submissions = [];
    let time = performance.now();
    let sequence = 0;
    window.requestAnimationFrame = callback => { callbacks.set(++sequence, callback); return sequence; };
    window.cancelAnimationFrame = id => callbacks.delete(id);
    function step() {
      time += 16;
      for (const [id, callback] of [...callbacks]) if (callbacks.delete(id)) callback(time);
    }
    const ids = Array.from({length: 1040}, (_, index) => 'offscreen-' + index);
    const order = [...ids, 'first-view', 'panned-view'];
    const viewer = createDiagnosticViewer(host, {
      backend: window.patchmapBackend,
      initialCamera: {pan: {x: 0, y: 0}, zoom: 1},
      structure: order.map(id => ({id, kind: 'object', bounds: {width: 40, height: 40},
        placement: {x: id === 'first-view' ? 30 : id === 'panned-view' ? 10030 : 5000, y: 20}})),
      appearance: {
        definitions: {tile: {elements: [{id: 'bar', kind: 'rect', frame: {heightFraction: 0}}]}},
        layoutView: {scene: order.map(ref => ({ref, definition: 'tile'}))},
      },
      onFrame: frame => submissions.push(frame.applied.map(([id]) => id)),
    });
    try {
      await window.waitForCanvas(viewer);
      step();
      await viewer.ready;
      submissions.length = 0;
      let budgetTime = performance.now();
      Object.defineProperty(performance, 'now', {value: () => ++budgetTime, configurable: true});
      viewer.objects.updateMany(order, {animate: false, elements: {update: [{id: 'bar', frame: {heightFraction: .5}}]}});
      step();
      viewer.diagnostics.setCamera({pan: {x: -10000, y: 0}, zoom: 1, animation: false});
      step();
      Object.defineProperty(performance, 'now', {value: originals.now, configurable: true});
      for (let i = 0; i < 40 && callbacks.size; i++) step();
      const entries = viewer.diagnostics.snapshot().objects;
      return {first: submissions[0], second: submissions[1],
        allApplied: entries.every(entry => entry.display.bar.frame.heightFraction === .5), pending: callbacks.size};
    } finally {
      viewer.dispose();
      host.remove();
      Object.defineProperty(performance, 'now', {value: originals.now, configurable: true});
      window.requestAnimationFrame = originals.requestAnimationFrame;
      window.cancelAnimationFrame = originals.cancelAnimationFrame;
    }
  });
  assert.equal(result.first[0], 'offscreen-0');
  assert.ok(result.first.includes('first-view'), JSON.stringify(result));
  assert.ok(result.second[0].startsWith('offscreen-'));
  assert.ok(result.second.includes('panned-view'), JSON.stringify(result));
  assert.equal(result.allApplied, true);
  assert.equal(result.pending, 0);
  return result;
}

async function verifyBackendFailures(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const {WebGPURenderer} = await import('three/webgpu');
    const rendererPrototype = WebGPURenderer.prototype;
    const originalInit = rendererPrototype.init;
    const originalRender = rendererPrototype.render;
    const ownedGpu = Object.getOwnPropertyDescriptor(navigator, 'gpu');
    const context = HTMLCanvasElement.prototype.getContext;
    const make = backend => {
      const host = document.createElement('div');
      host.style.cssText = 'width:80px;height:80px';
      document.body.append(host);
      const viewer = createDiagnosticViewer(host, {
        backend, structure: [{kind: 'object', id: 'A', placement: {x: 0, y: 0}, bounds: {width: 20, height: 20}}],
        appearance: {definitions: {a: {elements: [{id: 'solid', kind: 'rect'}]}},
          layoutView: {scene: [{ref: 'A', definition: 'a'}]}},
      });
      return {host, viewer};
    };
    const active = [];
    function start(backend) {
      const unit = make(backend);
      active.push(unit);
      return unit;
    }
    try {
      Object.defineProperty(navigator, 'gpu', {value: {requestAdapter: async () => null}, configurable: true});
      const fallback = start('auto');
      await fallback.viewer.ready;
      const adapterFailureFallback = fallback.viewer.diagnostics.stats.backend;
      fallback.viewer.dispose();

      HTMLCanvasElement.prototype.getContext = function(kind, ...options) {
        return kind === 'webgl2' ? null : context.call(this, kind, ...options);
      };
      const broken = start('auto');
      const failure = await broken.viewer.ready.then(() => null, error => error.message);
      const noCanvasAfterFailure = !broken.host.childElementCount && broken.viewer.diagnostics.stats.disposed;

      HTMLCanvasElement.prototype.getContext = context;
      const cancelled = start('webgl2');
      cancelled.viewer.dispose();
      const cancellation = await cancelled.viewer.ready.then(() => null, error => error.message);
      await new Promise(resolve => setTimeout(resolve, 80));
      const noLateMount = !cancelled.host.childElementCount && !cancelled.viewer.diagnostics.stats.frames;
      let injectLoss = true;
      rendererPrototype.init = async function(...args) {
        if (injectLoss) {
          injectLoss = false;
          this.onDeviceLost({api: 'test', message: 'initial loss'});
        }
        return originalInit.apply(this, args);
      };
      const lost = start('webgl2');
      const earlyLoss = await lost.viewer.ready.then(() => null, error => error.message);
      const earlyLossClean = lost.viewer.diagnostics.stats.disposed && !lost.viewer.diagnostics.stats.frames && !lost.host.childElementCount;
      rendererPrototype.init = originalInit;

      let liveRenderer;
      rendererPrototype.render = function(...args) {
        liveRenderer = this;
        return originalRender.apply(this, args);
      };
      const live = start('webgl2');
      await live.viewer.ready;
      liveRenderer.onError({api: 'test', message: 'late error'});
      const asyncErrorClean = live.viewer.diagnostics.stats.disposed && !live.host.childElementCount;
      return {adapterFailureFallback, failure, noCanvasAfterFailure, cancellation, noLateMount,
        earlyLoss, earlyLossClean, asyncErrorClean};
    } finally {
      rendererPrototype.init = originalInit;
      rendererPrototype.render = originalRender;
      HTMLCanvasElement.prototype.getContext = context;
      if (ownedGpu) Object.defineProperty(navigator, 'gpu', ownedGpu);
      else delete navigator.gpu;
      for (const {host, viewer} of active) {
        viewer.dispose();
        host.remove();
      }
    }
  });
  assert.deepEqual(result, {adapterFailureFallback: 'webgl2', failure: 'RENDERER_INIT_FAILED',
    noCanvasAfterFailure: true, cancellation: 'DISPOSED', noLateMount: true,
    earlyLoss: 'RENDERER_DEVICE_LOST: initial loss', earlyLossClean: true, asyncErrorClean: true});
  return result;
}

const baseURL=process.env.PATCHMAP_TEST_URL??`http://127.0.0.1:${process.env.PORT??4319}`;
const expectedRoot=await fs.realpath(new URL('..',import.meta.url));
const identity=await (await fetch(new URL('/__patchmap_test_identity',baseURL))).json();assert.equal(identity.root,expectedRoot,'Refusing to test a server from another worktree');
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-gl=angle','--use-angle=metal']});
const page=await browser.newPage({viewport:{width:1100,height:800},deviceScaleFactor:1}),errors=[];page.on('pageerror',e=>errors.push(e.message));
const mode = process.env.PATCHMAP_TEST_BACKEND ?? 'webgl2';
const artifactDir = process.env.PATCHMAP_TEST_ARTIFACT_DIR ?? 'artifacts';
assert.ok(['webgpu', 'webgl2', 'auto-no-webgpu'].includes(mode), 'Unsupported backend test mode');
const requested = mode === 'auto-no-webgpu' ? 'auto' : mode;
const actual = mode === 'webgpu' ? 'webgpu' : 'webgl2';
await page.addInitScript(mode => {
  if (mode === 'auto-no-webgpu') Object.defineProperty(navigator, 'gpu', {value: undefined, configurable: true});
  window.patchmapBackend = mode === 'auto-no-webgpu' ? 'auto' : mode;
  window.waitForCanvas = async viewer => {
    const deadline = Date.now() + 10000;
    while (!viewer.diagnostics.canvas) {
      if (viewer.diagnostics.stats.disposed) await viewer.ready;
      if (Date.now() > deadline) throw new Error('Viewer initialization timed out');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  };
}, mode);
try{
 await page.goto(new URL('/tests/fixtures/browser.html',baseURL).href);
 await page.evaluate(async backend => {
   const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
   const [fixture, initial] = await Promise.all(['small.json', 'small-initial.json']
     .map(async path => (await fetch(path)).json()));
   const viewer = createDiagnosticViewer(document.querySelector('#map'), {...fixture, backend, capture: true});
   Object.assign(window, {fixture, viewer});
   viewer.objects.updateMany(initial);
   await viewer.ready;
 }, requested);
 await page.waitForTimeout(500);
 assert.equal(await page.evaluate(()=>viewer.diagnostics.stats.backend),actual);
 const initial=await page.evaluate(()=>viewer.diagnostics.snapshot());assert.equal(initial.objects.length,4);assert.equal(initial.objects.find(o=>o.id==='G1.0.2').visible,false);
 await fs.mkdir(artifactDir,{recursive:true});await page.screenshot({path:path.join(artifactDir,'small-viewer.png')});
 await page.evaluate(() => viewer.objects.updateMany([
   {objectId: 'I1', elements: {update: [{id: 'fill', frame: {heightFraction: .85}},
     {id: 'value', text: '85\npts'}, {id: 'status', visible: false}]}},
   {objectId: 'E1', elements: {update: [{id: 'fill', frame: {heightFraction: .5}},
     {id: 'value', text: '50%'}, {id: 'status', visible: false}]}},
 ]));
 await page.waitForTimeout(350);let state=await page.evaluate(()=>viewer.diagnostics.snapshot());assert.equal(state.objects.find(o=>o.id==='I1').display.fill.frame.heightFraction,.85);
 await page.evaluate(() => viewer.objects.update('I1', {elements: {update: [{id: 'fill', frame: {heightFraction: 0}},
   {id: 'value', text: '0\npts'}, {id: 'status', visible: false}]}}));
 await page.waitForTimeout(350);state=await page.evaluate(()=>viewer.diagnostics.snapshot());assert.equal(state.objects.find(o=>o.id==='I1').elements.find(e=>e.id==='fill').height,0);
 await page.evaluate(() => viewer.objects.update('I1', {elements: {update: [{id: 'fill', frame: {heightFraction: null}},
   {id: 'value', text: '데이터 없음'}, {id: 'status', visible: true}]}}));
 await page.waitForTimeout(100);state=await page.evaluate(()=>viewer.diagnostics.snapshot());assert.equal(state.objects.find(o=>o.id==='I1').display.fill.frame.heightFraction,0);assert.equal(state.objects.find(o=>o.id==='I1').elements.find(e=>e.id==='value').text,'데이터 없음');
 await page.evaluate(() => viewer.objects.update('G1.0.2', {visible: true}));
 await page.waitForTimeout(100);state=await page.evaluate(()=>viewer.diagnostics.snapshot());assert.equal(state.objects.find(o=>o.id==='G1.0.2').visible,true);
 const box=await page.locator('#map').boundingBox();
 const nodePoint=await page.evaluate(()=>{const {camera}=viewer.diagnostics.snapshot(),o=viewer.structure.get('I1');return{x:camera.pan.x+(o.placement.x+o.bounds.width/2)*camera.zoom,y:camera.pan.y+(o.placement.y+o.bounds.height/2)*camera.zoom};});
 await page.mouse.click(box.x+nodePoint.x,box.y+nodePoint.y);await page.waitForTimeout(100);assert.equal((await page.evaluate(()=>viewer.diagnostics.snapshot())).selected,'I1');
 await page.mouse.move(box.x+500,box.y+250);await page.mouse.down();await page.mouse.move(box.x+540,box.y+280,{steps:5});await page.mouse.up();await page.mouse.wheel(0,-200);await page.waitForTimeout(200);state=await page.evaluate(()=>viewer.diagnostics.snapshot());assert.ok(state.camera.zoom>initial.camera.zoom);assert.notEqual(state.camera.pan.x,initial.camera.pan.x);
 // A solid red owner then semitransparent blue owner must composite in array order.
 const pixel=await page.evaluate(async()=>{const {createDiagnosticViewer}=await import('/src/diagnostics.mjs');const host=document.createElement('div');host.style='width:100px;height:100px';document.body.append(host);const v=createDiagnosticViewer(host,{backend:window.patchmapBackend,capture:true,pixelRatio:1,initialCamera:{pan:{x:20,y:20},zoom:1},structure:[{kind:'object',id:'A',placement:{x:0,y:0},bounds:{width:40,height:40}},{kind:'object',id:'B',placement:{x:0,y:0},bounds:{width:40,height:40}}],appearance:{definitions:{a:{elements:[{id:'bg',kind:'rect',fill:'#ff0000'}]},b:{elements:[{id:'bg',kind:'rect',fill:'#0000ff',alpha:.5}]}},layoutView:{scene:[{ref:'A',definition:'a'},{ref:'B',definition:'b'}]}}});await v.ready;const c=document.createElement('canvas');c.width=100;c.height=100;const ctx=c.getContext('2d');ctx.drawImage(v.diagnostics.frameCanvas,0,0);const rgba=[...ctx.getImageData(35,35,1,1).data];const hit=v.diagnostics.core.hit(15,15);v.dispose();host.remove();return{rgba,hit};});
 const colorPixel=await page.evaluate(async()=>{const {createDiagnosticViewer}=await import('/src/diagnostics.mjs');const h=document.createElement('div');h.style='width:100px;height:100px';document.body.append(h);const v=createDiagnosticViewer(h,{backend:window.patchmapBackend,capture:true,pixelRatio:1,initialCamera:{pan:{x:20,y:20},zoom:1},structure:[{kind:'object',id:'C',placement:{x:0,y:0},bounds:{width:40,height:40}}],appearance:{definitions:{c:{elements:[{id:'bg',kind:'rect',fill:'#377ad6'}]}},layoutView:{scene:[{ref:'C',definition:'c'}]}}});await v.ready;const c=document.createElement('canvas');c.width=c.height=100;const ctx=c.getContext('2d');ctx.drawImage(v.diagnostics.frameCanvas,0,0);const rgba=[...ctx.getImageData(35,35,1,1).data];v.dispose();h.remove();return rgba;});
 assert.ok(Math.abs(colorPixel[0]-55)<=1&&Math.abs(colorPixel[1]-122)<=1&&Math.abs(colorPixel[2]-214)<=1,JSON.stringify(colorPixel));
 assert.equal(pixel.hit,'B');assert.ok(pixel.rgba[0]>70&&pixel.rgba[0]<200&&pixel.rgba[2]>70&&pixel.rgba[2]<200&&pixel.rgba[1]<20,JSON.stringify(pixel));
 await page.evaluate(() => viewer.dispose());await page.waitForTimeout(150);assert.equal(await page.locator('#map canvas').count(),0);assert.equal(await page.evaluate(()=>viewer.diagnostics.stats.disposed),true);const after=await page.evaluate(()=>viewer.diagnostics.stats.frames);await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>viewer.diagnostics.stats.frames),after);assert.deepEqual(errors,[]);
 await verifyDirectElements(page);
 await verifyConvertedDefaults(page);
 const convertedStructureObjects = await verifyConvertedStructureObjects(page);
 const convertedVariants = await verifyConvertedVariants(page);
 const viewerInterface=await verifyViewerInterface(page);
 const publication=await verifyFramePublication(page);
 const lifecycle=await verifyLifecycle(page);
 const failures=await verifyBackendFailures(page);
 const queue=await verifyValueQueue(page);
 const bulkQueue=await verifyBulkValueQueue(page);
 const ownership = await verifyViewerOwnership(page);
 const backendLifetime = await verifyBackendLifetime(page);
 const reentry = await verifyFrameReentry(page);
 const offscreen = await verifyOffscreenRetention(page);
 const orderedImages = await verifyOrderedImages(page);
 const elementMembership = await verifyElementMembership(page);
 assert.equal(elementMembership.backend, actual);
 const elementOrder = [await verifyElementOrder(page), await verifyElementOrder(page, true)];
 assert.ok(elementOrder.every(result => result.backend === actual));
 const svgDensity = await verifySvgDensity(page);
 const runtimeStyles = await verifyRuntimeStyles(page);
 await verifyZoomRules(page);
 const elementOpacity = await verifyElementOpacity(page);
 const {image: lineStrokeImage, ...lineStrokes} = await verifyLineStrokes(page);
 await fs.writeFile(path.join(artifactDir,'line-joins.png'), Buffer.from(lineStrokeImage.split(',')[1], 'base64'));
 const orderedLabels = await verifyOrderedLabels(page);
 const repeatedLabels = await verifyRepeatedLabels(page);
 const depthOcclusion = await verifyDepthOcclusion(page);
 const glyphResources = await verifyGlyphResources(page);
 await verifyLabelDensity(page);
 await verifyLabelDetailAfterReplace(page);
 await verifyLabelCullingAfterPaste(page);
 await verifyEditorReconciliation(page);
 await verifyOutlineAfterPaletteChange(page);
 const glyphLabels = await verifyGlyphLabels(page);
 const textLayout = await verifyTextLayout(page);
 const autoTextFrames = await verifyAutoTextFrames(page);
 const textSpacing = await verifyTextSpacing(page);
 const schemaGeometry = await verifySchemaGeometry(page);
 const schemaHit = await verifySchemaPublishedHit(page);
 const schemaImages = await verifySchemaImageOrientation(page);
 const camera = await verifyCamera(page);
 await verifyGridBorders(page);
 await verifyRectangleStyle(page);
 const selectionGestures = await verifySelectionGestures(page);
 selectionGestures.strokeWidths = await verifySelectionStroke(page);
 selectionGestures.treeOutlines = await verifyTreeSelectionOutlines(page);
 const viewHighlight = await verifyViewHighlight(page);
 assert.deepEqual(errors,[]);
 const convertedFixture=process.env.PATCHMAP_TEST_SCENE
   ? await verifyConvertedSample(page,new URL(process.env.PATCHMAP_TEST_SCENE,baseURL).href) : undefined;
 assert.deepEqual(errors,[]);
 const result={convertedVariants,convertedStructureObjects,viewerInterface,publication,lifecycle,failures,queue,bulkQueue,ownership,backendLifetime,reentry,offscreen,orderedImages,elementMembership,elementOrder,svgDensity,runtimeStyles,elementOpacity,lineStrokes,orderedLabels,repeatedLabels,depthOcclusion,glyphLabels,glyphResources,textLayout,autoTextFrames,textSpacing,schemaGeometry,schemaHit,schemaImages,camera,selectionGestures,viewHighlight,convertedFixture,browser:browser.version(),initial,afterInteraction:state,pixel,colorPixel,disposed:true,pageErrors:errors,scope:'Small viewer correctness and optional actual-map sample', actual, mode};await fs.writeFile(path.join(artifactDir,'browser-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({pass:true,browser:result.browser,pixel,colorPixel,frames:state.stats.frames}));
}finally{await browser.close();}
