import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {verifyWideLabels} from './wide-labels-browser.mjs';
import {prepareReferenceFont} from './default-font-reference.mjs';

// Expected strings and sizes are authored independently of the production layout.
export async function verifyTextLayout(page) {
  await prepareReferenceFont(page);
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const color = '#123456';
    const cases = [
      {id: 'fixed', text: '12.5', font: {size: 10}, width: 100, height: 64, expected: ['12.5'], size: 10},
      {id: 'range', text: '123456', font: {size: {min: 8, max: 20}}, width: 100, height: 40, expected: ['123456'], range: true},
      {id: 'word', text: '12 34 56', font: {size: 12}, wrap: 'word', align: 'right', width: 40, height: 64, expected: ['12 34', '56'], size: 12},
      {id: 'unbroken', text: '123456', font: {size: 12}, wrap: 'word', width: 20, height: 64, expected: ['123456'], size: 12},
      {id: 'ellipsis', text: '1234567890', font: {size: 12}, overflow: 'ellipsis', width: 30, height: 30, expected: ['123…'], size: 12},
      {id: 'row-ellipsis', text: '12\n34\n56', font: {size: 12}, overflow: 'ellipsis', width: 40, height: 30, expected: ['12', '34…'], size: 12},
      {id: 'clip', text: '1234567890', font: {size: 18}, width: 30, height: 20, expected: ['1234567890'], size: 18},
      {id: 'korean', text: '가나 다라', font: {size: 12}, wrap: 'word', align: 'left-top', width: 30, height: 64, expected: ['가나', '다라'], size: 12},
      {id: 'range-clip', text: '1234567890', font: {size: {min: 14, max: 20}}, width: 30, height: 20, expected: ['1234567890'], size: 14},
      {id: 'default-size', text: '12.5\n°C', width: 100, height: 64, expected: ['12.5', '°C'], size: 14},
      {id: 'ranged', text: '12.5\n°C', font: {size: {min: 8, max: 64}}, width: 100, height: 64, expected: ['12.5', '°C'], fitMultiline: true},
      {id: 'new-breaks', text: '12.5\r\n°C', font: {size: {min: 8, max: 64}}, width: 100, height: 64,
        expected: ['12.5', '°C'], fitMultiline: true},
      {id: 'left-clip', text: 'Pump A with a very long block name\nOK', font: {size: 14}, align: 'left',
        width: 80, height: 42, expected: ['Pump A with a very long block name', 'OK'], size: 14},
      {id: 'right-clip', text: '1234567890123456\n°C', font: {size: 14}, align: 'right',
        width: 38, height: 40, expected: ['1234567890123456', '°C'], size: 14},
      {id: 'ligatures', text: '12--3 4//5 6...7', font: {size: 12},
        width: 124, height: 28, expected: ['12--3 4//5 6...7'], size: 12},
      {id: 'weighted', text: '12.5', font: {size: 10, weight: 400}, width: 100, height: 64, expected: ['12.5'], size: 10},
    ];
    const hosts = [0, 650].map(left => {
      const host = document.body.appendChild(document.createElement('div'));
      host.style.cssText = `position:fixed;left:${left}px;top:0;width:640px;height:330px;z-index:12000`;
      return host;
    });
    const placement = index => ({x: index % 4 * 150, y: Math.floor(index / 4) * 80});
    const documentFor = (reference, resized, weights) => {
      const assets = {};
      const structure = cases.map((item, index) => ({kind: 'object', id: item.id, placement: placement(index),
        bounds: {width: resized && ['fixed', 'range'].includes(item.id) ? 40 : item.width, height: item.height}}));
      const scene = cases.map((item, index) => {
        const definition = reference ? {kind: 'image', id: 'label', asset: item.id} : {kind: 'text', id: 'label',
          text: item.text, fill: '#10243b', ...(item.font ? {font: item.font} : {}),
          ...(item.wrap ? {wrap: item.wrap} : {}),
          ...(item.overflow ? {overflow: item.overflow} : {}), ...(item.align ? {align: item.align} : {})};
        if (reference) assets[item.id] = {source: png(item, structure[index].bounds, weights?.[item.id] ?? item.font?.weight ?? 400)};
        return {ref: item.id, elements: [definition]};
      });
      return {structure, appearance: {...(reference ? {assets} : {}), layoutView: {scene}}};
    };
    function png(item, bounds, weight) {
      const canvas = document.createElement('canvas');
      const longest = Math.max(bounds.width, bounds.height);
      canvas.width = Math.max(1, Math.round(bounds.width / longest * 256));
      canvas.height = Math.max(1, Math.round(bounds.height / longest * 256));
      const context = canvas.getContext('2d');
      context.fillStyle = color;
      context.font = `${weight} 64px "Fira Code Reference", sans-serif`;
      context.textAlign = 'center';
      context.textBaseline = 'alphabetic';
        let size = item.size;
        if (item.range) {
          const m = context.measureText(item.text);
          size = Math.max(8, Math.min(20, bounds.height / 1.25,
            bounds.width / Math.max(m.width, m.actualBoundingBoxLeft + m.actualBoundingBoxRight) * 64));
        }
        if (item.fitMultiline) {
          const measured = item.expected.map(line => context.measureText(line));
          size = Math.max(item.font.size.min, Math.min(item.font.size.max,
            bounds.height / item.expected.length / 1.25,
            bounds.width / Math.max(...measured.map(m => Math.max(m.width, m.actualBoundingBoxLeft + m.actualBoundingBoxRight))) * 64));
        }
        const scale = size / 64;
        const metrics = item.expected.map(line => context.measureText(line));
        const ascent = Math.max(...metrics.map(m => m.actualBoundingBoxAscent)) * scale;
        const descent = Math.max(...metrics.map(m => m.actualBoundingBoxDescent)) * scale;
        const inkHeight = ascent + descent + (item.expected.length - 1) * size * 1.25;
        const top = item.align === 'left-top' ? 0 : Math.max(0, bounds.height - inkHeight) / 2;
        context.scale(canvas.width / bounds.width * scale, canvas.height / bounds.height * scale);
        item.expected.forEach((line, i) => {
          const {actualBoundingBoxLeft: left, actualBoundingBoxRight: right} = metrics[i];
          let x = (bounds.width / scale + left - right) / 2;
          if (item.align?.startsWith('left')) x = left;
          if (item.align === 'right') x = bounds.width / scale - right;
          context.fillText(line, x, (top + ascent + i * size * 1.25) / scale);
        });
      return canvas.toDataURL();
    }
    let viewer, reference;
    let pending = 0;
    const options = {backend: window.patchmapBackend, capture: true, pixelRatio: 1,
      initialCamera: {pan: {x: 20, y: 15}, zoom: 1}};
    const stages = [];
    async function referenceFor(resized, weights) {
      reference?.dispose();
      reference = createDiagnosticViewer(hosts[1], {...options, ...documentFor(true, resized, weights)});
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
      viewer = createDiagnosticViewer(hosts[0], {...options, ...documentFor(false, false),
        onFrame: frame => { pending = frame.pending; }});
      viewer.objects.updateMany(cases.map(item => ({objectId: item.id, elements:{update: [{id:"label",fill:color}]}})));
      await viewer.ready;
      await referenceFor(false);
      for (const [stage, resized, fill, weights = {}] of [
        ['atlas', false, color], ['canvas', false, 'rgb(18, 52, 86)'], ['resized-atlas', true, color],
        ['weight-override', true, color, {fixed: 400, weighted: 700}],
        ['weight-reset', true, color, {fixed: null, weighted: null}],
      ]) {
        const frame = viewer.diagnostics.stats.frames;
        viewer.objects.updateMany(cases.map(item => ({objectId: item.id, elements:{update: [{id:'label',fill,
          ...(Object.hasOwn(weights, item.id) ? {font: {weight: weights[item.id]}} : {})}]},
          ...(resized && ['fixed', 'range'].includes(item.id) ? {bounds: {width: 40, height: item.height}} : {})})));
        if (stage !== 'atlas') {
          const deadline = Date.now() + 10000;
          while (viewer.diagnostics.stats.frames === frame || pending) {
            if (Date.now() > deadline) throw Error('Text policy frame did not settle');
            await new Promise(requestAnimationFrame);
          }
        }
        if (resized) await referenceFor(true, weights);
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
  result.wideLabels = await verifyWideLabels(page);
  await fs.writeFile(path.join(directory, `${result.backend}.json`), JSON.stringify(result, null, 2));
  for (const stage of result.stages) {
    for (const observed of stage.cases) {
      const description = JSON.stringify({stage: stage.stage, ...observed});
      assert.ok(observed.actualInk > 0 && observed.expectedInk > 0, description);
      const tolerance = observed.id === 'ligatures' ? 2 : Math.max(2, observed.expectedInk * .02);
      assert.ok(observed.extra <= tolerance, `text layout halo: ${description}`);
      assert.ok(observed.missing <= tolerance, `text layout missing ink: ${description}`);
    }
    if (stage.stage === 'canvas') assert.equal(stage.glyphLabels, 0, 'CSS colors must exercise the whole-string raster');
    else assert.ok(stage.glyphLabels >= 4, 'fixed/range/wrapped numeric labels must exercise the atlas');
  }
  const [, , resized, override, reset] = result.stages;
  assert.equal(override.glyphLabels, resized.glyphLabels - 1);
  assert.equal(reset.glyphLabels, resized.glyphLabels);
  return result;
}

export async function verifyAutoTextFrames(page) {
  await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:440px;height:200px;z-index:50000';
    const label = {kind:'text', id:'label', text:'', font:{size:16}, fill:'#172331'};
    const documentInput = {
      structure:[
        {id:'tile', kind:'object', placement:{x:20,y:25}, bounds:{width:15,height:10}},
        {id:'offscreen', kind:'object', placement:{x:480,y:25}, bounds:{width:10,height:20}},

{kind:'object', id:'title', placement:{x:40,y:90}},
{kind:'object', id:'note', placement:{x:200,y:90}}
],
      appearance:{layoutView:{scene:[
        {ref:'tile', elements:[{...label, extendHitArea:true,
          frame:{width:'auto',height:'auto',anchor:'left-top'}}]},
        {ref:'offscreen', elements:[{...label, frame:{width:'auto',anchor:'right'}}]},
        {ref:'title', interactive:false, elements:[{...label, id:'content', text:'Area'}]},
        {ref:'note', interactive:false, elements:[{...label, id:'content', frame:{width:37,height:'auto',anchor:'left-top'},
          wrap:'word', overflow:'ellipsis', align:'left-top'}]},
      ]}},
    };
    const viewer = createDiagnosticViewer(host, {...documentInput, backend:window.patchmapBackend,
      capture:true, pixelRatio:1, initialCamera:{pan:{x:0,y:0},zoom:1}, camera:{animate:false}});
    const picks = [];
    viewer.on('click', event => picks.push(event.objectId));
    const canvas = document.createElement('canvas');
    canvas.width = 440;
    canvas.height = 200;
    const context = canvas.getContext('2d', {willReadFrequently:true});
    function inkRows(x, y, w, h) {
      context.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
      const {data} = context.getImageData(x,y,w,h);
      const rows = [];
      for (let row = 0; row < h; row++) {
        for (let column = 0; column < w; column++) {
          const offset = 4 * (row * w + column);
          if (data[offset] < 96 && data[offset+1] < 96 && data[offset+2] < 96) {
            rows.push(y + row);
            break;
          }
        }
      }
      return rows;
    }
    async function submit(change) {
      const frame = viewer.diagnostics.stats.frames;
      change();
      const deadline = performance.now() + 10000;
      while (viewer.diagnostics.stats.frames === frame) {
        if (performance.now() > deadline) throw Error('Auto text frame did not settle');
        await new Promise(requestAnimationFrame);
      }
    }
    viewer.objects.updateMany(['tile','offscreen','note'].map(objectId=>({objectId,elements:{update: [{id:objectId==='note'?'content':'label',text:'1'}]}})));
    window.autoTextFrames = {host, viewer, picks, inkRows, submit,
      update: rows => submit(() => viewer.objects.updateMany(rows))};
    await viewer.ready;
  });
  try {
    await page.mouse.click(63, 33);
    const result = await page.evaluate(async () => {
      const {viewer, inkRows, update} = window.autoTextFrames;
      const before = {offscreen:inkRows(330,20,110,40).length, note:inkRows(195,88,60,60),
        title:inkRows(39,88,66,25).length};
      const firstBounds = viewer.diagnostics.core.viewBounds({targets:'note'});
      await update([
        {objectId:'tile', elements:{update: [{id:"label",text:'12345678'}]}},
        {objectId:'offscreen', elements:{update: [{id:"label",text:'1234567890'.repeat(2)}]}},
        {objectId:'note', elements:{update: [{id:"content",text:'ABC DEF GHI'}]}},
      ]);
      return {before, firstBounds, after:{offscreen:inkRows(330,20,110,40).length,
        note:inkRows(195,88,60,70)}, lastBounds:viewer.diagnostics.core.viewBounds({targets:'note'}),
        owner:viewer.structure.get('tile').bounds};
    });
    await page.mouse.click(63, 33);
    await page.evaluate(() => window.autoTextFrames.update([{objectId:'tile', elements:{update: [{id:"label",text:null}]}}]));
    await page.mouse.click(63, 33);
    const picks = await page.evaluate(() => window.autoTextFrames.picks);
    assert.deepEqual(picks, [null, 'tile', null]);
    assert.deepEqual(result.owner, {width:15,height:10});
    assert.ok(result.before.title > 0);
    assert.equal(result.before.offscreen, 0);
    assert.ok(result.after.offscreen > 0, 'a growing offscreen label must enter the viewport');
    assert.ok(result.before.note.length > 0 && result.before.note.every(row => row < 110));
    for (const start of [90,110,130]) {
      assert.ok(result.after.note.some(row => row >= start && row < start + 20), 'auto height must show each wrapped row');
    }
    assert.deepEqual(result.firstBounds, {left:200, top:90, right:237, bottom:110});
    assert.deepEqual(result.lastBounds, {left:200, top:90, right:237, bottom:150});
    result.fit = await page.evaluate(async () => {
      const {viewer, submit} = window.autoTextFrames;
      await submit(() => viewer.camera.fit('note', {padding:16}));
      return viewer.camera.getState();
    });
    assert.ok(Math.abs(result.fit.center[0] - 218.5) < 1e-9);
    assert.ok(Math.abs(result.fit.center[1] - 120) < 1e-9);
    assert.ok(Math.abs(result.fit.zoom - (200 - 32) / 60) < 1e-9);
    return result;
  } finally {
    await page.evaluate(() => {
      window.autoTextFrames.viewer.dispose();
      window.autoTextFrames.host.remove();
      delete window.autoTextFrames;
    });
  }
}

