import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

// Expected strings and sizes are authored independently of the production layout.
export async function verifyTextLayout(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const color = '#123456';
    const cases = [
      {id: 'fixed', text: '12.5', font: {size: 10}, width: 100, height: 64, expected: ['12.5'], size: 10},
      {id: 'range', text: '123456', font: {size: {min: 8, max: 20}}, width: 100, height: 40, expected: ['123456'], range: true},
      {id: 'word', text: '12 34 56', font: {size: 12}, wrap: 'word', width: 40, height: 64, expected: ['12 34', '56'], size: 12},
      {id: 'char', text: '123456', font: {size: 12}, wrap: 'char', width: 20, height: 64, expected: ['12', '34', '56'], size: 12},
      {id: 'ellipsis', text: '1234567890', font: {size: 12}, overflow: 'ellipsis', width: 30, height: 30, expected: ['12…'], size: 12},
      {id: 'row-ellipsis', text: '12\n34\n56', font: {size: 12}, overflow: 'ellipsis', width: 40, height: 30, expected: ['12', '34…'], size: 12},
      {id: 'clip', text: '1234567890', font: {size: 18}, width: 30, height: 20, expected: ['1234567890'], size: 18},
      {id: 'korean', text: '가나다라', font: {size: 12}, wrap: 'char', fitAlign: 'left-top', width: 30, height: 64, expected: ['가나', '다라'], size: 12},
      {id: 'range-clip', text: '1234567890', font: {size: {min: 14, max: 20}}, width: 30, height: 20, expected: ['1234567890'], size: 14},
      {id: 'old-contain', text: '12.5\nkW', fit: 'contain', width: 100, height: 64, legacy: true},
      {id: 'new-contain', text: '12.5\nkW', font: {size: 'contain'}, width: 100, height: 64, legacy: true},
      {id: 'new-breaks', text: '12.5\r\nkW', font: {size: 'contain'}, width: 100, height: 64,
        expected: ['12.5', 'kW'], legacy: true},
    ];
    const hosts = [0, 650].map(left => {
      const host = document.body.appendChild(document.createElement('div'));
      host.style.cssText = `position:fixed;left:${left}px;top:0;width:640px;height:330px;z-index:12000`;
      return host;
    });
    const placement = index => ({x: index % 4 * 150, y: Math.floor(index / 4) * 100});
    const documentFor = (reference, resized) => {
      const assets = {};
      const structure = cases.map((item, index) => ({kind: 'object', id: item.id, placement: placement(index),
        bounds: {width: resized && ['fixed', 'range'].includes(item.id) ? 40 : item.width, height: item.height}}));
      const scene = cases.map((item, index) => {
        const definition = reference ? {kind: 'image', id: 'label', asset: item.id} : {kind: 'text', id: 'label',
          text: item.text, fill: {input: 'color'}, ...(item.font ? {font: item.font} : {}),
          ...(item.fit ? {fit: item.fit} : {}), ...(item.wrap ? {wrap: item.wrap} : {}),
          ...(item.overflow ? {overflow: item.overflow} : {}), ...(item.fitAlign ? {fitAlign: item.fitAlign} : {})};
        if (reference) assets[item.id] = {source: png(item, structure[index].bounds)};
        return {ref: item.id, definition: {elements: [definition]}};
      });
      return {schemaVersion: 1, structure, appearance: {...(reference ? {assets} : {}), layoutView: {scene}}};
    };
    function png(item, bounds) {
      const canvas = document.createElement('canvas');
      const longest = Math.max(bounds.width, bounds.height);
      canvas.width = Math.max(1, Math.round(bounds.width / longest * 256));
      canvas.height = Math.max(1, Math.round(bounds.height / longest * 256));
      const context = canvas.getContext('2d');
      context.fillStyle = color;
      context.font = '600 64px sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'alphabetic';
      if (item.legacy) {
        const lines = item.expected ?? item.text.split('\n');
        const metrics = lines.map(line => context.measureText(line));
        const ascent = Math.max(...metrics.map(m => m.actualBoundingBoxAscent));
        const descent = Math.max(...metrics.map(m => m.actualBoundingBoxDescent));
        const width = Math.max(...metrics.map(m => m.actualBoundingBoxLeft + m.actualBoundingBoxRight));
        const advance = ascent + descent + 10;
        const height = ascent + descent + (lines.length - 1) * advance;
        const scale = Math.min(canvas.width * .96 / width, canvas.height * .96 / height);
        context.translate(canvas.width / 2, (canvas.height - height * scale) / 2);
        context.scale(scale, scale);
        lines.forEach((line, i) => context.fillText(line,
          (metrics[i].actualBoundingBoxLeft - metrics[i].actualBoundingBoxRight) / 2, ascent + i * advance));
      } else {
        let size = item.size;
        if (item.range) {
          const m = context.measureText(item.text);
          size = Math.max(8, Math.min(20, bounds.height / 1.25,
            bounds.width / Math.max(m.width, m.actualBoundingBoxLeft + m.actualBoundingBoxRight) * 64));
        }
        const scale = size / 64;
        const metrics = item.expected.map(line => context.measureText(line));
        const ascent = Math.max(...metrics.map(m => m.actualBoundingBoxAscent)) * scale;
        const descent = Math.max(...metrics.map(m => m.actualBoundingBoxDescent)) * scale;
        const inkWidth = Math.max(...metrics.map(m => m.actualBoundingBoxLeft + m.actualBoundingBoxRight)) * scale;
        const inkHeight = ascent + descent + (item.expected.length - 1) * size * 1.25;
        const center = item.fitAlign === 'left-top' ? inkWidth / 2 : bounds.width / 2;
        const top = item.fitAlign === 'left-top' ? 0 : Math.max(0, bounds.height - inkHeight) / 2;
        context.scale(canvas.width / bounds.width * scale, canvas.height / bounds.height * scale);
        item.expected.forEach((line, i) => context.fillText(line,
          center / scale + (metrics[i].actualBoundingBoxLeft - metrics[i].actualBoundingBoxRight) / 2,
          (top + ascent + i * size * 1.25) / scale));
      }
      return canvas.toDataURL();
    }
    let viewer, reference;
    const options = {backend: window.patchmapBackend, capture: true, pixelRatio: 1,
      initialCamera: {pan: {x: 20, y: 15}, zoom: 1}};
    const stages = [];
    async function referenceFor(resized) {
      reference?.dispose();
      reference = createDiagnosticViewer(hosts[1], {...options, document: documentFor(true, resized)});
      await reference.ready;
      const deadline = Date.now() + 10000;
      while (!reference.diagnostics.snapshot().assets.every(asset => asset.ready)) {
        if (Date.now() > deadline) throw Error('Text layout PNG oracle did not load');
        await new Promise(requestAnimationFrame);
      }
      // Asset-ready precedes the frame that displays that asset.
      await new Promise(requestAnimationFrame);
    }
    const reader = document.createElement('canvas');
    reader.width = 640; reader.height = 330;
    const context = reader.getContext('2d', {willReadFrequently: true});
    function pixels(unit) {
      context.drawImage(unit.diagnostics.frameCanvas, 0, 0);
      return context.getImageData(0, 0, 640, 330).data;
    }
    function compare(actual, expected, region) {
      const clear = expected.slice(0, 3);
      function ink(data) {
        const mask = new Uint8Array(640 * 330);
        let count = 0;
        for (let i = 0; i < mask.length; i++) if ((!region ||
            (i % 640 >= region.x && i % 640 < region.x + region.width &&
              Math.floor(i / 640) >= region.y && Math.floor(i / 640) < region.y + region.height)) &&
            Math.max(...[0, 1, 2].map(c => Math.abs(data[i * 4 + c] - clear[c]))) > 12) {
          mask[i] = 1; count++;
        }
        return {mask, count};
      }
      const a = ink(actual), b = ink(expected);
      function outside(source, target) {
        let count = 0;
        for (let i = 0; i < source.length; i++) if (source[i]) {
          const x = i % 640, y = Math.floor(i / 640);
          let found = false;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            if (x + dx >= 0 && x + dx < 640 && y + dy >= 0 && y + dy < 330 && target[i + dy * 640 + dx]) found = true;
          }
          if (!found) count++;
        }
        return count;
      }
      return {actualInk: a.count, expectedInk: b.count, extra: outside(a.mask, b.mask), missing: outside(b.mask, a.mask)};
    }
    try {
      viewer = createDiagnosticViewer(hosts[0], {...options, document: documentFor(false, false)});
      viewer.objects.updateMany(cases.map(item => ({objectId: item.id, inputs: {color}})));
      await viewer.ready;
      await referenceFor(false);
      for (const [stage, resized, fill] of [['atlas', false, color], ['canvas', false, 'rgb(18, 52, 86)'], ['resized-atlas', true, color]]) {
        const frame = viewer.diagnostics.stats.frames;
        viewer.objects.updateMany(cases.map(item => ({objectId: item.id, inputs: {color: fill},
          ...(resized && ['fixed', 'range'].includes(item.id) ? {bounds: {width: 40, height: item.height}} : {})})));
        if (stage !== 'atlas') {
          const deadline = Date.now() + 10000;
          while (viewer.diagnostics.stats.frames === frame) {
            if (Date.now() > deadline) throw Error('Text policy frame did not settle');
            await new Promise(requestAnimationFrame);
          }
        }
        if (resized) await referenceFor(true);
        const actual = pixels(viewer), expected = pixels(reference);
        const observations = cases.map((item, index) => ({id: item.id, ...compare(actual, expected,
          {x: placement(index).x + 18, y: placement(index).y + 13,
            width: (resized && ['fixed', 'range'].includes(item.id) ? 40 : item.width) + 4, height: item.height + 4})}));
        stages.push({stage, ...compare(actual, expected), cases: observations, glyphLabels: viewer.diagnostics.stats.glyphLabels,
          textUploads: viewer.diagnostics.stats.textUploads});
      }
      const sheet = document.createElement('canvas');
      sheet.width = 1280; sheet.height = 330;
      const output = sheet.getContext('2d');
      output.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
      output.drawImage(reference.diagnostics.frameCanvas, 640, 0);
      return {backend: viewer.diagnostics.stats.backend, stages, sheet: sheet.toDataURL()};
    } finally {viewer?.dispose(); reference?.dispose(); hosts.forEach(host => host.remove());}
  });
  const directory = path.join(process.env.PATCHMAP_TEST_ARTIFACT_DIR ?? 'artifacts', 'text-layout');
  await fs.mkdir(directory, {recursive: true});
  await fs.writeFile(path.join(directory, `${result.backend}.png`), Buffer.from(result.sheet.split(',')[1], 'base64'));
  delete result.sheet;
  result.policyCache = await verifyTextPolicyCache(page);
  await fs.writeFile(path.join(directory, `${result.backend}.json`), JSON.stringify(result, null, 2));
  for (const stage of result.stages) {
    for (const observed of stage.cases) {
      const description = JSON.stringify({stage: stage.stage, ...observed});
      assert.ok(observed.actualInk > 0 && observed.expectedInk > 0, description);
      assert.ok(observed.extra <= Math.max(2, observed.expectedInk * .02), `text layout halo: ${description}`);
      assert.ok(observed.missing <= Math.max(2, observed.expectedInk * .02), `text layout missing ink: ${description}`);
    }
    if (stage.stage === 'canvas') assert.equal(stage.glyphLabels, 0, 'CSS colors must exercise the whole-string raster');
    else assert.ok(stage.glyphLabels >= 4, 'fixed/range/wrapped numeric labels must exercise the atlas');
  }
  return result;
}

