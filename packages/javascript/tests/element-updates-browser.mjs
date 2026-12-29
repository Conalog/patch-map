import assert from 'node:assert/strict';

async function verifyHeightActions(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:180px;height:110px;z-index:60000';
    const viewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, pixelRatio: 1,
      initialCamera: {pan: {x: 10, y: 10}, zoom: 1}, structure: [
        {kind: 'object', id: 'bars', placement: {x: 0, y: 0}, bounds: {width: 150, height: 60}},
        {kind: 'object', id: 'other', placement: {x: 200, y: 0}, bounds: {width: 20, height: 20}},
      ], appearance: {layoutView: {scene: [{ref: 'bars', elements: [
        {kind: 'rect', id: 'bar', frame: {width: 35, heightFraction: .2, anchor: 'left-bottom'}},
        {kind: 'rect', id: 'implicit', animate: false, frame: {x: 50, width: 35, anchor: 'left-bottom'}},
        {kind: 'image', id: 'image', asset: 'data:image/svg+xml,' + encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="orange"/></svg>'),
        frame: {x: 100, width: 35, anchor: 'left-bottom'}},
      ]}, {ref: 'other', elements: [{kind: 'rect', id: 'bar', frame: {heightFraction: .2}}]}]}}});
    const sample = () => viewer.diagnostics.snapshot().objects[0].elements.map(element => element.height);
    const update = (id, heightFraction, animate) => viewer.objects.update('bars', {
      elements: {update: [{id, frame: {heightFraction}}]}, ...(animate === undefined ? {} : {animate}),
    });
    const wait = async check => {
      const deadline = performance.now() + 5000;
      while (!check()) {
        if (performance.now() > deadline) throw Error('Height animation frame did not submit');
        await new Promise(requestAnimationFrame);
      }
    };
    const submit = async run => {
      const frame = viewer.diagnostics.stats.frames;
      run();
      await wait(() => viewer.diagnostics.stats.frames > frame);
      return sample();
    };
    try {
      await viewer.ready;
      await wait(() => viewer.diagnostics.snapshot().assets.some(asset => asset.ready));
      const immediate = await submit(() => {
        const stop = viewer.on('objectschange', () => {
          stop();
          viewer.objects.update('bars', {elements: {update: [{id: 'bar', fill: '#ff0000'}]}});
        });
        update('bar', .8, false);
      });
      const animateSameTarget = await submit(() => {
        update('bar', .4, false);
        viewer.objects.updateMany([
          {objectId: 'bars', elements: {update: [{id: 'bar', frame: {heightFraction: .4}}]}},
          {objectId: 'other', placement: {x: 220}},
        ]);
      });
      const snapSameTarget = await submit(() => update('bar', .4, false));
      const shrink = await submit(() => {
        update('implicit', .5);
        viewer.objects.update('bars', {animate: true, elements: {update: [{id: 'image', frame: {height: 30}}]}});
      });
      const reset = await submit(() => {
        update('implicit', null, true);
        viewer.objects.update('bars', {elements: {update: [{id: 'image', frame: {height: null}}]}});
      });
      await wait(() => {
        const {display, elements} = viewer.diagnostics.snapshot().objects[0];
        return display.implicit.frame.heightFraction === undefined && display.image.frame.height === undefined &&
          elements.slice(1).every(element => element.height === 60);
      });
      const {display} = viewer.diagnostics.snapshot().objects[0];
      display.bar.frame.heightFraction = .1;
      const accepted = viewer.objects.get('bars').appearance.elements[0].frame.heightFraction;
      const displayed = viewer.diagnostics.snapshot().objects[0].display.bar.frame.heightFraction;
      const mixedHeights = () => viewer.diagnostics.snapshot().objects.flatMap(node => node.elements.map(element => element.height));
      await submit(() => {
        const height = (id, heightFraction) => ({id, frame: {heightFraction}});
        viewer.objects.updateMany([
          {objectId: 'bars', animate: false, elements: {update: [height('bar', .8), height('implicit', .5)]}},
          {objectId: 'other', animate: false, elements: {update: [height('bar', .5)]}},
        ]);
        viewer.objects.updateMany([
          {objectId: 'bars', elements: {update: [height('bar', .8)]}},
          {objectId: 'bars', animate: false, elements: {update: [height('implicit', .5)]}},
          {objectId: 'other', elements: {update: [height('bar', .5)]}},
        ]);
      });
      const mixedStart = mixedHeights();
      await wait(() => mixedHeights()[0] === 48 && mixedHeights()[3] === 10);
      return {immediate, animateSameTarget, snapSameTarget, shrink, reset, accepted, displayed, mixedStart, mixedEnd: mixedHeights()};
    } finally { viewer.dispose(); host.remove(); }
  });
  assert.deepEqual(result, {immediate: [48, 60, 60], animateSameTarget: [48, 60, 60], snapSameTarget: [24, 60, 60],
    shrink: [24, 30, 30], reset: [24, 30, 60], accepted: .4, displayed: .4,
    mixedStart: [24, 30, 60, 4], mixedEnd: [48, 30, 60, 10]});
}

