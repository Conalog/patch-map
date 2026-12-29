import assert from 'node:assert/strict';

export async function verifyViewerListenerFailures(page) {
  await page.evaluate(async () => {
    const {createViewer} = await import('/src/three-viewer.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.id = 'listener-boundary';
    host.style.cssText = 'position:fixed;top:0;left:0;width:200px;height:100px;z-index:100';
    const structure = ['a', 'b', 'decoration'].map((id, index) => ({
      id, kind: 'object', placement: {x: 45 * index, y: 0}, bounds: {width: 40, height: 60},
    }));
    const scene = structure.map(({id}) => ({ref: id, interactive: id !== 'decoration',
      elements: [{id: 'body', kind: 'rect', fill: '#0055ff'}]}));
    const viewer = createViewer(host, {backend: window.patchmapBackend, pixelRatio: 1,
      structure, appearance: {layoutView: {scene}}});
    window.listenerBoundary = {host, viewer};
    await viewer.ready;
  });
  try {
    const canvas = page.locator('#listener-boundary canvas');
    const before = await canvas.screenshot();
    const result = await page.evaluate(async () => {
      const {viewer} = window.listenerBoundary;
      const reports = [], deliveries = [], fatal = [], logs = [];
      const oldLog = console.error;
      console.error = (message, error) => {
        logs.push([message, error.message]);
        throw new Error('reporter unavailable');
      };
      try {
        viewer.on('error', error => fatal.push(error.message));
        viewer.on('listenererror', ({event, error}) => reports.push([event, error.message]));
        viewer.on('listenererror', () => { throw new Error('reporter failed'); });
        const first = ({revision}) => {
          deliveries.push('first:' + revision);
          if (revision !== 1) return;
          viewer.objects.update('b', {visible: false});
          throw new Error('object listener failed');
        };
        const stop = viewer.on('objectschange', first);
        viewer.on('objectschange', first);
        viewer.on('objectschange', ({revision}) => deliveries.push('later:' + revision));
        const visible = () => ['a', 'b'].map(id => viewer.objects.get(id).appearance.visible);
        let invalid;
        try {
          viewer.objects.updateMany([{objectId: 'a', visible: false},
            {objectId: 'b', elements: {update: [{id: 'missing', fill: '#000000'}]}}]);
        } catch (error) { invalid = error.message; }
        const rejected = {visible: visible(), deliveries: deliveries.length, reports: reports.length};
        const accepted = viewer.objects.update('a', {visible: false});
        stop();
        viewer.on('selectionchange', async () => { throw new Error('async selection listener failed'); });
        const toggled = viewer.selection.toggle(['a']);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return {invalid, rejected, accepted, visible: visible(), deliveries, reports, fatal, logs, toggled,
          selection: viewer.selection.get(), eligible: ['a', 'decoration', 'missing'].map(viewer.selection.canSelect)};
      } finally { console.error = oldLog; }
    });
    assert.deepEqual(result, {
      invalid: 'UNKNOWN_ELEMENT:missing', rejected: {visible: [true, true], deliveries: 0, reports: 0},
      accepted: undefined, visible: [false, false], deliveries: ['first:1', 'later:1', 'first:2', 'later:2'],
      reports: [['objectschange', 'object listener failed'], ['selectionchange', 'async selection listener failed']],
      fatal: [], logs: Array(2).fill(['PatchMap viewer listener failed: listenererror', 'reporter failed']),
      toggled: true, selection: ['a'], eligible: [true, false, false],
    });
    assert.ok(!before.equals(await canvas.screenshot()), 'Committed rendering must survive public listener errors');
  } finally {
    await page.evaluate(() => {
      window.listenerBoundary.viewer.dispose();
      window.listenerBoundary.host.remove();
      delete window.listenerBoundary;
    });
  }
}

// Exercise the package root as a service does. Browser coordinates and screenshots
// independently check the saved pose and the frame that pointer selection reads.
export async function verifyViewerInterface(page) {
  await verifyViewerListenerFailures(page);
  const parity = await page.evaluate(async () => {
    const {createViewer, createEditor} = await import('/src/three-viewer.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:180px;z-index:10000';
    const blueprint = {
      structure: [
        {kind:'object',id:'a',attributes:{display:'custom'},placement:{x:20,y:60},bounds:{width:40,height:40}},
        {kind:'object',id:'locked',attributes:{display:'custom'},placement:{x:240,y:60},bounds:{width:40,height:40}},
        {kind:'grid',id:'g',placement:{x:100,y:60},rows:1,columns:2,cellBounds:{width:40,height:40},gap:{x:40,y:0}},
        {kind:'connection',id:'line',links:[{source:'g.0.0',target:'g.0.1'}]},
      ],
      appearance:{layoutView:{scene:[
        {ref:'a',elements:[{id:'body',kind:'rect',frame:{inset:10},fill:'#ff0000'}]},
        {ref:'locked',interactive:false,elements:[{id:'body',kind:'rect',fill:'#ff0000'}]},
        {ref:'g',elements:[{id:'cell',kind:'rect',fill:'#0000ff'}]},
        {ref:'line',kind:'line',width:4,color:'#00ff00'},
      ]}},
    };
    const options = {useAppearanceForHit: row => row.id === 'a', backend:window.patchmapBackend,camera:{initial:{center:[150,90],zoom:1,rotation:0}},
      interaction:{pickConnections:true,resolveSelectionTarget:id=>id.startsWith('g.')?'g':id}};
    const results = [];
    for (const edit of ['viewer','editor','controls']) {
      const view = edit !== 'viewer' ? createEditor(host,blueprint,{...options,transformControls:edit === 'controls'})
        : createViewer(host,{...options,...blueprint});
      try {
        await view.ready;
        if (view.selection.canSelect('locked')) throw new Error('locked rect selectable');
        const hits = [25,40,120,160].map(clientX => view.interaction.getTargetAt({clientX,clientY:80}));
        view.selection.set(['g']);
        results.push({hits,ids:view.selection.get(),bounds:['a','g','line'].map(id=>view.selection.getBounds(id))});
      } finally { view.dispose(); }
    }
    host.remove();
    return results;
  });
  assert.deepEqual(parity[0], parity[1]);
  assert.deepEqual(parity[0], parity[2]);
  assert.deepEqual(parity[0].hits, [null,'a','g','line']);
  assert.deepEqual(parity[0].ids, ['g']);
  assert.deepEqual(parity[0].bounds.slice(0,2), [{x:30,y:70,width:20,height:20},{x:100,y:60,width:120,height:40}]);

  await page.evaluate(async () => {
    const {createViewer} = await import('/src/three-viewer.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:180px;z-index:10000';
    const viewer = createViewer(host, {backend: window.patchmapBackend,
      camera: {initial: {center:[150,90], zoom:1, rotation:0}},
      structure: [
        {kind:'object',id:'a',placement:{x:20,y:60},bounds:{width:40,height:40}},
        {kind:'object',id:'b',placement:{x:220,y:60},bounds:{width:40,height:40}},
        {kind:'connection',id:'wire',links:[{source:'a',target:'b'}]},
      ],
      canSelectNonInteractive: row => row.id === 'b',
      appearance:{layoutView:{scene:[
        {ref:'a',elements:[{id:'body',kind:'rect',frame:{inset:10},fill:'#ff0000'}]},
        {ref:'b',interactive:false,elements:[{id:'body',kind:'rect',fill:'#ff0000'}]},
        {ref:'wire',kind:'line',width:6,color:'#00ff00'},
      ]}},
    });
    await viewer.ready;
    window.wireTest = {viewer,host};
  });
  try {
    const target = x => page.evaluate(clientX => wireTest.viewer.interaction.getTargetAt({clientX, clientY:80}), x);
    assert.equal(await target(140), null);
    await page.evaluate(() => wireTest.viewer.interaction.configure({pickConnections:true}));
    assert.equal(await target(140), 'wire');
    assert.deepEqual(await page.evaluate(() => wireTest.viewer.selection.getBounds('a')),
      {x:20,y:60,width:40,height:40});
    assert.deepEqual(await page.evaluate(() => wireTest.viewer.selection.getBounds('wire')),
      {x:40,y:77,width:200,height:6});
    assert.equal(await target(40), 'a');
    assert.equal(await target(255), null);
    await page.mouse.click(140,80);
    assert.deepEqual(await page.evaluate(() => wireTest.viewer.selection.get()), ['wire']);
    await page.evaluate(() => {
      wireTest.viewer.selection.set(['b']);
      wireTest.viewer.interaction.configure({drag:'box',partialIntersection:true});
    });
    assert.deepEqual(await page.evaluate(() => wireTest.viewer.selection.get()), ['b']);
    await page.mouse.move(120,60); await page.mouse.down();
    await page.mouse.move(155,100,{steps:4}); await page.mouse.up();
    assert.deepEqual(await page.evaluate(() => wireTest.viewer.selection.get()), ['wire']);
    await page.evaluate(() => wireTest.viewer.interaction.configure({pickConnections:false}));
    assert.equal(await target(140), null);
  } finally {
    await page.evaluate(() => {wireTest.viewer.dispose(); wireTest.host.remove(); delete window.wireTest;});
  }
  const mounted = await page.evaluate(async () => {
    const {createViewer} = await import('/src/three-viewer.mjs');
    const doc = await fetch('/tests/fixtures/storage-v1.json').then(r => r.json());
    const id = 'matrix.0.2', backend = window.patchmapBackend;
    const host = document.createElement('div');
    host.id = 'd37-layout';
    host.style.cssText = 'position:fixed;top:0;left:0;width:360px;height:270px;z-index:100';
    document.body.append(host);
    const treeHost = host.cloneNode();
    treeHost.id = 'd37-tree';
    treeHost.style.left = '380px';
    document.body.append(treeHost);
    const options = {...doc, backend, pixelRatio: 1};
    const early = createViewer(host, options);
    early.dispose(); early.dispose();
    const earlyError = await early.ready.then(() => null, e => e.message);
    const layout = createViewer(host, {...options, ariaLabel: 'Tile layout',
      camera: {initial: {center: [105, 65], zoom: 2, rotation: 0}}});
    const tree = createViewer(treeHost, {...options, view: 'treeView'});
    const events = {click: [], selection: [], changes: []};
    const off = layout.on('objectschange', e => events.changes.push(e));
    layout.on('click', e => events.click.push(e.objectId));
    layout.on('selectionchange', e => events.selection.push(e.selected));
    const before = layout.camera.getState();
    layout.objects.update(id, {elements:{update: [{id:"bar",frame:{heightFraction:0}}]}});
    const accepted = layout.objects.get(id);
    accepted.structure.placement.x = -1;
    const layoutCell = layout.objects.get(id);
    off();
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const submitted = async () => { await frame(); await frame(); };
    window.contract = {host, treeHost, layout, tree, id, events, frame, submitted};
    await Promise.all([layout.ready, tree.ready]);
    return {before, earlyError, keys: Object.keys(layout).sort(), selectionKeys: Object.keys(layout.selection).sort(),
      layoutSelectable: [id, 'matrix.0.1', 'note'].map(layout.selection.canSelect),
      treeSelectable: [id, 'matrix.0.1', 'note'].map(tree.selection.canSelect),
      interactionKeys: Object.keys(layout.interaction).sort(), initial: layout.camera.getState(),
      canvasName: host.querySelector('canvas').getAttribute('aria-label'), accepted: layoutCell.appearance.elements.find(e=>e.id==='bar').frame.heightFraction,
      sameCoordinates: layoutCell.structure.placement.x === tree.objects.get(id).structure.placement.x,
      fill: layoutCell.appearance.elements[0].fill, changes: events.changes,
      layoutLine: layout.objects.get('route').appearance.kind, treeNode: tree.objects.get('route').appearance.kind};
  });
  try {
    assert.deepEqual(mounted, {before: undefined, earlyError: 'DISPOSED',
      keys: ['appearance','camera','dispose','highlight','interaction','objects','on','ready','selection','setZoomRules','structure'],
      selectionKeys: ['add','canSelect','clear','get','getBounds','remove','set','toggle'], interactionKeys: ['cancelGesture','configure','getTargetAt'],
      layoutSelectable: [true, false, false], treeSelectable: [true, false, false],
      initial: {center: [105, 65], zoom: 2, rotation: 0}, canvasName: 'Tile layout', accepted: 0,
      sameCoordinates: true, fill: '#e6bd67', changes: [{revision: 1, ids: []}],
      layoutLine: 'line', treeNode: 'elements'});

    const point = await page.evaluate(async () => {
      const {layout, host, id, submitted, frame} = window.contract;
      const turning = layout.camera.rotateTo(115, {durationMs: 1200});
      let pose;
      do { await frame(); pose = layout.camera.getState(); } while (pose.rotation === 0);
      if (pose.rotation === 115) throw new Error('Expected an intermediate submitted rotation');
      layout.camera.setState(pose, {animate: false});
      await submitted();
      if ((await turning.finished).status !== 'cancelled') throw new Error('Rotation was not interrupted');
      window.contract.saved = pose;
      const {placement, bounds} = layout.structure.get(id);
      const dx = placement.x + bounds.width / 2 - pose.center[0];
      const dy = placement.y + bounds.height / 2 - pose.center[1];
      const angle = pose.rotation * Math.PI / 180, box = host.getBoundingClientRect();
      return {x: box.left + box.width / 2 + pose.zoom * (dx * Math.cos(angle) - dy * Math.sin(angle)),
        y: box.top + box.height / 2 + pose.zoom * (dx * Math.sin(angle) + dy * Math.cos(angle))};
    });
    await page.mouse.click(point.x, point.y);
    await page.evaluate(() => contract.submitted());
    const canvas = page.locator('#d37-layout canvas');
    const before = await canvas.screenshot();
    await page.evaluate(async () => {
      const {layout, saved, submitted} = window.contract;
      layout.camera.setState({center: [200, 150], zoom: .6, rotation: -50}, {animate: false});
      await submitted();
      layout.camera.setState(saved, {animate: false});
      await submitted();
    });
    assert.ok(before.equals(await canvas.screenshot()), 'restoring the submitted pose must reproduce its pixels');
    await page.mouse.click(point.x, point.y);
    await page.evaluate(() => {
      const {host, layout, id} = window.contract;
      host.querySelector('canvas').addEventListener('pointerup', () => {
        layout.objects.update(id, {visible: false});
        window.contract.visibleOnRelease = layout.objects.get(id).appearance.visible;
      }, {capture: true, once: true});
    });
    await page.mouse.click(point.x, point.y);
    await page.evaluate(() => contract.submitted());
    await page.mouse.click(point.x, point.y);
    const result = await page.evaluate(async () => {
      const {layout, tree, host, events, visibleOnRelease} = window.contract;
      // Induce a runtime draw error after ready, through the same backend used by this run.
      const {WebGPURenderer} = await import('three/webgpu');
      const original = WebGPURenderer.prototype.render;
      const error = new Promise(resolve => layout.on('error', resolve));
      try {
        WebGPURenderer.prototype.render = () => { throw new Error('D37_DRAW_FAILURE'); };
        layout.camera.panBy([1, 1], {animate: false});
        const failure = await error;
        return {clicks: events.click, changes: events.changes.length, selections: events.selection,
          visibleOnRelease, isolated: tree.selection.get(), error: failure.message, released: !host.childElementCount};
      } finally { WebGPURenderer.prototype.render = original; }
    });
    assert.deepEqual(result, {clicks: ['matrix.0.2','matrix.0.2','matrix.0.2',null], changes: 1,
      selections: [['matrix.0.2'], []], visibleOnRelease: false, isolated: [], error: 'D37_DRAW_FAILURE', released: true});
    return {restoredPixels: true, ...result};
  } finally {
    await page.evaluate(() => {
      const {layout, tree, host, treeHost} = window.contract;
      layout.dispose(); tree.dispose(); host.remove(); treeHost.remove(); delete window.contract;
    });
  }
}
