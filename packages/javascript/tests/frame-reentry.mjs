import assert from 'node:assert/strict';

export async function verifyFrameReentry(page) {
  const cases = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const request = window.requestAnimationFrame;
    const cancel = window.cancelAnimationFrame;
    const clock = Object.getOwnPropertyDescriptor(performance, 'now');
    const callbacks = new Map();
    let serial = 0;
    let time = performance.now();
    let budget = time;
    window.requestAnimationFrame = callback => {
      callbacks.set(++serial, callback);
      return serial;
    };
    window.cancelAnimationFrame = id => callbacks.delete(id);
    function step(ms = 16) {
      time += ms;
      for (const [id, callback] of [...callbacks]) {
        if (callbacks.delete(id)) callback(time);
      }
    }

    const ids = ['A', 'B', 'C'];
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;width:200px;height:100px';
    document.body.append(host);
    const frames = [];
    const bar = {id: 'bar', kind: 'rect', fill:'#ffffff',
      frame: {width: 12, height: 20, heightFraction:0, anchor: 'bottom'}};
    const title = {id: 'title', kind: 'text', text:'',
      frame: {height: 0, anchor: 'top'}};
    const viewer = createDiagnosticViewer(host, {
      backend: window.patchmapBackend, capture: true, pixelRatio: 1,
      structure: ids.map((id, i) => ({
        kind: 'object', id, placement: {x: i * 40, y: 0}, bounds: {width: 40, height: 40},
      })),
      appearance: {
        definitions: {
          panel: {elements: [bar, title]},
          labeledBar: {elements: [bar, title, {id: 'value', kind: 'text', text:''}]},
        },
        layoutView: {scene: ids.map(ref => ({ref, definition: ref === 'A' ? 'labeledBar' : 'panel'}))},
      },
      initialCamera: {pan: {x: 20, y: 20}, zoom: 1},
      onFrame: frame => frames.push(frame.applied.map(([id]) => id)),
    });
    const context = document.createElement('canvas').getContext('2d', {willReadFrequently: true});
    function pixels(x, y, width, height) {
      context.drawImage(viewer.diagnostics.frameCanvas, x, y, width, height, 0, 0, width, height);
      return context.getImageData(0, 0, width, height).data;
    }
    const label = () => pixels(100, 20, 40, 18);
    const equal = (a, b) => a.every((channel, i) => channel === b[i]);
    const elements = (objectId, values) => [
      ...(Object.hasOwn(values,'level') ? [{id:'bar',frame:{heightFraction:values.level}}, ...(objectId === 'A' ? [{id:'value',text:String(values.level)}] : [])] : []),
      ...(Object.hasOwn(values,'color') ? [{id:'bar',fill:values.color}] : []),
      ...(Object.hasOwn(values,'title') ? [{id:'title',text:String(values.title)}] : []),
      ...(Object.hasOwn(values,'titleHeight') ? [{id:'title',frame:{height:values.titleHeight}}] : []),
    ];
    const update = (objectId, values) => viewer.objects.update(objectId, {elements:{update: elements(objectId,values)}});
    const readC = () => viewer.diagnostics.snapshot().objects.find(o => o.id === 'C');
    const camera = (x = 20, zoom = 1) => viewer.diagnostics.setCamera({animation: false, pan: {x, y: 20}, zoom});
    const result = {};
    try {
      viewer.objects.updateMany(ids.map(objectId => ({objectId, elements:{update: elements(objectId,{
        level: .25, color: '#ff0000', title: 'NEW', titleHeight: 18,
      })}})));
      await window.waitForCanvas(viewer);
      step();
      await viewer.ready;
      const latest = label();
      update('C', {title: 1});
      step();
      const beforeLabel = frames.length;
      update('C', {title: 2});
      step();
      const submitted = readC();
      for (let i = 0; i < 15; i++) step();
      result.numericLabel = {text: submitted.elements[1].text, visible: submitted.elements[1].visible,
        display: submitted.display.title.text, frames: frames.length - beforeLabel};

      update('C', {title: 3});
      step();
      viewer.objects.update('C', {placement: {x: 500}});
      step();
      const beforeOffscreen = frames.length;
      update('C', {title: 0});
      step(250);
      const offscreen = readC();
      result.offscreenLabel = {text: offscreen.elements[1].text, visible: offscreen.elements[1].visible,
        display: offscreen.display.title.text, frames: frames.length - beforeOffscreen};
      viewer.objects.update('C', {placement: {x: 80}});
      step();
      const returned = readC().elements[1];
      result.offscreenLabel.onReturn = returned.visible && returned.text;

      const readShared = () => {
        const {elements} = viewer.diagnostics.snapshot().objects.find(node => node.id === 'A');
        return [elements[0].height, elements[2].visible && elements[2].text];
      };
      update('A', {level: .75});
      step();
      const first = readShared();
      const beforeMidpoint = viewer.diagnostics.stats.elementRefreshes;
      step(100);
      const middle = readShared();
      const midpointRefreshes = viewer.diagnostics.stats.elementRefreshes - beforeMidpoint;
      step(100);
      result.sharedLevel = {first, middle, end: readShared(), midpointRefreshes};
      update('A', {level: .25});
      step();
      step(200);
      Object.defineProperty(performance, 'now', {value: () => budget += 3, configurable: true});

      for (const mode of ['placement', 'camera', 'placementAndCamera', 'show']) {
        viewer.objects.update('C', {placement: {x: 80}});
        camera();
        update('C', {level: .25, color: '#ff0000', title: 'OLD'});
        step();
        step(200);
        const distinguishesTitles = !equal(label(), latest);
        if (mode === 'show') viewer.objects.update('C', {visible: false});
        else if (mode === 'camera') camera(140);
        else viewer.objects.update('C', {placement: {x: 500}});
        step();

        // With the test clock only the head of the regular value queue fits in a frame.
        viewer.objects.updateMany(ids.map(objectId => ({objectId, elements:{update: elements(objectId,{
          level: .75, color: '#00ff00', title: 'NEW',
        })}})));
        if (mode === 'show') viewer.objects.update('C', {visible: true});
        if (mode === 'placement') viewer.objects.update('C', {placement: {x: 80}});
        if (mode === 'camera') camera();
        if (mode === 'placementAndCamera') {
          viewer.objects.update('C', {placement: {x: 300}});
          camera(-200);
        }
        step();
        const first = frames.at(-1);
        const c = readC();
        result[mode] = {distinguishesTitles, latest: equal(label(), latest),
          barPixel: Array.from(pixels(120, 58, 1, 1)), level: c.display.bar.frame.heightFraction, first};
        step();
        result[mode].second = frames.at(-1);
        step(200);
        viewer.objects.updateMany(ids.map(objectId => ({objectId, elements:{update: elements(objectId,{level: .25, color: '#ff0000', title: 'OLD'})}})));
        for (let i = 0; i < ids.length; i++) step();
        step(200);
      }

      // A visible-to-visible move follows normal queue order. Moving again during
      // interpolation must preserve the submitted start value and elapsed time.
      viewer.objects.updateMany(ids.map(objectId => ({objectId, elements:{update: elements(objectId,{level: 1, title: 'NEW'})}})));
      viewer.objects.update('C', {placement: {x: 82}});
      step();
      result.visibleMove = {first: frames.at(-1), title: readC().elements[1].text};
      step();
      step();
      step(50);
      result.visibleMove.quarter = readC().display.bar.frame.heightFraction;
      viewer.objects.update('C', {placement: {x: 80}});
      step(50);
      result.visibleMove.half = readC().display.bar.frame.heightFraction;
      camera(20, .3);
      step(10);
      viewer.objects.updateMany(ids.map(objectId => ({objectId, elements:{update: elements(objectId,{color: '#0000ff', title: 'OLD'})}})));
      camera();
      step(10);
      result.lod = {title: readC().elements[1].text, level: readC().display.bar.frame.heightFraction,
        barPixel: Array.from(pixels(120, 58, 1, 1))};

      // Only the expanded label crosses the top edge. The former zero-height label
      // lies above the viewport even after the placement is applied.
      viewer.objects.update('C', {placement: {x: 80, y: -27}});
      update('C', {title: 'NEW'});
      step();
      step(200);
      const strip = () => pixels(100, 0, 40, 11);
      const expanded = strip();
      viewer.objects.update('C', {placement: {x: 500}});
      update('C', {titleHeight: 0, title: 'OLD'});
      step();
      step(200);
      const empty = strip();
      viewer.objects.updateMany(ids.map(objectId => ({objectId, elements:{update: elements(objectId,{titleHeight: 18, title: 'NEW', color: '#ffff00'})}})));
      viewer.objects.update('C', {placement: {x: 80}});
      step();
      result.expandedLabel = {hasInk: !equal(empty, expanded), latest: equal(strip(), expanded)};

      for (const [mode, titleHeight, color] of [['shrink', 0, '#ff0000'], ['delete', null, '#00ff00']]) {
        step();
        update('C', {titleHeight: 18, title: 'NEW'});
        step();
        step(200);
        const hadInk = equal(strip(), expanded);
        viewer.objects.update('C', {placement: {x: 500}});
        step();
        viewer.objects.updateMany(ids.map(objectId => ({objectId, elements:{update: elements(objectId,{
          titleHeight, title: mode === 'delete' ? null : 'OLD', color,
        })}})));
        viewer.objects.update('C', {placement: {x: 80}});
        step();
        result[mode] = {hadInk, firstFrameEmpty: equal(strip(), empty)};
      }
      viewer.objects.update('C', {placement: {x: -110, y: 0}});
      update('C', {titleHeight: 18, title: 'OLD'});
      for (let i = 0; i < ids.length; i++) step();
      const wasClipped = !readC().elements[1].visible;
      viewer.objects.updateMany(ids.map(objectId => ({objectId, elements:{update: elements(objectId,{title: 'FRESH', color: '#ffeecc'})}})));
      viewer.objects.update('C', {bounds: {width: 230, height: 40}});
      step();
      const resizedLabel = readC().elements[1];
      result.resize = {wasClipped, visible: resizedLabel.visible, text: resizedLabel.text, applied: frames.at(-1).toSorted()};
      for (let i = 0; i < ids.length; i++) step();
      // C is already visible. Its compound edit must present the new title with
      // the move even when the value budget would normally stop at A.
      viewer.objects.updateMany([
        {objectId: 'A', elements:{update: elements('A',{color: '#765432'})}},
        {objectId: 'B', elements:{update: elements('B',{color: '#765432'})}},
        {objectId: 'C', placement: {x: -105}, elements:{update: elements('C',{title: 'MOVED'})}},
      ]);
      step();
      result.compoundMove = {text: readC().elements[1].text, applied: frames.at(-1).toSorted()};
      viewer.objects.updateMany(ids, {elements:{update: elements('C',{title: 'QUEUED'})}});
      // The value is accepted but C has not displayed it. Repeating the same
      // input in a compound edit still pairs its first display with the move.
      viewer.objects.update('C', {placement: {x: -102}, elements:{update: elements('C',{title: 'QUEUED'})}});
      step();
      result.repeatedTarget = {text: readC().elements[1].text, applied: frames.at(-1).includes('C')};
      viewer.objects.updateMany(['B', 'C'], {visible: false});
      step();
      result.hidden = viewer.diagnostics.snapshot().objects.filter(o => !o.visible).map(o => o.id).sort();
      viewer.objects.update('C', {visible: true, elements:{update: elements('C',{title: 'RESTORED'})}});
      step();
      result.restored = {visible: readC().visible, text: readC().elements[1].text};

      viewer.objects.update('C', {placement: {x: 250, y: 16}, bounds: {width: 20, height: 24}, elements: {update: [
        {id: 'title', text: 'M'.repeat(24), fill: '#ff00ff', frame: {anchor: 'right-top', width: 20, height: 24}},
      ]}});
      camera(0);
      for (let i = 0; i < ids.length; i++) step();
      const initiallyVisible = readC().elements[1].visible;
      viewer.objects.updateMany([
        {objectId: 'A', elements: {update: elements('A', {color: '#00ab21'})}},
        {objectId: 'C', elements: {update: [{id: 'title', frame: {width: 'auto'}}]}},
      ]);
      viewer.camera.setState({center: [100, 50], zoom: 1, rotation: 12}, {animate: false});
      step();
      const entered = readC().elements[1];
      const ink = pixels(0, 0, 200, 100).some((red, i, rgba) => i % 4 === 0 && red > 245 && rgba[i + 1] < 30 && rgba[i + 2] > 245);
      result.autoWidth = {initiallyVisible, visible: entered.visible, expanded: entered.width > 20, ink, applied: frames.at(-1).toSorted()};
      return result;
    } finally {
      viewer.dispose();
      host.remove();
      if (clock) Object.defineProperty(performance, 'now', clock);
      else delete performance.now;
      window.requestAnimationFrame = request;
      window.cancelAnimationFrame = cancel;
    }
  });
  assert.deepEqual(cases.numericLabel, {text: '2', visible: true, display: '2', frames: 1});
  assert.deepEqual(cases.offscreenLabel, {text: '3', visible: false, display: '0', frames: 0, onReturn: '0'});
  const {midpointRefreshes, ...samples} = cases.sharedLevel;
  assert.deepEqual(samples, {first: [5, '0.75'], middle: [12.5, '0.75'], end: [15, '0.75']});
  assert.ok(midpointRefreshes <= 1, 'Only the bar can require an element refresh during interpolation');
  for (const mode of ['placement', 'camera', 'placementAndCamera', 'show']) {
    const observed = cases[mode];
    assert.ok(observed.distinguishesTitles, mode);
    assert.ok(observed.latest, `${mode}: first visible frame has a stale label`);
    assert.deepEqual(observed.barPixel, [0, 255, 0, 255], mode);
    assert.equal(observed.level, mode === 'show' ? .75 : .25, mode);
    assert.deepEqual(observed.first.toSorted(), ['A', 'C'], mode);
    assert.deepEqual(observed.second, ['B'], mode);
  }
  assert.deepEqual(cases.visibleMove, {first: ['A'], title: 'OLD', quarter: .578125, half: .8125});
  assert.equal(cases.lod.title, 'OLD');
  assert.ok(Math.abs(cases.lod.level - .88) < 2 ** -23, `zoomed-out bar height: ${cases.lod.level}`);
  assert.deepEqual(cases.lod.barPixel, [0, 0, 255, 255]);
  assert.deepEqual(cases.expandedLabel, {hasInk: true, latest: true});
  assert.deepEqual(cases.resize, {wasClipped: true, visible: true, text: 'FRESH', applied: ['A', 'C']});
  assert.deepEqual(cases.compoundMove, {text: 'MOVED', applied: ['A', 'C']});
  assert.deepEqual(cases.repeatedTarget, {text: 'QUEUED', applied: true});
  assert.deepEqual(cases.hidden, ['B', 'C']);
  assert.deepEqual(cases.restored, {visible: true, text: 'RESTORED'});
  assert.deepEqual(cases.autoWidth, {initiallyVisible: false, visible: true, expanded: true, ink: true, applied: ['A', 'C']});
  for (const mode of ['shrink', 'delete']) {
    assert.deepEqual(cases[mode], {hadInk: true, firstFrameEmpty: true}, mode);
  }
  return {placement: true, camera: true, placementAndCamera: true, show: true, visibleMove: true,
    lod: true, expandedLabel: true, shrink: true, delete: true, resize: true,
    compoundMove: true, repeatedTarget: true, restored: true, numericLabel: cases.numericLabel,
    offscreenLabel: cases.offscreenLabel, sharedLevel: cases.sharedLevel};
}