async function verifyContentSelection(page) {
  await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:160px;height:100px;z-index:60000';
    const viewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, pixelRatio: 1,
      initialCamera: {pan: {x: 0, y: 0}, zoom: 1}, interaction: {drag: 'box', partialIntersection: false},
      structure: [{kind: 'object', id: 'title', placement: {x: 20, y: 20}}],
        appearance: {layoutView: {scene: [{ref: 'title', elements: [
          {kind: 'text', id: 'text', text: 'Zone', extendHitArea: true},
        ]}]}}});
    window.contentSelection = {host, viewer};
    await viewer.ready;
  });
  try {
    await page.mouse.click(30, 28);
    assert.deepEqual(await page.evaluate(() => contentSelection.viewer.selection.get()), ['title']);
    await page.evaluate(() => contentSelection.viewer.selection.clear());
    await page.mouse.move(10, 10);
    await page.mouse.down();
    await page.mouse.move(110, 65, {steps: 3});
    await page.mouse.up();
    assert.deepEqual(await page.evaluate(() => contentSelection.viewer.selection.get()), ['title']);
  } finally {
    await page.evaluate(() => { contentSelection.viewer.dispose(); contentSelection.host.remove(); delete window.contentSelection; });
  }
}

async function verifyFixedTextPlacement(page) {
  const initial = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:100px;height:70px;z-index:60000';
    const viewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, pixelRatio: 1, capture: true,
      initialCamera: {pan: {x: 0, y: 0}, zoom: 1}, structure: [
        {kind: 'object', id: 'title', placement: {x: 20, y: 15}, bounds: {width: 40}},
      ], appearance: {layoutView: {scene: [{ref: 'title', elements: [
        {kind: 'text', id: 'text', text: 'MMMM', fill: '#ff00ff', font: {size: 7, weight: 600}, extendHitArea: true,
          frame: {height: 10, anchor: 'bottom', inset: {top: 3}, y: 2}},
      ]}]}}});
    const picks = [];
    viewer.on('click', event => picks.push(event.objectId));
    const context = document.createElement('canvas').getContext('2d', {willReadFrequently: true});
    function ink(y) {
      context.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
      return context.getImageData(20, y, 40, 10).data.some((red, i, rgba) => i % 4 === 0 && red > 245 && rgba[i + 1] < 80);
    }
    window.fixedText = {host, viewer, picks, ink};
    await viewer.ready;
    return {ink: ink(20), shiftedInk: ink(50), bounds: viewer.diagnostics.core.viewBounds({targets: 'title'}),
      accepted: [viewer.diagnostics.core.hit(40, 25), viewer.diagnostics.core.hit(40, 55)]};
  });
  try {
    assert.deepEqual(initial, {ink: true, shiftedInk: false, bounds: {left: 20, top: 20, right: 60, bottom: 30}, accepted: ['title', null]});
    await page.mouse.click(40, 25);
    await page.mouse.click(40, 55);
    const shifted = await page.evaluate(async () => {
      const {viewer, ink} = fixedText;
      const before = viewer.diagnostics.stats.frames;
      viewer.diagnostics.setCamera({pan: {x: 0, y: -40}, zoom: 1, animation: false});
      const deadline = performance.now() + 5000;
      while (viewer.diagnostics.stats.frames === before) {
        if (performance.now() > deadline) throw Error('Fixed text viewport did not submit');
        await new Promise(requestAnimationFrame);
      }
      return {visible: viewer.diagnostics.snapshot().objects[0].elements[0].visible, ink: ink(10)};
    });
    assert.deepEqual(shifted, {visible: false, ink: false});
    await page.mouse.click(40, 15);
    assert.deepEqual(await page.evaluate(() => fixedText.picks), ['title', null, null]);
  } finally {
    await page.evaluate(() => { fixedText.viewer.dispose(); fixedText.host.remove(); delete window.fixedText; });
  }
}