export async function verifyTextSpacing(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:240px;height:160px;z-index:50000';
    const viewer = createDiagnosticViewer(host, {
      backend: window.patchmapBackend, capture: true, pixelRatio: 1,
      initialCamera:{pan:{x:0,y:0}, zoom:1},
      structure:[{kind:'object', id:'note', placement:{x:30,y:30}}],
      appearance:{layoutView:{scene:[{ref:'note', elements:[
        {kind:'text', id:'label', text:'123\n123', align:'left-top', font:{size:16}, fill:'#123456'},
      ]}]}},
    });
    const readback = document.createElement('canvas');
    readback.width = 240;
    readback.height = 160;
    const context = readback.getContext('2d', {willReadFrequently:true});
    function inspect() {
      context.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
      const {data} = context.getImageData(0, 0, 240, 160);
      const rows = [];
      let left = 240, right = -1;
      for (let y = 0; y < 160; y++) {
        let ink = false;
        for (let x = 0; x < 240; x++) {
          const offset = 4 * (y * 240 + x);
          if (data[offset] > 70 || data[offset + 1] > 110 || data[offset + 2] > 135) continue;
          ink = true;
          left = Math.min(left, x);
          right = Math.max(right, x);
        }
        if (ink && !rows.some(start => y - start < 14)) rows.push(y);
      }
      return {rows, width: right - left + 1, bounds: viewer.diagnostics.core.viewBounds({targets:'note'}),
        glyphLabels: viewer.diagnostics.stats.glyphLabels};
    }
    async function change(patch) {
      const before = viewer.diagnostics.stats.frames;
      viewer.objects.update('note', {elements:{update:[{id:'label', ...patch}]}});
      while (viewer.diagnostics.stats.frames === before) await new Promise(requestAnimationFrame);
      return inspect();
    }
    try {
      await viewer.ready;
      const original = inspect();
      const atlas = await change({lineHeight:31, letterSpacing:6});
      const canvas = await change({fill:'rgb(18,52,86)'});
      const canvasBase = await change({lineHeight:null,letterSpacing:null});
      const reset = await change({fill:null, lineHeight:null, letterSpacing:null});
      const korean = await change({text:'한e\u0301글\n한e\u0301글', font:{weight:400}});
      const trackedKorean = await change({lineHeight:31, letterSpacing:6});
      return {original, atlas, canvas, canvasBase, reset, korean, trackedKorean};
    } finally {viewer.dispose(); host.remove();}
  });
  const {original, atlas, canvas, reset} = result;
  assert.deepEqual(reset, original);
  assert.equal(original.rows[1] - original.rows[0], 20);
  assert.equal(atlas.glyphLabels, 1);
  assert.equal(canvas.glyphLabels, 0);
  for (const observed of [atlas, canvas]) {
    assert.equal(observed.bounds.bottom, 92);
    assert.ok(Math.abs(observed.bounds.right - original.bounds.right - 12) < .2, JSON.stringify(result));
    assert.ok(Math.abs(observed.rows[1] - observed.rows[0] - 31) <= 1, JSON.stringify(result));
    assert.ok(Math.abs(observed.width - (observed === canvas ? result.canvasBase.width : original.width) - 12) <= 2, JSON.stringify(result));
  }
  assert.equal(result.trackedKorean.glyphLabels, 0);
  assert.ok(Math.abs(result.trackedKorean.bounds.right - result.korean.bounds.right - 12) < .2, JSON.stringify(result));
  assert.ok(Math.abs(result.trackedKorean.rows[1] - result.trackedKorean.rows[0] - 31) <= 1, JSON.stringify(result));
  return result;
}

