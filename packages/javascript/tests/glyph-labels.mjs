import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

// PNGs are authored as whole strings with the existing Canvas font/layout contract.
// No atlas implementation, ignored fixture, or production raster helper is imported.
export async function verifyGlyphLabels(page) {
  const results = [];
  const failures = [];
  const configurations = [
    ...[1, 2].flatMap(pixelRatio => [false, true].map(fit => ({pixelRatio, fit}))),
    {pixelRatio: 1, fit: true, tiny: true},
  ];
  for (const {pixelRatio, fit, tiny = false} of configurations) {
    const result = await page.evaluate(async ({pixelRatio, fit, tiny}) => {
      const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
      const request = window.requestAnimationFrame;
      const cancel = window.cancelAnimationFrame;
      const clock = Object.getOwnPropertyDescriptor(performance, 'now');
      let time = performance.now();
      const callbacks = new Map();
      let serial = 0;
      Object.defineProperty(performance, 'now', {value: () => time, configurable: true});
      window.requestAnimationFrame = callback => { callbacks.set(++serial, callback); return serial; };
      window.cancelAnimationFrame = id => callbacks.delete(id);
      const step = () => {
        time += 16;
        for (const [id, callback] of [...callbacks]) if (callbacks.delete(id)) callback(time);
      };
      const width = 480;
      const height = 300;
      const words = tiny ? ['12.5'] : ['1', '123456', '-12.5', '12.5\nkW', '한국어', '98.7\nkW', '7', '1234567890'.repeat(4)];
      const color = '#b73a1fba';
      const tint = '#82c0f0';
      function png(text) {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = fit && !tiny ? 164 : 128;
        const context = canvas.getContext('2d');
        context.fillStyle = color;
        context.textAlign = 'center';
        const lines = text.split('\n');
        if (fit) {
          context.font = '600 64px sans-serif';
          context.textBaseline = 'alphabetic';
          const metrics = lines.map(line => context.measureText(line));
          const inkWidth = Math.max(1, ...metrics.map(m => m.actualBoundingBoxLeft + m.actualBoundingBoxRight));
          const ascent = Math.max(0, ...metrics.map(m => m.actualBoundingBoxAscent));
          const descent = Math.max(0, ...metrics.map(m => m.actualBoundingBoxDescent));
          const advance = ascent + descent + 10;
          const inkHeight = Math.max(1, ascent + descent + (lines.length - 1) * advance);
          const scale = Math.min(canvas.width * .96 / inkWidth, canvas.height * .96 / inkHeight);
          context.translate(canvas.width / 2, (canvas.height - inkHeight * scale) / 2);
          context.scale(scale, scale);
          lines.forEach((line, index) => {
            const m = metrics[index];
            context.fillText(line, (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2, ascent + index * advance);
          });
        } else {
          context.font = '600 28px sans-serif';
          context.textBaseline = 'middle';
          lines.forEach((line, index) => context.fillText(line, 128, 64 + (index - (lines.length - 1) / 2) * 32, 248));
        }
        return {source: canvas.toDataURL()};
      }
      const frame = tiny ? {width: 4, height: 2} : fit ? {width: 100, height: 64} : {width: 70, height: 32};
      const assets = Object.fromEntries(words.map((text, index) => [index, png(text)]));
      const structure = ['A', 'B'].map((id, index) => ({kind: 'object', id,
        placement: {x: index * 15, y: index * 7}, bounds: {width: 100, height: 64}}));
      const base = {id: 'base', kind: 'rect', fill: {input: 'background'}, opacity: .35,
        visible: {input: 'overlap'}};
      const tail = {id: 'tail', kind: 'rect', fill: '#18c456', opacity: .3,
        frame: {height: 10, anchor: 'bottom'}, visible: {input: 'overlap'}};
      const scene = ['A', 'B'].map(ref => ({ref, definition: 'label'}));
      const hosts = [0, 500].map(left => {
        const host = document.createElement('div');
        host.style.cssText = `position:fixed;left:${left}px;top:0;width:${width}px;height:${height}px;z-index:11000`;
        document.body.append(host);
        return host;
      });
      let viewer;
      let reference;
      const picked = [];
      const reader = document.createElement('canvas');
      reader.width = width * pixelRatio;
      reader.height = height * pixelRatio;
      const context = reader.getContext('2d', {willReadFrequently: true});
      function pixels(unit) {
        context.drawImage(unit.diagnostics.frameCanvas, 0, 0);
        return context.getImageData(0, 0, reader.width, reader.height).data;
      }
      function measure(actual, expected) {
        const w = reader.width;
        const h = reader.height;
        // The renderer's opaque clear color is the same in both independent paths.
        const clear = expected.slice(0, 3);
        const mask = data => {
          const values = new Uint8Array(w * h);
          let left = w, top = h, right = -1, bottom = -1, count = 0;
          for (let i = 0; i < values.length; i++) {
            const offset = i * 4;
            if (Math.max(Math.abs(clear[0] - data[offset]), Math.abs(clear[1] - data[offset + 1]),
                Math.abs(clear[2] - data[offset + 2])) < 12) continue;
            values[i] = 1;
            const x = i % w, y = Math.floor(i / w);
            left = Math.min(left, x); right = Math.max(right, x);
            top = Math.min(top, y); bottom = Math.max(bottom, y); count++;
          }
          return {values, bounds: count ? [left, top, right, bottom] : null, count};
        };
        const a = mask(actual), b = mask(expected);
        const outside = (source, target) => {
          let count = 0;
          for (let i = 0; i < source.length; i++) {
            if (!source[i]) continue;
            const x = i % w, y = Math.floor(i / w);
            let near = false;
            for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1; dx++) {
              if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h && target[i + dy * w + dx]) near = true;
            }
            if (!near) count++;
          }
          return count;
        };
        let interiorColorDelta = 0, interiorPixels = 0, totalDelta = 0;
        for (let i = 0; i < a.values.length; i++) {
          const offset = i * 4;
          const delta = Math.max(Math.abs(actual[offset] - expected[offset]),
            Math.abs(actual[offset + 1] - expected[offset + 1]), Math.abs(actual[offset + 2] - expected[offset + 2]));
          totalDelta += delta;
          // Compare solid interiors; edge/minification differences remain separate metrics.
          if (a.values[i] && b.values[i] && i > w && i < a.values.length - w &&
              [-w, -1, 1, w].every(d => a.values[i + d] && b.values[i + d])) {
            interiorColorDelta = Math.max(interiorColorDelta, delta); interiorPixels++;
          }
        }
        return {actualBounds: a.bounds, expectedBounds: b.bounds, actualInk: a.count, expectedInk: b.count,
          boundDelta: a.bounds && b.bounds ? Math.max(...a.bounds.map((value, i) => Math.abs(value - b.bounds[i]))) : null,
          haloPixels: outside(a.values, b.values), missingPixels: outside(b.values, a.values),
          interiorColorDelta, interiorPixels, meanChannelDelta: totalDelta / a.values.length};
      }
      function update(index, overlap = false) {
        const changes = ['A', 'B'].map((objectId, i) => ({objectId, inputs: {
          label: words[index], background: i ? '#2244cc' : '#d12d38', overlap,
          ...Object.fromEntries(words.map((_, j) => [`show${j}`, index === j])),
        }}));
        viewer.objects.updateMany(changes); reference.objects.updateMany(changes);
      }
      function camera(zoom, clipped = false) {
        for (const unit of [viewer, reference]) unit.diagnostics.setCamera({animation: false, zoom,
          pan: {x: clipped ? width - 50 * zoom : width / 2 - 50 * zoom,
            y: clipped ? -32 * zoom : height / 2 - 32 * zoom}});
      }
      function cleanup() {
        viewer?.dispose(); reference?.dispose(); hosts.forEach(host => host.remove());
        window.requestAnimationFrame = request; window.cancelAnimationFrame = cancel;
        if (clock) Object.defineProperty(performance, 'now', clock); else delete performance.now;
        delete window.glyphLabelsTest;
      }
      window.glyphLabelsTest = {cleanup};
      try {
        const options = {backend: window.patchmapBackend, capture: true, pixelRatio,
          initialCamera: {pan: {x: 20, y: 20}, zoom: 1}};
        viewer = createDiagnosticViewer(hosts[0], {...options,
          document: {schemaVersion: 1, structure, appearance: {definitions: {label: {elements: [base,
            {id: 'title', kind: 'text', text: {input: 'label'}, fill: color, tint, ...(fit ? {fit: 'contain'} : {}), ...(tiny ? {frame} : {})}, tail]}}, layoutView: {scene}}}});
        viewer.on('click', event => picked.push(event.objectId));
        reference = createDiagnosticViewer(hosts[1], {...options, document: {schemaVersion: 1, structure, appearance: {assets,
          definitions: {label: {elements: [base, ...words.map((_, i) => ({id: `image${i}`, kind: 'image',
            asset: String(i), tint, frame, visible: {input: `show${i}`}})), tail]}}, layoutView: {scene}}}});
        for (const unit of [viewer, reference]) unit.objects.update('B', {visible: false});
        update(0); camera(1);
        await Promise.all([window.waitForCanvas(viewer), window.waitForCanvas(reference)]);
        const deadline = Date.now() + 10000;
        while (!reference.diagnostics.snapshot().assets.every(asset => asset.ready)) {
          if (Date.now() > deadline) throw new Error('Glyph PNG oracle did not load');
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        step(); await Promise.all([viewer.ready, reference.ready]);
        if (tiny) {
          // Extremely small authored frames must retain the independent whole-string path.
          // Compare every physical pixel, including glyph padding and position, rather than
          // applying a large-label ink threshold that could discard this subpixel glyph.
          camera(.4); step();
          const actual = pixels(viewer), expected = pixels(reference);
          let differingPixels = 0, maximumChannelDelta = 0;
          for (let offset = 0; offset < actual.length; offset += 4) {
            let delta = 0;
            for (let channel = 0; channel < 4; channel++) {
              delta = Math.max(delta, Math.abs(actual[offset + channel] - expected[offset + channel]));
            }
            maximumChannelDelta = Math.max(maximumChannelDelta, delta);
            if (delta > 2) differingPixels++;
          }
          const sheet = document.createElement('canvas');
          sheet.width = width * 2; sheet.height = height;
          const comparison = sheet.getContext('2d');
          comparison.drawImage(viewer.diagnostics.frameCanvas, 0, 0, width, height);
          comparison.drawImage(reference.diagnostics.frameCanvas, width, 0, width, height);
          return {pixelRatio, fit: 'contain-tiny', backend: viewer.diagnostics.stats.backend, tiny: true,
            authoredFrame: frame, zoom: .4, glyphLabels: viewer.diagnostics.stats.glyphLabels,
            differingPixels, maximumChannelDelta, cases: [], sheet: sheet.toDataURL()};
        }
        const cases = [];
        const sheet = document.createElement('canvas');
        sheet.width = width * 2; sheet.height = height * 3;
        const sheetContext = sheet.getContext('2d');
        for (const [row, zoom] of [.4, 1, 4].entries()) {
          camera(zoom);
          for (let index = 0; index < words.length; index++) {
            update(index); step();
            const metrics = measure(pixels(viewer), pixels(reference));
            cases.push({zoom, text: words[index], ...metrics,
              glyphLabels: viewer.diagnostics.stats.glyphLabels, glyphInstances: viewer.diagnostics.stats.glyphInstances,
              glyphPages: viewer.diagnostics.stats.glyphPages, textUploads: viewer.diagnostics.stats.textUploads});
            if (index === 3) {
              sheetContext.drawImage(viewer.diagnostics.frameCanvas, 0, row * height, width, height);
              sheetContext.drawImage(reference.diagnostics.frameCanvas, width, row * height, width, height);
            }
          }
        }
        camera(4, true); update(3); step();
        cases.push({zoom: 4, text: words[3], clipped: true, ...measure(pixels(viewer), pixels(reference))});
        camera(.3); step();
        update(1); step(); camera(1); step();
        cases.push({zoom: 1, text: words[1], lodReentry: true, ...measure(pixels(viewer), pixels(reference))});
        update(2, true); camera(1);
        for (const unit of [viewer, reference]) unit.objects.update('B', {visible: true});
        step();
        function overlapPixel(unit, x = 208, y = 128) {
          const data = pixels(unit), offset = ((y * pixelRatio) * reader.width + x * pixelRatio) * 4;
          return Array.from(data.slice(offset, offset + 4));
        }
        Object.assign(window.glyphLabelsTest, {step, picked, viewer, reference, overlapPixel});
        return {pixelRatio, fit: fit ? 'contain' : 'default', backend: viewer.diagnostics.stats.backend, cases,
          overlap: {actual: overlapPixel(viewer), expected: overlapPixel(reference)}, sheet: sheet.toDataURL()};
      } catch (error) { cleanup(); throw error; }
    }, {pixelRatio, fit, tiny});
    try {
      const artifactDir = process.env.PATCHMAP_TEST_ARTIFACT_DIR ?? 'artifacts';
      const directory = path.join(artifactDir, 'glyph-labels');
      await fs.mkdir(directory, {recursive: true});
      const prefix = `${result.backend}-dpr${pixelRatio}-${result.fit}`;
      await fs.writeFile(path.join(directory, `${prefix}.png`), Buffer.from(result.sheet.split(',')[1], 'base64'));
      delete result.sheet;
      await fs.writeFile(path.join(directory, `${prefix}.json`), JSON.stringify(result, null, 2));
      if (tiny) {
        assert.equal(result.glyphLabels, 0, '4×2 frame at zoom .4 must use whole-string fallback');
        assert.equal(result.differingPixels, 0, `tiny-frame PNG position/RGB mismatch: ${JSON.stringify(result)}`);
        results.push(result);
        continue;
      }
      for (const observed of result.cases) {
        const description = `${prefix}: ${JSON.stringify(observed)}`;
        if (observed.text === '한국어') assert.equal(observed.glyphLabels, 0, `Korean must use whole-string fallback: ${description}`);
        assert.ok(observed.actualInk > 0 && observed.expectedInk > 0, description);
        assert.ok(observed.boundDelta !== null && observed.boundDelta <= 1, `ink bounds exceed one physical pixel: ${description}`);
        // A one-pixel fringe is tolerated; larger holes/halos are reported and bounded.
        assert.ok(observed.haloPixels <= Math.max(2, observed.expectedInk * .02), `glyph halo: ${description}`);
        assert.ok(observed.missingPixels <= Math.max(2, observed.expectedInk * .02), `glyph clipping/missing ink: ${description}`);
      }
      assert.ok(result.overlap.actual.every((value, i) => Math.abs(value - result.overlap.expected[i]) <= 2), JSON.stringify(result.overlap));
      await page.mouse.click(245, 155);
      await page.mouse.click(745, 155);
      const selection = await page.evaluate(() => {
        const test = glyphLabelsTest;
        test.step();
        return {picked: test.picked, selected: test.viewer.diagnostics.snapshot().selected,
          referenceSelected: test.reference.diagnostics.snapshot().selected,
          actualOutline: test.overlapPixel(test.viewer, 206, 150),
          expectedOutline: test.overlapPixel(test.reference, 206, 150)};
      });
      assert.deepEqual(selection.picked, ['B']);
      assert.equal(selection.selected, 'B');
      assert.equal(selection.referenceSelected, 'B');
      assert.ok(selection.actualOutline.every((value, i) => Math.abs(value - selection.expectedOutline[i]) <= 2), JSON.stringify(selection));
      results.push({...result, selection});
    } catch (error) {
      failures.push(error.message);
      results.push({...result, failure: error.message});
    } finally {
      await page.evaluate(() => window.glyphLabelsTest?.cleanup());
    }
  }
  assert.ok(results.some(result => result.cases.some(observed => observed.glyphLabels > 0)),
    'numeric atlas path was never exercised');
  assert.equal(failures.length, 0, failures.join("\n"));
  return results;
}