async function verifyLongLivedHeightClock(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:80px;height:64px;z-index:60000';
    const frames = [], changes = [];
    const viewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, pixelRatio: 1, capture: true,
      onFrame: frame => frames.push(frame), initialCamera: {pan: {x: 0, y: 0}, zoom: 1},
      structure: [
        {kind: 'object', id: 'tile', placement: {x: 10, y: 10}, bounds: {width: 30, height: 40}},
      ], appearance: {layoutView: {scene: [{ref: 'tile', elements: [
        {id: 'bar', kind: 'rect', fill: '#00ff00', frame: {heightFraction: 0, anchor: 'bottom'}},
      ]}]}}});
    viewer.on('objectschange', change => changes.push(change));
    const request = window.requestAnimationFrame, cancel = window.cancelAnimationFrame;
    const callbacks = new Map();
    const context = document.createElement('canvas').getContext('2d', {willReadFrequently: true});
    let id = 0;
    function step(now) {
      for (const [id, callback] of [...callbacks]) if (callbacks.delete(id)) callback(now);
      context.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
      return {height: viewer.diagnostics.snapshot().objects[0].elements[0].height,
        pixel: Array.from(context.getImageData(23, 46, 1, 1).data)};
    }
    try {
      await viewer.ready;
      window.requestAnimationFrame = callback => { callbacks.set(++id, callback); return id; };
      window.cancelAnimationFrame = id => callbacks.delete(id);
      viewer.objects.update('tile', {elements: {update: [{id: 'bar', frame: {heightFraction: .2}}]}});
      // A Float32 timestamp at 2 ** 32 cannot distinguish the start from the end.
      const first = step(2 ** 32), final = step(2 ** 32 + 200);
      return {first, final, changes, applied: frames[1].applied, effects: frames[2].effects, pending: callbacks.size};
    } finally {
      viewer.dispose();
      host.remove();
      window.requestAnimationFrame = request;
      window.cancelAnimationFrame = cancel;
    }
  });
  assert.deepEqual(result, {first: {height: 0, pixel: [250, 250, 250, 255]}, final: {height: 8, pixel: [0, 255, 0, 255]},
    changes: [{revision: 1, ids: ['tile']}], applied: [['tile', 1, ['bar']]], effects: [['tile', 1, 'bar']], pending: 0});
}

