import assert from 'node:assert/strict';
import {mkdir, realpath, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

// Independent oracle: dim each element's authored alpha, preserving paint order.
// A flattened screenshot alpha would incorrectly dim overlapping body/bar pixels once.
export async function verifyViewHighlight(page) {
  return page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const check = (condition, message, detail) => {
      if (!condition) throw new Error(message + (detail === undefined ? '' : ': ' + JSON.stringify(detail)));
    };
    const equal = (a, b, message) => check(JSON.stringify(a) === JSON.stringify(b), message, {a, b});
    const saved = {request: window.requestAnimationFrame, cancel: window.cancelAnimationFrame,
      now: Object.getOwnPropertyDescriptor(performance, 'now')};
    let now = performance.now(), serial = 0;
    const callbacks = new Map();
    window.requestAnimationFrame = fn => {callbacks.set(++serial, fn); return serial;};
    window.cancelAnimationFrame = id => callbacks.delete(id);
    Object.defineProperty(performance, 'now', {configurable: true, value: () => now});
    const advance = (ms = 16) => {
      now += ms;
      for (const [id, fn] of [...callbacks]) if (callbacks.delete(id)) fn(now);
    };
    const units = [];
    const mount = options => {
      const host = document.body.appendChild(document.createElement('div'));
      host.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:220px;z-index:10000';
      const viewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, capture: true, pixelRatio: 1,
        initialCamera: {pan: {x: 0, y: 0}, zoom: 1}, camera: {animate: false}, ...options});
      const unit = {viewer, host};
      units.push(unit);
      return viewer;
    };
    const canvas = document.createElement('canvas');
    canvas.width = 320; canvas.height = 220;
    const context = canvas.getContext('2d', {willReadFrequently: true});
    const pixels = viewer => {
      context.clearRect(0, 0, 320, 220);
      context.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
      return context.getImageData(0, 0, 320, 220).data;
    };
    const pixel = (viewer, x, y) => Array.from(pixels(viewer).slice((y * 320 + x) * 4, (y * 320 + x) * 4 + 4));
    const close = (actual, expected, message) => check(actual.every((v, i) => Math.abs(v - expected[i]) <= 2), message, {actual, expected});
    const compare = (actual, expected, message) => {
      const a = pixels(actual), b = pixels(expected);
      let maxDelta = 0, differing = 0;
      const examples = [];
      for (let i = 0; i < a.length; i += 4) {
        const delta = Math.max(...[0, 1, 2, 3].map(channel => Math.abs(a[i + channel] - b[i + channel])));
        maxDelta = Math.max(maxDelta, delta);
        if (delta > 2) {
          differing++;
          if (examples.length < 8) examples.push({x: i / 4 % 320, y: Math.floor(i / 4 / 320), a: Array.from(a.slice(i, i + 4)), b: Array.from(b.slice(i, i + 4))});
        }
      }
      check(differing === 0, message, {maxDelta, differing, examples});
      return {maxDelta, differing};
    };
    const waitCanvas = async viewer => {
      const deadline = Date.now() + 10000;
      while (!viewer.diagnostics.canvas) {
        if (viewer.diagnostics.stats.disposed) await viewer.ready;
        check(Date.now() < deadline, 'canvas initialization timeout');
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    };
    const initialize = async (...viewers) => {
      await Promise.all(viewers.map(waitCanvas));
      advance();
      await Promise.all(viewers.map(v => v.ready));
    };
    const result = {};
    try {
      const ids = ['A', 'B', 'C', 'D'];
      const image = alpha => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><path fill="#00ffff" fill-opacity="${alpha}" d="M0 0h16v16H0z"/></svg>`);
      const elements = [
        {id: 'body', kind: 'rect', fill: '#ff0000', border: {width: 4, color: '#00ff00'}},
        {id: 'bar', kind: 'rect', fill: '#10243b', frame: {inset: 8, heightFraction: 0, anchor: 'bottom'}},
        {id: 'number', kind: 'text', text: '', fill: '#ffffff', frame: {y: 6, width: 52, height: 18, anchor: 'top'}},
        {id: 'korean', kind: 'text', text: '', fill: '#ffffff80',
          frame: {y: 27, width: 52, height: 16, anchor: 'top'}},
        {id: 'icon', kind: 'image', asset: 'icon', frame: {y: 46, width: 16, height: 16, anchor: 'top'}},
      ];
      const structure = [...ids.map((id, i) => ({kind: 'object', id, placement: {x: 10 + i * 90, y: 20}, bounds: {width: 60, height: 80}})),
        {kind: 'connection', id: 'wire', links: [{source: 'A', target: 'B'}]},
        {kind: 'polyline', id: 'decoration', points: [[10, 130], [250, 130]]}];
      const appearance = factors => ({assets: Object.fromEntries(ids.map(id => ['icon' + id, {source: image(.5 * (factors[id] ?? 1))}])),
        definitions: Object.fromEntries(ids.map(id => [id, {elements: elements.map(element => {
          const copy = structuredClone(element), factor = factors[id] ?? 1;
          if (copy.kind === 'rect') copy.alpha = (copy.alpha ?? 1) * factor;
          else if (copy.kind === 'text') {
            const alpha = copy.fill.length === 9 ? Number.parseInt(copy.fill.slice(7), 16) / 255 : 1;
            copy.fill = copy.fill.slice(0, 7) + Math.round(alpha * factor * 255).toString(16).padStart(2, '0');
          } else copy.asset = 'icon' + id;
          return copy;
        })}])),
        layoutView: {scene: [...ids.map(ref => ({ref, definition: ref, interactive: ref !== 'D'})),
          {ref: 'wire', kind: 'line', color: '#0000ff', width: 3},
          {ref: 'decoration', kind: 'line', color: '#ff00ff', width: 4}]}});
      const changes = ids.map(objectId => ({objectId, elements:{update: [{id:"bar",frame:{heightFraction:1},fill:'#ff0000'},{id:"number",text:'12.5'},{id:"korean",text:'측정값'}]}}));
      const selections = [], hovers = [];
      const viewer = mount({structure, appearance: appearance({})});
      viewer.on('click', event => selections.push(event.objectId));
      viewer.on('hover', event => hovers.push(event.objectId));
      viewer.on('selectionchange', event => selections.push(event.source));
      const reference = mount({structure, appearance: appearance({B: .32, C: .32, D: .32})});
      for (const v of [viewer, reference]) v.objects.updateMany(changes);
      const input = ['A'];
      viewer.highlight.set(input, {dimMultiplier: .32});
      input.push('B'); // Caller mutation must not change the queued target set.
      await initialize(viewer, reference);
      if (window.patchmapBackend !== 'auto') equal(viewer.diagnostics.stats.backend, window.patchmapBackend, 'requested backend must actually render');
      const deadline = Date.now() + 10000;
      while (![viewer, reference].every(v => v.diagnostics.snapshot().assets.every(asset => asset.ready))) {
        check(Date.now() < deadline, 'image initialization timeout');
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      advance();
      result.elements = compare(viewer, reference, 'element alpha oracle: border, bars, numeric atlas, Korean canvas and image');
      check(viewer.diagnostics.stats.glyphLabels > 0 && viewer.diagnostics.stats.glyphInstances > 0, 'numeric labels must actually use the glyph atlas', viewer.diagnostics.stats);
      check(viewer.diagnostics.stats.textUploads > viewer.diagnostics.stats.glyphPages, 'Korean labels must use Canvas textures', viewer.diagnostics.stats);
      const clear = pixel(viewer, 310, 210);
      // B's red body and red bar overlap here, outside its labels, icon and relation.
      const composite = 1 - (1 - .32) ** 2;
      close(pixel(viewer, 112, 90), [255 * composite + clear[0] * (1 - composite), clear[1] * (1 - composite), clear[2] * (1 - composite), 255],
        'each overlapping element must be dimmed before compositing');
      close(pixel(viewer, 292, 90), pixel(viewer, 112, 90), 'nonselectable equipment must still be dimmed');
      close(pixel(viewer, 101, 25), [clear[0] * .68, 255 * .32 + clear[1] * .68, clear[2] * .68, 255], 'border alpha');
      const baseCamera = viewer.diagnostics.snapshot().camera;
      const baseLines = [pixel(viewer, 85, 60), pixel(viewer, 80, 130)];
      const frames = viewer.diagnostics.stats.frames;
      viewer.highlight.set(['A', 'A'], {dimMultiplier: .32}); advance();
      equal(viewer.diagnostics.stats.frames, frames, 'equivalent set must not request another frame');
      const preserved = pixels(viewer).slice();
      for (const [ids, dimMultiplier] of [[['A', 1], .2], [[''], .2], [['B'], NaN], [['B'], -1], [['B'], 1.01]]) {
        let rejected = false;
        try {viewer.highlight.set(ids, {dimMultiplier});} catch {rejected = true;}
        check(rejected, 'invalid highlight must reject the whole call');
      }
      advance();
      check(pixels(viewer).every((value, i) => value === preserved[i]), 'invalid call must retain previous published state');

      // All changes happen before the next submission; the first submitted pixels must use B.
      viewer.highlight.set(['A'], {dimMultiplier: .1});
      viewer.highlight.clear();
      viewer.highlight.set(['B'], {dimMultiplier: 0});
      advance();
      equal(pixel(viewer, 22, 90), clear, 'last-before-submit must dim A');
      close(pixel(viewer, 112, 90), [255, 0, 0, 255], 'last-before-submit must retain B');
      equal(pixel(viewer, 202, 90), clear, 'last-before-submit must dim C');
      equal([pixel(viewer, 85, 60), pixel(viewer, 80, 130)], baseLines, 'relations and independent decorations must stay unchanged');
      equal(viewer.diagnostics.snapshot().camera, baseCamera, 'highlight must preserve camera');
      equal(selections, [], 'highlight must not emit selection events');
      const beforeHit = viewer.diagnostics.core.hit(22, 90);
      equal(beforeHit, 'A', 'zero opacity must retain core hit eligibility');
      // The reference host covers the viewer; dispatch real DOM pointer events to its canvas.
      for (const type of ['pointermove', 'pointerdown', 'pointerup']) viewer.diagnostics.canvas.dispatchEvent(new PointerEvent(type,
        {bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, clientX: 22, clientY: 90,
          button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerdown' ? 1 : 0}));
      equal(viewer.selection.get(), ['A'], 'zero-opacity owner remains a pointer target');
      check(hovers.includes('A'), 'zero-opacity owner remains hoverable', hovers);
      advance();
      const selectedStroke = pixel(viewer, 11, 75);
      close(selectedStroke, [239, 108, 0, 255], 'selection stroke must remain undimmed');
      const eventCount = selections.length;
      viewer.highlight.set(['missing-id'], {dimMultiplier: .32}); advance();
      equal(selections.length, eventCount, 'highlight must preserve actual selection and events');
      equal(viewer.selection.get(), ['A'], 'highlight must not change selected IDs');
      equal(pixel(viewer, 11, 75), selectedStroke, 'selection stroke must not follow highlight');
      viewer.selection.clear(); advance();

      // Visibility, LOD and latest runtime values must survive highlight rehydration.
      viewer.objects.update('C', {visible: false});
      viewer.highlight.set(['A'], {dimMultiplier: .32});
      viewer.objects.updateMany([{objectId: 'C', elements:{update: [{id:"bar",frame:{heightFraction:.25},fill:'#0000ff'},{id:"number",text:'98.7'},{id:"korean",text:'최신값'}]}}]); advance();
      equal(pixel(viewer, 202, 90), clear, 'highlight must not reveal hidden nodes');
      viewer.objects.update('C', {visible: true}); advance();
      const changed = viewer.diagnostics.snapshot().objects.find(node => node.id === 'C');
      equal(changed.display.bar.frame.heightFraction, .25, 'rehydration must consume latest input');
      equal(changed.elements.find(element => element.id === 'korean').text, '최신값', 'rehydrated Korean label');
      viewer.diagnostics.setCamera({pan: {x: 0, y: 0}, zoom: .2, animation: false}); advance();
      check(!viewer.diagnostics.snapshot().objects.find(node => node.id === 'C').elements.find(e => e.id === 'number').visible, 'numeric LOD exit');
      viewer.objects.updateMany([{objectId: 'C', elements:{update: [{id:"number",text:'77.7'},{id:"korean",text:'재진입'}]}}]); advance();
      viewer.diagnostics.setCamera({pan: {x: 0, y: 0}, zoom: 1, animation: false}); advance();
      const returned = viewer.diagnostics.snapshot().objects.find(node => node.id === 'C');
      equal(returned.elements.find(e => e.id === 'number').text, '77.7', 'LOD return must use latest numeric label');
      equal(returned.elements.find(e => e.id === 'korean').text, '재진입', 'LOD return must use latest canvas label');
      const latest = [{objectId: 'C', elements:{update: [{id:"bar",frame:{heightFraction:.25},fill:'#0000ff'},{id:"number",text:'77.7'},{id:"korean",text:'재진입'}]}}];
      reference.objects.updateMany(latest); advance();
      // The continuously visible reference animates; the rehydrated bar is already at its target.
      advance(200);
      compare(viewer, reference, 'visibility and LOD reentry must retain current alpha');
      viewer.highlight.clear();
      const undimmed = mount({structure, appearance: appearance({})});
      undimmed.objects.updateMany([...changes, ...latest]);
      await initialize(undimmed); advance();
      // All instances use the already resolved image source, but await its independent load.
      while (!undimmed.diagnostics.snapshot().assets.every(asset => asset.ready)) await new Promise(resolve => setTimeout(resolve, 10));
      advance();
      compare(viewer, undimmed, 'clear must restore current values, text and colors');
      viewer.highlight.set(['missing-id'], {dimMultiplier: 0}); advance();
      equal(pixel(viewer, 22, 90), clear, 'missing IDs must dim all rendered nodes');
      viewer.highlight.set([], {dimMultiplier: .32}); advance();
      compare(viewer, undimmed, 'empty set must clear highlight');
      // The caller recomputes the union: removing A leaves the shared target B from filter B.
      viewer.highlight.set(['A', 'B'], {dimMultiplier: 0}); advance();
      viewer.highlight.set(['B', 'C'], {dimMultiplier: 0}); advance();
      equal(pixel(viewer, 22, 90), clear, 'filter union replacement must remove A');
      close(pixel(viewer, 112, 90), [255, 0, 0, 255], 'filter union replacement must preserve shared B');
      const unionFrames = viewer.diagnostics.stats.frames;
      viewer.highlight.set(['C', 'B', 'B'], {dimMultiplier: 0}); advance();
      equal(viewer.diagnostics.stats.frames, unionFrames, 'reordered equivalent union must not request a frame');
      result.runtime = {lastBeforeSubmit: true, noExtraFrame: true, zeroOpacityHitAndHover: true,
        selectionStroke: true, linesAndDecorations: true, visibilityAndLod: true, latestInputsAndClear: true};

      const shared = 'grid.0.0';
      const documentV1 = {structure: [
        {kind: 'grid', id: 'grid', rows: 1, columns: 3, placement: {x: 8, y: 8},
          cellBounds: {width: 24, height: 14}, gap: {x: 6, y: 0}},
        {kind: 'connection', id: 'first', links: [{source: shared, target: 'grid.0.1'}]},
        {kind: 'connection', id: 'second', links: [{source: shared, target: 'grid.0.2'}]},

{kind:'object', id:'note', placement:{x: 8, y: 60}, bounds:{width: 24, height: 14}}
], appearance: {definitions: {node: {elements: [{id: 'body', kind: 'rect', fill: '#000000'}]}},
        layoutView: {scene: [{ref: 'grid', definition: 'node'},
          {ref:'note', interactive:false, elements:[{id:'content', kind: 'rect', fill: '#000000'}]}]},
        treeView: {roots: ['first', 'second'], defaultNode: {definition: 'node', size: {width: 24, height: 14}}}}};
      const layout = mount({...documentV1, view: 'layoutView'});
      const tree = mount({...documentV1, view: 'treeView'});
      await initialize(layout, tree);
      const occurrences = tree.diagnostics.snapshot().objects.filter(node => tree.diagnostics.core.selectionId(node.id) === shared)
        .map(node => tree.diagnostics.core.object(node.id));
      equal(occurrences.length, 2, 'shared logical ID must have two actual tree occurrences');
      const centers = () => occurrences.map(node => pixel(tree, Math.floor(node.x + node.width / 2), Math.floor(node.y + node.height / 2)));
      layout.highlight.set(['grid.0.1','note'], {dimMultiplier: 0});
      tree.highlight.set([shared], {dimMultiplier: 0}); advance();
      equal(centers(), [[0, 0, 0, 255], [0, 0, 0, 255]], 'every tree occurrence must use logical highlight ID');
      equal(pixel(layout, 20, 15), clear, 'view highlight sets must remain independent');
      equal(pixel(layout, 50, 15), [0, 0, 0, 255], 'layout retains its distinct target');
      equal(pixel(layout, 20, 67), [0, 0, 0, 255], 'explicitly retained standalone rectangle must not be dimmed');
      tree.highlight.set(['grid'], {dimMultiplier: 0}); advance();
      equal(centers(), [clear, clear], 'grid ID must not implicitly expand to cell IDs');
      tree.highlight.set(['first'], {dimMultiplier: 0}); advance();
      const connection = tree.diagnostics.core.object('first');
      equal(pixel(tree, Math.floor(connection.x + 12), Math.floor(connection.y + 7)), [0, 0, 0, 255], 'connection rendered as a tree node is highlightable');
      const connectionEdge = pixel(tree, Math.floor(connection.x + connection.width + 1), Math.floor(connection.y + connection.height / 2));
      tree.highlight.clear(); advance();
      equal(pixel(tree, Math.floor(connection.x + connection.width + 1), Math.floor(connection.y + connection.height / 2)), connectionEdge,
        'tree inter-node line must remain unchanged');
      result.tree = {duplicateOccurrences: 2, independentViews: true, noGridExpansion: true, connectionNode: true, unchangedEdges: true};
      return result;
    } finally {
      for (const {viewer, host} of units) {viewer.dispose(); host.remove();}
      window.requestAnimationFrame = saved.request;
      window.cancelAnimationFrame = saved.cancel;
      if (saved.now) Object.defineProperty(performance, 'now', saved.now); else delete performance.now;
    }
  });
}

export async function verifyLateHighlightImage(page) {
  const url = '/__highlight_late.svg';
  let complete;
  await page.route('**' + url, route => new Promise(resolve => {
    complete = () => route.fulfill({contentType: 'image/svg+xml', body:
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><path fill="#00ffff" fill-opacity=".5" d="M0 0h16v16H0z"/></svg>'}).then(resolve);
  }));
  try {
    await page.evaluate(async url => {
      const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
      const host = document.body.appendChild(document.createElement('div'));
      host.style.cssText = 'position:fixed;left:0;top:0;width:80px;height:80px';
      const viewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, capture: true, pixelRatio: 1,
        initialCamera: {pan: {x: 0, y: 0}, zoom: 1},
        structure: [{kind: 'object', id: 'image', placement: {x: 20, y: 20}, bounds: {width: 30, height: 30}}],
        appearance: {assets: {icon: {source: url}}, definitions: {icon: {elements: [{id: 'image', kind: 'image', asset: 'icon'}]}},
          layoutView: {scene: [{ref: 'image', definition: 'icon'}]}}});
      window.lateHighlight = {viewer, host};
      await viewer.ready;
      const before = viewer.diagnostics.stats.frames;
      viewer.highlight.set(['not-image'], {dimMultiplier: .32});
      while (viewer.diagnostics.stats.frames === before) await new Promise(requestAnimationFrame);
    }, url);
    assert.ok(complete, 'late image request must already be waiting');
    await complete();
    await page.waitForFunction(() => lateHighlight.viewer.diagnostics.snapshot().assets[0]?.ready);
    const result = await page.evaluate(async () => {
      const {viewer} = lateHighlight;
      await new Promise(requestAnimationFrame);
      const reader = document.createElement('canvas'); reader.width = reader.height = 80;
      const context = reader.getContext('2d');
      const sample = () => {context.drawImage(viewer.diagnostics.frameCanvas, 0, 0); return Array.from(context.getImageData(30, 30, 1, 1).data);};
      const dimmed = sample();
      const before = viewer.diagnostics.stats.frames;
      viewer.highlight.clear();
      while (viewer.diagnostics.stats.frames === before) await new Promise(requestAnimationFrame);
      return {dimmed, cleared: sample()};
    });
    const expected = alpha => [250 * (1 - alpha), 250 + 5 * alpha, 250 + 5 * alpha, 255];
    for (const [name, alpha] of [['dimmed', .16], ['cleared', .5]]) {
      assert.ok(result[name].every((channel, i) => Math.abs(channel - expected(alpha)[i]) <= 2), JSON.stringify({name, result}));
    }
    return result;
  } finally {
    await page.evaluate(() => {window.lateHighlight?.viewer.dispose(); window.lateHighlight?.host.remove(); delete window.lateHighlight;});
    await page.unroute('**' + url);
  }
}

export async function verifyFixtureHighlight(page, fixture) {
  const result = await page.evaluate(async fixture => {
    const response = await fetch(fixture);
    if (!response.ok) throw new Error('Missing external v1 fixture: ' + fixture);
    const documentV1 = await response.json();
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const {crossGridCase} = await import('/tests/cross-grid-fixture.mjs');
    const expected = crossGridCase(documentV1);
    const {cell, connection} = expected;
    const results = [];
    for (const view of ['layoutView', 'treeView']) {
      const host = document.body.appendChild(document.createElement('div'));
      host.style.cssText = 'position:fixed;left:0;top:0;width:600px;height:400px;z-index:10000';
      const picks = [];
      const viewer = createDiagnosticViewer(host, {...documentV1, view, backend: window.patchmapBackend,
        capture: true, pixelRatio: 1, camera: {animate: false}});
      viewer.on('click', event => picks.push(event.objectId));
      try {
        await viewer.ready;
        const members = viewer.structure.serialMembersOf(connection);
        const groups = [...new Set(members.map(id => id.replace(/\.\d+\.\d+$/, '')))];
        if (JSON.stringify(members) !== JSON.stringify(expected.members) || viewer.structure.parentOf(connection) !== expected.parent) {
          throw new Error('Unexpected cross-grid path or parent');
        }
        const nextFrame = async action => {
          const before = viewer.diagnostics.stats.frames;
          action();
          const deadline = Date.now() + 20000;
          while (viewer.diagnostics.stats.frames === before) {
            if (Date.now() > deadline) throw new Error('external highlight frame timeout');
            await new Promise(requestAnimationFrame);
          }
        };
        const reader = document.createElement('canvas'); reader.width = 600; reader.height = 400;
        const context = reader.getContext('2d', {willReadFrequently: true});
        const pixels = () => {context.drawImage(viewer.diagnostics.frameCanvas, 0, 0); return context.getImageData(0, 0, 600, 400).data;};
        const probe = id => {
          const obj = viewer.diagnostics.core.object(id), angle = obj.angle * Math.PI / 180;
          const dx = obj.width * .18, dy = obj.height * .33;
          return {x: obj.x + dx * Math.cos(angle) - dy * Math.sin(angle), y: obj.y + dx * Math.sin(angle) + dy * Math.cos(angle)};
        };
        const center = async id => {
          const p = probe(id);
          await nextFrame(() => viewer.diagnostics.setCamera({pan: {x: 300 - p.x * 2, y: 200 - p.y * 2}, zoom: 2, animation: false}));
        };
        const active = [...members, connection, viewer.structure.parentOf(connection)];
        await nextFrame(() => viewer.selection.set([cell]));
        const selectedCamera = viewer.diagnostics.snapshot().camera;
        await nextFrame(() => viewer.highlight.set(active, {dimMultiplier: 0}));
        if (viewer.selection.get().length !== 1 || JSON.stringify(viewer.diagnostics.snapshot().camera) !== JSON.stringify(selectedCamera)) {
          throw new Error('Real-map highlight changed selection or camera');
        }
        const sample = () => {const data = pixels(), offset = (200 * 600 + 300) * 4; return Array.from(data.slice(offset, offset + 4));};
        // Inspect every member at a fixed visible camera, not only one representative.
        let clearPixels = 0;
        for (const id of members) {
          await center(id);
          const highlighted = sample();
          await nextFrame(() => viewer.highlight.clear());
          const original = sample();
          if (highlighted.some((value, i) => Math.abs(value - original[i]) > 2)) throw new Error('Real member did not retain its original pixel: ' + id);
          await nextFrame(() => viewer.highlight.set([expected.parent], {dimMultiplier: 0}));
          if (sample().some((value, i) => Math.abs(value - highlighted[i]) > 2)) clearPixels++;
          await nextFrame(() => viewer.highlight.set(active, {dimMultiplier: 0}));
        }
        if (clearPixels !== members.length) throw new Error('A highlighted member contributed no probe pixel: ' + clearPixels);
        // Use a different real cell; zero alpha may not remove it from pointer selection.
        const memberSet = new Set(members);
        const dimmed = viewer.diagnostics.snapshot().objects.map(node => viewer.diagnostics.core.selectionId(node.id))
          .find(id => id && /\.\d+\.\d+$/.test(id) && !memberSet.has(id));
        if (!dimmed) throw new Error('No nonmember cell in ' + view);
        await center(dimmed);
        const dimmedPixel = sample();
        const beforeCamera = viewer.diagnostics.snapshot().camera;
        for (const type of ['pointerdown', 'pointerup']) viewer.diagnostics.canvas.dispatchEvent(new PointerEvent(type,
          {bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, clientX: 300, clientY: 200,
            button: 0, buttons: type === 'pointerdown' ? 1 : 0}));
        if (picks.at(-1) !== dimmed || viewer.selection.get().length !== 1) throw new Error('Dimmed real cell did not retain its original target ID');
        await nextFrame(() => viewer.highlight.clear());
        if (sample().every((value, i) => Math.abs(value - dimmedPixel[i]) <= 2)) throw new Error('Nonmember real cell did not actually dim');
        if (JSON.stringify(viewer.diagnostics.snapshot().camera) !== JSON.stringify(beforeCamera)) throw new Error('Highlight moved the real-map camera');
        results.push({view, cells: clearPixels, groups, dimmedPick: dimmed, selectionCount: 1, cameraStable: true});
      } finally {viewer.dispose(); host.remove();}
    }
    return results;
  }, fixture);
  return result;
}

async function main() {
  const origin = process.env.PATCHMAP_TEST_URL ?? 'http://127.0.0.1:' + (process.env.PORT ?? 4319);
  const identity = await (await fetch(new URL('/__patchmap_test_identity', origin))).json();
  assert.equal(identity.root, await realpath(new URL('..', import.meta.url)), 'Refusing to test a server from another worktree');
  const backends = process.env.PATCHMAP_TEST_BACKEND ? [process.env.PATCHMAP_TEST_BACKEND] : ['webgl2', 'webgpu'];
  assert.ok(backends.every(backend => ['webgl2', 'webgpu'].includes(backend)));
  const browser = await chromium.launch({channel: 'chrome', headless: true, args: ['--use-gl=angle', '--use-angle=metal']});
  const results = [];
  try {
    for (const backend of backends) {
      const page = await browser.newPage({viewport: {width: 1100, height: 800}, deviceScaleFactor: 1});
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/__highlight_test', route => route.fulfill({contentType: 'text/html', body:
        '<meta charset="utf-8"><style>*{margin:0}</style>' +
        '<script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/webgpu":"/node_modules/three/build/three.webgpu.js","three/tsl":"/node_modules/three/build/three.tsl.js"}}</script>'}));
      await page.goto(new URL('/__highlight_test', origin).href);
      await page.evaluate(backend => {window.patchmapBackend = backend;}, backend);
      try {
        const synthetic = await verifyViewHighlight(page);
        synthetic.lateImage = await verifyLateHighlightImage(page);
        const convertedFixture = process.env.PATCHMAP_TEST_FULL_V1
          ? await verifyFixtureHighlight(page, process.env.PATCHMAP_TEST_FULL_V1) : {skipped: 'PATCHMAP_TEST_FULL_V1 not supplied'};
        assert.deepEqual(errors, []);
        const result = {backend, synthetic, convertedFixture, pageErrors: errors};
        results.push(result);
        console.log(JSON.stringify(result));
      } finally {await page.close();}
    }
  } finally {await browser.close();}
  const artifactDir = process.env.PATCHMAP_TEST_ARTIFACT_DIR ?? 'artifacts/highlight';
  await mkdir(artifactDir, {recursive: true});
  await writeFile(path.join(artifactDir, 'highlight-browser-result.json'), JSON.stringify({browser: browser.version(), results}, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
