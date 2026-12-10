import assert from 'node:assert/strict';
import {prepareReferenceFont} from './default-font-reference.mjs';

// The oracle uses independently rasterized PNG images.
// It deliberately does not import the batcher or depend on local benchmark artifacts.
export async function verifyOrderedLabels(page) {
  await prepareReferenceFont(page);
  const initial = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const {WebGPURenderer} = await import('three/webgpu');
    const request = window.requestAnimationFrame;
    const cancel = window.cancelAnimationFrame;
    const render = WebGPURenderer.prototype.render;
    const clock = Object.getOwnPropertyDescriptor(performance, 'now');
    const submitted = new WeakMap();
    const drawCalls = new WeakMap();
    WebGPURenderer.prototype.render = function(scene, camera) {
      const value = render.call(this, scene, camera);
      submitted.set(this.domElement, scene);
      drawCalls.set(this.domElement, this.info.render.drawCalls);
      return value;
    };
    const callbacks = new Map();
    let serial = 0;
    let time = performance.now();
    // Keep this tiny visual fixture independent of the regular 2 ms queue budget.
    Object.defineProperty(performance, 'now', {value: () => time, configurable: true});
    window.requestAnimationFrame = callback => { callbacks.set(++serial, callback); return serial; };
    window.cancelAnimationFrame = id => callbacks.delete(id);
    function step() {
      time += 16;
      for (const [id, callback] of [...callbacks]) if (callbacks.delete(id)) callback(time);
    }
    const ids = ['A', 'B', 'C'];
    const words = ['MMMM', 'WWWW', 'IIII'];
    const fill = '#77573c';
    const assets = Object.fromEntries(words.map(text => {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 117;
      const context = canvas.getContext('2d');
      context.fillStyle = fill;
      context.textAlign = 'center';
      context.font = '600 64px "Fira Code Reference", sans-serif';
      context.textBaseline = 'alphabetic';
      const m = context.measureText(text);
      const scale = 14 / 64;
      const ascent = m.actualBoundingBoxAscent * scale;
      const descent = m.actualBoundingBoxDescent * scale;
      context.scale(256 / 70 * scale, 117 / 32 * scale);
      context.fillText(text, 35 / scale + (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2,
        ((32 - ascent - descent) / 2 + ascent) / scale);
      return [text, {source: canvas.toDataURL()}];
    }));
    const structure = [
      {kind: 'object', id: 'A', placement: {x: 10, y: 10}, bounds: {width: 100, height: 64}},
      {kind: 'object', id: 'B', placement: {x: 44, y: 20}, bounds: {width: 100, height: 64}},
      // The rotated third label is clipped by the right/bottom viewport edges.
      {kind: 'object', id: 'C', placement: {x: 190, y: 100, angle: 27}, bounds: {width: 100, height: 64}},
    ];
    const frame = {width: 70, height: 32};
    const base = {id: 'base', kind: 'rect', fill: '#10243b', alpha: .5,
      radius: 6, border: {width: 2, color: '#3ac4d5'}};
    const trailing = {id: 'trailing', kind: 'rect', fill: '#22ff66', alpha: .3,
      frame: {height: 12, anchor: 'bottom'}};
    const scene = ids.map(ref => ({ref, definition: 'panel'}));
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;width:240px;height:180px;z-index:10000';
    document.body.append(host);
    const referenceHost = document.createElement('div');
    referenceHost.style.cssText = 'position:fixed;left:300px;top:0;width:240px;height:180px';
    document.body.append(referenceHost);
    const picked = [];
    let viewer;
    let reference;
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 180;
    const context = canvas.getContext('2d', {willReadFrequently: true});
    function pixels(unit) {
      context.clearRect(0, 0, 240, 180);
      context.drawImage(unit.diagnostics.frameCanvas, 0, 0);
      return new Uint8ClampedArray(context.getImageData(0, 0, 240, 180).data);
    }
    function compare() {
      const actual = pixels(viewer);
      const expected = pixels(reference);
      let differing = 0;
      let maximum = 0;
      for (let i = 0; i < actual.length; i += 4) {
        const delta = Math.max(...actual.slice(i, i + 4).map((value, j) => Math.abs(value - expected[i + j])));
        maximum = Math.max(maximum, delta);
        if (delta > 2) differing++;
      }
      return {differing, maximum};
    }
    function textElements(text, oracle) {
      return oracle ? words.map(word=>({id:`title${word}`,visible:word===text})) : [{id:'title',text}];
    }
    function update(texts) {
      for (const unit of [viewer,reference]) unit.objects.updateMany(ids.map((objectId,index)=>({objectId,elements:{update: textElements(texts[index],unit===reference)}})));
    }
    function camera(zoom) {
      for (const unit of [viewer, reference]) unit.diagnostics.setCamera({animation: false, pan: {x: 20, y: 20}, zoom});
    }
    function textures() {
      const found = new Set();
      for (const child of submitted.get(viewer.diagnostics.canvas).children) child.material?.colorNode?.traverse(node => {
        if (node.isTextureNode && node.value?.isCanvasTexture) found.add(node.value);
      });
      return found;
    }
    function cleanup() {
      viewer?.dispose();
      reference?.dispose();
      host.remove();
      referenceHost.remove();
      window.requestAnimationFrame = request;
      window.cancelAnimationFrame = cancel;
      WebGPURenderer.prototype.render = render;
      if (clock) Object.defineProperty(performance, 'now', clock);
      else delete performance.now;
      delete window.orderedLabelsTest;
    }
    window.orderedLabelsTest = {cleanup};
    try {
      viewer = createDiagnosticViewer(host, {
        backend: window.patchmapBackend, capture: true, pixelRatio: 1, initialCamera: {pan: {x: 20, y: 20}, zoom: 1},
        structure, appearance: {definitions: {panel: {elements: [base,
          {id: 'title', kind: 'text', text: "", fill, frame}, trailing]}}, layoutView: {scene}},
      });
      viewer.on('click', event => picked.push(event.objectId));
      reference = createDiagnosticViewer(referenceHost, {
        backend: window.patchmapBackend, capture: true, pixelRatio: 1, imageAtlas: false,
        initialCamera: {pan: {x: 20, y: 20}, zoom: 1},
        structure, appearance: {assets, definitions: {panel: {elements: [base,
          ...words.map(word => ({id: `title${word}`, kind: 'image', asset: word, frame,
            visible:false})), trailing]}}, layoutView: {scene}},
      });
      const colors = ['#d12d38', '#2244cc', '#188843'];
      for (const unit of [viewer, reference]) unit.objects.updateMany(ids.map((objectId, i) =>
        ({objectId,elements:{update: [...textElements('MMMM',unit===reference),{id:'base',fill:colors[i]}]}})));
      await Promise.all([window.waitForCanvas(viewer), window.waitForCanvas(reference)]);
      const deadline = Date.now() + 10000;
      while (!reference.diagnostics.snapshot().assets.every(asset => asset.ready)) {
        if (Date.now() > deadline) throw new Error('Ordered-label PNG oracle did not load');
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      step();
      await Promise.all([viewer.ready, reference.ready]);
      const first = compare();
      const sharedDrawCalls = drawCalls.get(viewer.diagnostics.canvas);
      const expected = pixels(reference);
      // An overlap pixel in transparent glyph padding still contains both backgrounds.
      const overlap = Array.from(expected.slice((45 * 240 + 70) * 4, (45 * 240 + 70) * 4 + 4));
      // Hide only oracle glyphs: the full comparison must contain real colored ink.
      reference.objects.updateMany(ids.map(objectId => ({objectId, elements: {update: textElements('',true)}})));
      step();
      const empty = pixels(reference);
      let ink = 0;
      let clippedInk = 0;
      for (let i = 0; i < empty.length; i += 4) {
        if (Math.max(...expected.slice(i, i + 3).map((value, j) => Math.abs(value - empty[i + j]))) <= 8) continue;
        ink++;
        if ((i / 4) % 240 > 220 && Math.floor(i / 4 / 240) > 140) clippedInk++;
      }
      update(['MMMM', 'MMMM', 'MMMM']);
      step();
      Object.assign(window.orderedLabelsTest, {viewer, reference, step, compare, update, camera, textures, picked, pixels,
        drawCalls: () => drawCalls.get(viewer.diagnostics.canvas)});
      return {first, overlap, ink, clippedInk, sharedTextures: textures().size, sharedDrawCalls};
    } catch (error) {
      cleanup();
      throw error;
    }
  });
  try {
    assert.equal(initial.first.differing, 0, `shared-label pixels: ${JSON.stringify(initial)}`);
    assert.ok(initial.ink > 30, `PNG oracle contains no useful glyph interiors: ${JSON.stringify(initial)}`);
    assert.ok(initial.clippedInk > 0, `rotated clipped label contains no visible ink: ${JSON.stringify(initial)}`);
    assert.equal(initial.sharedTextures, 1);
    assert.equal(initial.sharedDrawCalls, 1, 'shared labels and rectangles must submit one ordered draw');
    // 50% red over the clear color, then 50% blue. This also detects reordered owners.
    assert.ok(initial.overlap.every((value, i) => Math.abs(value - [129, 106, 178, 255][i]) <= 2), JSON.stringify(initial.overlap));
    const transitions = await page.evaluate(() => {
      const test = orderedLabelsTest;
      const result = {};
      for (const [name, texts] of [
        ['sameLengthReplacement', ['WWWW', 'WWWW', 'WWWW']],
        ['majorityOutlier', ['WWWW', 'IIII', 'WWWW']],
        ['allDistinctFallback', ['MMMM', 'WWWW', 'IIII']],
        ['sharedAgain', ['WWWW', 'WWWW', 'WWWW']],
      ]) {
        test.update(texts);
        test.step();
        result[name] = {...test.compare(), drawCalls: test.drawCalls()};
      }
      const oldTextures = test.textures();
      let releases = 0;
      for (const texture of oldTextures) texture.addEventListener('dispose', () => releases++);
      test.camera(.3);
      test.step();
      // Oracle images do not implement text LOD, so hide them explicitly.
      test.reference.objects.updateMany(['A', 'B', 'C'].map(objectId => ({objectId, elements: {update: ['MMMM','WWWW','IIII'].map(word=>({id:`title${word}`,visible:false}))}})));
      test.step();
      result.lodHidden = {...test.compare(), retained: test.textures().size, releases};
      test.update(['MMMM', 'MMMM', 'MMMM']);
      // Updating an oracle image while LOD is hidden is immaterial; only compare reentry.
      test.camera(1);
      test.step();
      result.lodReentry = test.compare();
      test.viewer.objects.update('B', {visible: false});
      test.reference.objects.update('B', {visible: false});
      test.step();
      result.hidden = test.compare();
      test.update(['IIII', 'IIII', 'IIII']);
      test.viewer.objects.update('B', {visible: true});
      test.reference.objects.update('B', {visible: true});
      test.step();
      result.showCurrent = test.compare();
      return result;
    });
    for (const [name, comparison] of Object.entries(transitions)) {
      assert.equal(comparison.differing, 0, `${name}: ${JSON.stringify(comparison)}`);
    }
    assert.equal(transitions.sameLengthReplacement.drawCalls, 1);
    // The outlier keeps its own draw between two ordered compatible runs.
    assert.equal(transitions.majorityOutlier.drawCalls, 3);
    // Three independent labels separate four rectangle runs.
    assert.equal(transitions.allDistinctFallback.drawCalls, 7);
    assert.equal(transitions.sharedAgain.drawCalls, 1);
    assert.equal(transitions.lodHidden.retained, 0, 'hidden mixed material retains a label map');
    assert.equal(transitions.lodHidden.releases, 1);
    // B's structural transparent area wins over A, and its selection outline is ordered last.
    await page.mouse.click(115, 65);
    await page.mouse.click(415, 65);
    const selected = await page.evaluate(() => {
      const test = orderedLabelsTest;
      test.step();
      return {picked: test.picked, selected: test.viewer.diagnostics.snapshot().selected, comparison: test.compare()};
    });
    assert.deepEqual(selected.picked, ['B']);
    assert.equal(selected.selected, 'B');
    assert.equal(selected.comparison.differing, 0, `selection trailing rect: ${JSON.stringify(selected)}`);
    const repeated = await page.evaluate(() => {
      const test = orderedLabelsTest;
      const texts = ['MMMM', 'WWWW', 'IIII'];
      const ids = ['A', 'B', 'C'];
      test.update(texts);
      for (const unit of [test.viewer, test.reference]) {
        unit.objects.updateMany(ids.map((objectId, index) => ({objectId, elements: {add: [{
          id: 'repeated',
          ...(unit === test.reference ? {kind: 'image', asset: texts[index]} :
            {kind: 'text', text: texts[index], fill: '#77573c'}),
          frame: {width: 70, height: 32, x: 4, y: -3},
        }]}})));
      }
      test.step();
      const batched = {...test.compare(), drawCalls: test.drawCalls()};
      // Reassign textures inside the same palette without changing its membership.
      test.update(['WWWW', 'IIII', 'MMMM']);
      test.step();
      const reassigned = {...test.compare(), drawCalls: test.drawCalls()};
      test.viewer.objects.update('B', {visible: false});
      test.reference.objects.update('B', {visible: false});
      test.step();
      return {batched, reassigned, hidden: test.compare()};
    });
    assert.equal(repeated.batched.drawCalls, 1);
    assert.equal(repeated.reassigned.drawCalls, 1);
    for (const [stage, result] of Object.entries(repeated)) {
      assert.equal(result.differing, 0, `repeated raster labels ${stage}: ${JSON.stringify(result)}`);
    }
    return {shared: true, sharedDrawCalls: initial.sharedDrawCalls, colorAndAlpha: true, overlap: initial.overlap, inkPixels: initial.ink,
      clippedInkPixels: initial.clippedInk, sameLengthReplacement: true,
      majorityOutlier: transitions.majorityOutlier, allDistinctFallback: transitions.allDistinctFallback,
      sharedAgain: true, lodReentry: true, hiddenRelease: true, showCurrent: true, selected: 'B'};
  } finally {
    await page.evaluate(() => window.orderedLabelsTest?.cleanup());
  }
}