async function verifyQuantizedHeightClock(page) {
  await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:80px;height:64px;z-index:60000';
    const frames = [], picks = [], revisions = [];
    const viewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, pixelRatio: 1, capture: true,
      onFrame: frame => frames.push(frame), initialCamera: {pan: {x: 0, y: 0}, zoom: 1},
      structure: [
        {kind: 'object', id: 'tile', placement: {x: 10, y: 10}, bounds: {width: 30, height: 40}},
      ], appearance: {layoutView: {scene: [{ref: 'tile', elements: [
        {id: 'bar', kind: 'rect', fill: '#00ff00', extendHitArea: true, frame: {x: 34, width: 10, heightFraction: 0, anchor: 'left-bottom'}},
      ]}]}}});
    viewer.on('click', event => picks.push(event.objectId));
    viewer.on('objectschange', change => revisions.push(change.revision));
    await viewer.ready;
    const request = window.requestAnimationFrame, cancel = window.cancelAnimationFrame;
    const callbacks = new Map();
    const context = document.createElement('canvas').getContext('2d', {willReadFrequently: true});
    let id = 0;
    window.requestAnimationFrame = callback => { callbacks.set(++id, callback); return id; };
    window.cancelAnimationFrame = id => callbacks.delete(id);
    window.quantizedHeight = {picks, revisions,
      step(elapsed, heightFraction) {
        if (heightFraction !== undefined) viewer.objects.update('tile', {elements: {update: [{id: 'bar', frame: {heightFraction}}]}});
        const before = frames.length;
        // Float32 timestamps here advance in 128 ms increments.
        for (const [id, callback] of [...callbacks]) if (callbacks.delete(id)) callback(2 ** 30 + elapsed);
        if (frames.length !== before + 1) throw Error('Quantized height frame did not submit');
        context.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
        const node = viewer.diagnostics.snapshot().objects[0];
        return {height: node.elements[0].height, fraction: node.display.bar.frame.heightFraction, effects: frames.at(-1).effects,
          pixel: Array.from(context.getImageData(49, 44, 1, 1).data)};
      },
      dispose() {
        viewer.dispose();
        host.remove();
        window.requestAnimationFrame = request;
        window.cancelAnimationFrame = cancel;
        delete window.quantizedHeight;
      },
    };
  });
  try {
    const background = [250, 250, 250, 255], green = [0, 255, 0, 255];
    const unchanged = {height: 0, fraction: 0, effects: [], pixel: background};
    assert.deepEqual(await page.evaluate(() => quantizedHeight.step(0, .5)), unchanged);
    assert.deepEqual(await page.evaluate(() => quantizedHeight.step(63)), unchanged);
    await page.mouse.click(49, 44);
    assert.deepEqual(await page.evaluate(() => quantizedHeight.step(64, .8)), unchanged);
    await page.mouse.click(49, 44);
    const middle = await page.evaluate(() => quantizedHeight.step(129));
    assert.equal(middle.height, 24);
    assert.ok(Math.abs(middle.fraction - .6) < 1e-12);
    assert.deepEqual(middle.effects, [['tile', 2, 'bar']]);
    assert.deepEqual(middle.pixel, green);
    await page.mouse.click(49, 44);
    assert.deepEqual(await page.evaluate(() => quantizedHeight.step(264)), {height: 32, fraction: .8, effects: [], pixel: green});
    assert.deepEqual(await page.evaluate(() => [quantizedHeight.picks, quantizedHeight.revisions]), [[null, null, 'tile'], [1, 2]]);
  } finally { await page.evaluate(() => quantizedHeight.dispose()); }
}

async function verifySparseImmediateHeights(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:200px;z-index:60000';
    const viewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, pixelRatio: 1,
      structure: [
        {kind: 'grid', id: 'grid', placement: {x: 0, y: 0}, rows: 16, columns: 16, cellBounds: {width: 8, height: 8}, gap: {x: 0, y: 0}},
      ], appearance: {layoutView: {scene: [{ref: 'grid', elements: [{id: 'bar', kind: 'rect', frame: {heightFraction: 0}}]}]}}});
    const get = Map.prototype.get;
    let ownerLookups = 0;
    try {
      await viewer.ready;
      const ids = viewer.structure.cellsOf('grid');
      Map.prototype.get = function (key) {
        if (typeof key === 'string' && key.startsWith('grid.')) ownerLookups++;
        return get.call(this, key);
      };
      try {
        for (const id of ids) viewer.objects.update(id, {animate: false, elements: {update: [{id: 'bar', frame: {heightFraction: .5}}]}});
      } finally { Map.prototype.get = get; }
      return {ownerLookups, count: ids.length, revision: viewer.diagnostics.core.revision,
        accepted: viewer.objects.get(ids.at(-1)).appearance.elements[0].frame.heightFraction};
    } finally { viewer.dispose(); host.remove(); }
  });
  assert.equal(result.revision, result.count);
  assert.equal(result.accepted, .5);
  assert.ok(result.ownerLookups < 20 * result.count, JSON.stringify(result));
}