export async function verifyTextPolicyCache(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const policies = [
      {id: 'default', wrap: 'word'},
      {id: 'ranged-defaults', font: {size: {min: 8, max: 64}}, wrap: 'word', overflow: 'clip', align: 'center'},
      {id: 'ranged', font: {size: {min: 8, max: 64}}, wrap: 'word'},
      {id: 'fixed-default', font: {size: 14}, wrap: 'word'},
      {id: 'range-order', font: {size: {min: 8, max: 20}}, wrap: 'word'},
      {id: 'range-reordered', font: {size: {max: 20, min: 8}}, wrap: 'word'},
    ];
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:760px;height:110px;z-index:12000';
    let viewer;
    try {
      viewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, capture: true, pixelRatio: 1,
        initialCamera: {pan: {x: 20, y: 20}, zoom: 1}, structure: policies.map((policy, index) => ({kind: 'object', id: policy.id,
            placement: {x: index * 120, y: 0}, bounds: {width: 100, height: 64}})),
          appearance: {layoutView: {scene: policies.map(({id, ...policy}) => ({ref: id, elements: [
            {id: 'label', kind: 'text', text: '12 34', fill: '#10243b', ...policy},
          ]}))}}});
      const update = color => viewer.objects.updateMany(policies.map(({id}) => ({objectId: id, elements:{update: [{id:"label",fill:color}]}})));
      update('#123456');
      await viewer.ready;
      const canvas = document.createElement('canvas');
      canvas.width = 760; canvas.height = 110;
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
        return {stage, defaultMatchesFixed: equal(0, 3), rangedMatchesExplicitDefaults: equal(1, 2),
          rangeMatchesReordered: equal(4, 5), rangeDiffers: !equal(0, 4) && !equal(1, 4),
          policiesDiffer: !equal(0, 1), defaultInkHeight: inkHeight(0), rangedInkHeight: inkHeight(1),
          glyphLabels: viewer.diagnostics.stats.glyphLabels, textUploads: viewer.diagnostics.stats.textUploads};
      }
      const atlas = sample('atlas');
      const frame = viewer.diagnostics.stats.frames;
      update('rgb(18, 52, 86)');
      const deadline = Date.now() + 10000;
      // Canvas fallbacks are prepared over multiple frames under the work budget.
      // Compare policies only after all six labels have left the numeric atlas.
      while (viewer.diagnostics.stats.frames === frame || viewer.diagnostics.stats.glyphLabels !== 0) {
        if (Date.now() > deadline) throw Error('Text policy cache frame did not settle');
        await new Promise(requestAnimationFrame);
      }
      return {backend: viewer.diagnostics.stats.backend, stages: [atlas, sample('canvas')]};
    } finally {viewer?.dispose(); host.remove();}
  });
  for (const stage of result.stages) {
    const description = JSON.stringify(stage);
    assert.equal(stage.defaultMatchesFixed, true, `default size must equal explicit 14: ${description}`);
    assert.equal(stage.rangedMatchesExplicitDefaults, true, `equivalent ranged policies must agree: ${description}`);
    assert.equal(stage.rangeMatchesReordered, true, `range property order must not affect pixels: ${description}`);
    assert.equal(stage.rangeDiffers, true, `range policy must differ with other sizes: ${description}`);
    assert.equal(stage.policiesDiffer, true, `ranged and default size must differ: ${description}`);
    assert.ok(stage.defaultInkHeight > 0 && stage.rangedInkHeight > stage.defaultInkHeight * 2, description);
  }
  assert.equal(result.stages[0].glyphLabels, 6, 'all six policies must exercise the numeric atlas');
  assert.equal(result.stages[1].glyphLabels, 0, 'all six policies must exercise Canvas');
  assert.equal(result.stages[1].textUploads - result.stages[0].textUploads, 3,
    'equivalent policies must share three Canvas textures');
  return result;
}