export async function verifyTextPolicyCache(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const policies = [
      {id: 'default', wrap: 'word'},
      {id: 'legacy-contain', fit: 'contain', wrap: 'word'},
      {id: 'contain', font: {size: 'contain'}, wrap: 'word'},
      {id: 'fixed-default', font: {size: 14}, wrap: 'word'},
    ];
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:520px;height:110px;z-index:12000';
    let viewer;
    try {
      viewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, capture: true, pixelRatio: 1,
        initialCamera: {pan: {x: 20, y: 20}, zoom: 1}, document: {schemaVersion: 1,
          structure: policies.map((policy, index) => ({kind: 'object', id: policy.id,
            placement: {x: index * 120, y: 0}, bounds: {width: 100, height: 64}})),
          appearance: {layoutView: {scene: policies.map(({id, ...policy}) => ({ref: id, definition: {elements: [
            {id: 'label', kind: 'text', text: '12 34', fill: {input: 'color'}, ...policy},
          ]}}))}}}});
      const update = color => viewer.objects.updateMany(policies.map(({id}) => ({objectId: id, inputs: {color}})));
      update('#123456');
      await viewer.ready;
      const canvas = document.createElement('canvas');
      canvas.width = 520; canvas.height = 110;
      const context = canvas.getContext('2d', {willReadFrequently: true});
      function sample(stage) {
        context.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
        const regions = policies.map((_, index) => context.getImageData(20 + index * 120, 20, 100, 64).data);
        const equal = (a, b) => regions[a].every((value, index) => value === regions[b][index]);
        function inkHeight(index) {
          let first = 64, last = -1;
          const clear = regions[index].slice(0, 3);
          for (let pixel = 0; pixel < 6400; pixel++) {
            if ([0, 1, 2].every(channel => Math.abs(regions[index][pixel * 4 + channel] - clear[channel]) < 12)) continue;
            first = Math.min(first, Math.floor(pixel / 100));
            last = Math.max(last, Math.floor(pixel / 100));
          }
          return Math.max(0, last - first + 1);
        }
        return {stage, defaultMatchesFixed: equal(0, 3), containMatchesLegacy: equal(1, 2),
          policiesDiffer: !equal(0, 1), defaultInkHeight: inkHeight(0), containInkHeight: inkHeight(1),
          glyphLabels: viewer.diagnostics.stats.glyphLabels, textUploads: viewer.diagnostics.stats.textUploads};
      }
      const atlas = sample('atlas');
      const frame = viewer.diagnostics.stats.frames;
      update('rgb(18, 52, 86)');
      const deadline = Date.now() + 10000;
      while (viewer.diagnostics.stats.frames === frame) {
        if (Date.now() > deadline) throw Error('Text policy cache frame did not settle');
        await new Promise(requestAnimationFrame);
      }
      return {backend: viewer.diagnostics.stats.backend, stages: [atlas, sample('canvas')]};
    } finally {viewer?.dispose(); host.remove();}
  });
  for (const stage of result.stages) {
    const description = JSON.stringify(stage);
    assert.equal(stage.defaultMatchesFixed, true, `default size must equal explicit 14: ${description}`);
    assert.equal(stage.containMatchesLegacy, true, `contain aliases must agree: ${description}`);
    assert.equal(stage.policiesDiffer, true, `contain and default size must not collide: ${description}`);
    assert.ok(stage.defaultInkHeight > 0 && stage.containInkHeight > stage.defaultInkHeight * 2, description);
  }
  assert.equal(result.stages[0].glyphLabels, 4, 'all four policies must exercise the numeric atlas');
  assert.equal(result.stages[1].glyphLabels, 0, 'all four policies must exercise Canvas');
  assert.equal(result.stages[1].textUploads - result.stages[0].textUploads, 2,
    'equivalent policies must share two Canvas textures');
  return result;
}