async function verifyReadableRectangleHeight(page) {
  const points = [[10, 24], [10, 42], [80, 45]];
  await page.evaluate(async points => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:100px;height:80px;z-index:60000';
    const viewer = createDiagnosticViewer(host, {backend: window.patchmapBackend, pixelRatio: 1, capture: true,
      initialCamera: {pan: {x: 0, y: 0}, zoom: 1}, structure: [
        {kind: 'object', id: 'tile', placement: {x: 60, y: 50, angle: 180}, bounds: {width: 30, height: 30}},
      ], appearance: {layoutView: {scene: [{ref: 'tile', elements: [
        {id: 'rect', kind: 'rect', fill: '#00ff00', orientation: 'readable', extendHitArea: true,
          frame: {anchor: 'left-top', x: -25, width: 10, height: 25}},
      ]}]}}});
    const canvas = document.createElement('canvas');
    canvas.width = 100;
    canvas.height = 80;
    const context = canvas.getContext('2d', {willReadFrequently: true});
    const picks = [];
    viewer.on('click', event => picks.push(event.objectId));
    await viewer.ready;
    const request = window.requestAnimationFrame, cancel = window.cancelAnimationFrame;
    const callbacks = new Map();
    let id = 0, time = Math.ceil(performance.now());
    window.requestAnimationFrame = callback => { callbacks.set(++id, callback); return id; };
    window.cancelAnimationFrame = id => callbacks.delete(id);
    window.readableHeight = {
      picks,
      sample() {
        context.clearRect(0, 0, 100, 80);
        context.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
        return {pixels: points.map(([x, y]) => Array.from(context.getImageData(x, y, 1, 1).data)),
          accepted: points.map(([x, y]) => viewer.diagnostics.core.hit(x, y)),
          height: viewer.diagnostics.snapshot().objects[0].elements[0].height};
      },
      step(ms, fraction) {
        if (fraction !== undefined) viewer.objects.update('tile', {elements: {update: [{id: 'rect', frame: {heightFraction: fraction}}]}});
        time += ms;
        const before = viewer.diagnostics.stats.frames;
        for (const [id, callback] of [...callbacks]) if (callbacks.delete(id)) callback(time);
        if (viewer.diagnostics.stats.frames !== before + 1) throw Error('Readable rectangle frame did not submit');
        return this.sample();
      },
      dispose() {
        viewer.dispose();
        host.remove();
        window.requestAnimationFrame = request;
        window.cancelAnimationFrame = cancel;
        delete window.readableHeight;
      },
    };
  }, points);
  try {
    const fullHits = ['tile', 'tile', null], halfHits = ['tile', null, null];
    const green = [0, 255, 0, 255], background = [250, 250, 250, 255];
    const fullPixels = [green, green, background], halfPixels = [green, background, background];
    async function assertPicks(expected) {
      for (const [x, y] of points) await page.mouse.click(x, y);
      assert.deepEqual(await page.evaluate(() => readableHeight.picks.splice(0)), expected);
    }
    assert.deepEqual(await page.evaluate(() => readableHeight.sample()), {pixels: fullPixels, accepted: fullHits, height: 25});
    await assertPicks(fullHits);
    assert.deepEqual(await page.evaluate(() => readableHeight.step(16, .5)), {pixels: fullPixels, accepted: halfHits, height: 25});
    await assertPicks(fullHits);
    assert.equal(await page.evaluate(() => readableHeight.step(100).height), 15.625);
    assert.deepEqual(await page.evaluate(() => readableHeight.step(100)), {pixels: halfPixels, accepted: halfHits, height: 12.5});
    await assertPicks(halfHits);
    assert.deepEqual(await page.evaluate(() => readableHeight.step(16, null)), {pixels: halfPixels, accepted: fullHits, height: 12.5});
    await assertPicks(halfHits);
    assert.deepEqual(await page.evaluate(() => readableHeight.step(200)), {pixels: fullPixels, accepted: fullHits, height: 25});
    await assertPicks(fullHits);
  } finally {
    await page.evaluate(() => readableHeight.dispose());
  }
}

export async function verifyDirectElements(page) {
  await verifyHeightActions(page);
  await verifyContentSelection(page);
  await verifyFixedTextPlacement(page);
  await verifyLongLivedHeightClock(page);
  await verifyQuantizedHeightClock(page);
  await verifySparseImmediateHeights(page);
  await verifyReadableRectangleHeight(page);
  const initial = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:180px;z-index:60000';
    const viewer = createDiagnosticViewer(host, {backend:window.patchmapBackend, capture:true, pixelRatio:1,
      initialCamera:{pan:{x:20,y:20},zoom:1}, structure:[
        {kind:'grid',id:'matrix',placement:{x:0,y:0},rows:1,columns:2,cellBounds:{width:40,height:60},gap:{x:20,y:0}},
      ],appearance:{definitions:{tile:{elements:[
        {id:'body',kind:'rect',fill:'#ffffff'},
        {id:'bar',kind:'rect',fill:'#00ff00',frame:{heightFraction:.2,anchor:'bottom'}},
        {id:'label',kind:'text',text:'20%'},
      ]}},layoutView:{scene:[{ref:'matrix',definition:'tile'}]}}});
    const picks=[];
    viewer.on('click',e=>picks.push(e.objectId));
    const submit=async patch=>{
      const frame=viewer.diagnostics.stats.frames;
      viewer.objects.update('matrix.0.0',patch);
      const deadline=performance.now()+5000;
      while(viewer.diagnostics.stats.frames===frame){
        if(performance.now()>deadline)throw Error('Direct element patch did not submit');
        await new Promise(requestAnimationFrame);
      }
    };
    window.directElements={host,viewer,picks,submit};
    await viewer.ready;
    await submit({animate:false,elements:{update: [
      {id:'bar',fill:'#ff0000',frame:{heightFraction:.8,inset:4}},
      {id:'label',text:'80%',frame:{y:80,width:40,height:20,anchor:'left-top'}},
    ]}});
    return viewer.diagnostics.snapshot().objects.map(node=>({id:node.id,height:node.elements[1].height,text:node.elements[2].text}));
  });
  try {
    assert.deepEqual(initial,[{id:'matrix.0.0',height:41.6,text:'80%'},{id:'matrix.0.1',height:12,text:'20%'}]);
    await page.mouse.click(40,110);
    await page.evaluate(()=>directElements.submit({elements:{update: [{id:'label',extendHitArea:true}]}}));
    await page.mouse.click(40,110);
    await page.evaluate(()=>directElements.submit({elements:{update: [{id:'label',extendHitArea:false}]}}));
    await page.mouse.click(40,110);
    const black=await page.evaluate(async()=>{
      const {viewer,submit}=directElements;
      await submit({elements:{update: [{id:'bar',fill:'#000000'}]}});
      const context=document.createElement('canvas').getContext('2d');
      context.canvas.width=300;context.canvas.height=180;
      context.drawImage(viewer.diagnostics.frameCanvas,0,0);
      const pixel=Array.from(context.getImageData(40,70,1,1).data);
      return pixel;
    });
    assert.deepEqual(black,[0,0,0,255]);
    await page.evaluate(async()=>{const {submit}=directElements;await submit({elements:{update: [{id:'label',font:{size:18}},{id:'bar',border:{width:2}}]}});await submit({elements:{update: [{id:'label',font:{size:null}},{id:'bar',border:{width:null}}]}});});
    const reset=await page.evaluate(async()=>{
      const {viewer,picks,submit}=directElements;
      await submit({animate:false,elements:{update: [{id:'bar',fill:null,frame:null},{id:'label',text:null,frame:null}]}});
      return {picks,height:viewer.diagnostics.snapshot().objects[0].elements[1].height,
        frame:viewer.objects.get('matrix.0.0').appearance.elements[1].frame};
    });
    assert.deepEqual(reset,{picks:[null,'matrix.0.0',null],height:12,frame:{heightFraction:.2,anchor:'bottom'}});
    return reset;
  } finally {
    await page.evaluate(()=>{directElements.viewer.dispose();directElements.host.remove();delete window.directElements;});
  }
}

export async function verifyStoredDefaults(page) {
  const doc = {
    structure:[{kind:'object',id:'meter',placement:{x:0,y:0},bounds:{width:40,height:60}}],
    appearance:{layoutView:{scene:[{ref:'meter',elements:[
      {id:'base',kind:'rect',fill:'#ff0000'},
      {id:'bar',kind:'rect',fill:'#00ff00',frame:{anchor:'bottom',heightFraction:1}},
    ]}]}},
  };
  const result=await page.evaluate(async doc=>{
    const {createDiagnosticViewer}=await import('/src/diagnostics.mjs');
    const host=document.body.appendChild(document.createElement('div'));
    host.style.cssText='position:fixed;left:0;top:0;width:100px;height:100px;z-index:65000';
    const viewer=createDiagnosticViewer(host,{...doc,backend:window.patchmapBackend,capture:true,pixelRatio:1,
      initialCamera:{pan:{x:20,y:20},zoom:1}});
    try{
      await viewer.ready;
      const canvas=document.createElement('canvas');canvas.width=100;canvas.height=100;
      const context=canvas.getContext('2d');
      const sample=()=>{
        context.drawImage(viewer.diagnostics.frameCanvas,0,0);
        return [30,70].map(y=>Array.from(context.getImageData(40,y,1,1).data));
      };
      const submit=async value=>{
        const frame=viewer.diagnostics.stats.frames;
        viewer.objects.update('meter',{animate:false,elements:{update: [{id:'bar',frame:{heightFraction:value}}]}});
        const deadline=performance.now()+5000;
        while(viewer.diagnostics.stats.frames===frame){
          if(performance.now()>deadline)throw Error('Stored defaults did not submit');
          await new Promise(requestAnimationFrame);
        }
      };
      const initial=sample();await submit(.5);const half=sample();await submit(null);const reset=sample();
      return {initial,half,reset};
    }finally{viewer.dispose();host.remove();}
  },doc);
  const red=[255,0,0,255],green=[0,255,0,255];
  assert.deepEqual(result,{initial:[green,green],half:[red,green],reset:[green,green]});
  return result;
}

export async function verifyStoredStructureObjects(page) {
  const source='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#0000ff"/></svg>');
  const doc = {
    structure:[
      {kind:'object',id:'box',placement:{x:10.12,y:10},bounds:{width:40,height:40}},
      {kind:'object',id:'image',placement:{x:80,y:10},bounds:{width:20,height:20}},
      {kind:'object',id:'title',placement:{x:10,y:70}},
    ],
    appearance:{layoutView:{scene:[
      {ref:'box',elements:[{id:'rect',kind:'rect',fill:'#ff0000'}]},
      {ref:'image',elements:[{id:'image',kind:'image',asset:source}]},
      {ref:'title',elements:[{id:'text',kind:'text',text:'AA',font:{size:16},fill:'#000000'}]},
    ]}},
  };
  const elementIds={box:'rect',image:'image',title:'text'};
  return page.evaluate(async ({doc,elementIds})=>{
    const {createDiagnosticViewer}=await import('/src/diagnostics.mjs');
    const host=document.body.appendChild(document.createElement('div'));
    host.style.cssText='position:fixed;left:0;top:0;width:180px;height:130px;z-index:65000';
    const viewer=createDiagnosticViewer(host,{...doc,backend:window.patchmapBackend,capture:true,pixelRatio:1,
      initialCamera:{pan:{x:0,y:0},zoom:1}});
    const canvas=document.createElement('canvas');canvas.width=180;canvas.height=130;
    const ctx=canvas.getContext('2d');
    const pixel=(x,y)=>{ctx.drawImage(viewer.diagnostics.frameCanvas,0,0);return Array.from(ctx.getImageData(x,y,1,1).data);};
    const wait=async check=>{const deadline=performance.now()+5000;do{await new Promise(requestAnimationFrame);if(check())return;}while(performance.now()<deadline);throw Error('Standalone structure frame did not publish');};
    const assert=(condition,message)=>{if(!condition)throw Error(message);};
    try {
      await viewer.ready;
      await wait(()=>pixel(90,20)[2]===255);
      assert(pixel(30,20)[0]===255&&pixel(30,20)[1]===0,'rectangle original pixel');
      const before=viewer.diagnostics.core.viewBounds({targets:'title'});
      assert(before.right>before.left&&before.bottom>before.top,'natural text extent');
      viewer.objects.updateMany([
        {objectId:'box',bounds:{width:60,height:40}},
        {objectId:'image',bounds:{width:30,height:30}},
        {objectId:'title',bounds:{width:120,height:30},elements:{update: [{id:elementIds.title,text:'Changed',font:{size:{min:1,max:128}}}]}},
      ]);
      await wait(()=>pixel(65,20)[0]===255&&pixel(65,20)[1]===0&&pixel(103,20)[2]===255);
      for(const id of ['box','image','title'])assert(viewer.objects.get(id).structure?.kind==='object',id+' structure identity');
      assert(viewer.objects.get('title').appearance.elements[0].text==='Changed','title update');
      assert(viewer.structure.get('box').placement.x===10.12,'stored decimal precision');
      return {before,after:viewer.structure.get('title'),boxPixel:pixel(65,20),imagePixel:pixel(103,20)};
    }finally{viewer.dispose();host.remove();}
  },{doc,elementIds});
}

export async function verifyStoredVariants(page) {
  const svg=color=>'data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="${color}"/></svg>`);
  const colors = ['#ff0000','#00ff00','#00ff00'];
  const doc = {
    structure:colors.map((_,i)=>({kind:'object',id:String(i),placement:{x:10+i*60,y:10},bounds:{width:40,height:40}})),
    appearance:{
      definitions:{card:{elements:[{id:'background',kind:'rect'},{id:'icon',kind:'image',frame:{width:20,height:20}}]}},
      layoutView:{scene:colors.map((fill,i)=>({ref:String(i),definition:'card',overrides:{elements:[
        {id:'background',fill},{id:'icon',asset:svg(fill)},
      ]}}))},
    },
  };
  const replacement=svg('#0000ff');
  const result=await page.evaluate(async({doc,replacement})=>{
    const {createDiagnosticViewer}=await import('/src/diagnostics.mjs');
    const host=document.body.appendChild(document.createElement('div'));
    host.style.cssText='position:fixed;left:0;top:0;width:200px;height:80px;z-index:65000';
    const viewer=createDiagnosticViewer(host,{...doc,backend:window.patchmapBackend,capture:true,pixelRatio:1,initialCamera:{pan:{x:0,y:0},zoom:1}});
    const canvas=document.createElement('canvas');canvas.width=200;canvas.height=80;const ctx=canvas.getContext('2d');
    const sample=()=>{ctx.drawImage(viewer.diagnostics.frameCanvas,0,0);return [30,90,150].map(x=>Array.from(ctx.getImageData(x,30,1,1).data).slice(0,3));};
    const wait=async check=>{const deadline=performance.now()+5000;do{await new Promise(requestAnimationFrame);if(check())return;}while(performance.now()<deadline);throw Error('Stored variant pixels did not publish');};
    try{
      await viewer.ready;await wait(()=>sample()[0][0]===255&&sample()[1][1]===255&&sample()[2][1]===255);
      const initial=sample();
      viewer.objects.update('1',{elements:{update: [{id:'icon',asset:replacement},{id:'background',fill:'#0000ff'}]}});
      await wait(()=>viewer.diagnostics.snapshot().assets.some(a=>a.id===replacement&&a.ready)&&sample()[1][2]===255);
      const updated=sample();
      viewer.objects.update('1',{elements:{update: [{id:'icon',asset:null},{id:'background',fill:null}]}});
      await wait(()=>sample()[1][1]===255);
      return {initial,updated,reset:sample()};
    }finally{viewer.dispose();host.remove();}
  },{doc,replacement});
  assert.deepEqual(result.initial,[[255,0,0],[0,255,0],[0,255,0]]);
  assert.deepEqual(result.updated,[[255,0,0],[0,0,255],[0,255,0]]);
  assert.deepEqual(result.reset,result.initial);
  return result;
}
