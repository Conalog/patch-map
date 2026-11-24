import assert from 'node:assert/strict';

// Exercise the package root as a service does. Browser coordinates and screenshots
// independently check the saved pose and the frame that pointer selection reads.
export async function verifyViewerInterface(page) {
  const mounted = await page.evaluate(async () => {
    const {createViewer} = await import('/src/index.mjs');
    const doc = await fetch('/examples/storage-v1.json').then(r => r.json());
    const id = 'roof.0.2', backend = window.patchmapBackend;
    const host = document.createElement('div');
    host.id = 'd37-layout';
    host.style.cssText = 'position:fixed;top:0;left:0;width:360px;height:270px;z-index:100';
    document.body.append(host);
    const treeHost = host.cloneNode();
    treeHost.id = 'd37-tree';
    treeHost.style.left = '380px';
    document.body.append(treeHost);
    const options = {document: doc, backend, pixelRatio: 1};
    const early = createViewer(host, options);
    early.dispose(); early.dispose();
    const earlyError = await early.ready.then(() => null, e => e.message);
    const layout = createViewer(host, {...options, ariaLabel: 'Panel layout',
      camera: {initial: {center: [105, 65], zoom: 2, rotation: 0}}});
    const tree = createViewer(treeHost, {...options, view: 'treeView'});
    const events = {click: [], selection: [], changes: []};
    const off = layout.on('objectschange', e => events.changes.push(e));
    layout.on('click', e => events.click.push(e.objectId));
    layout.on('selectionchange', e => events.selection.push(e.selected));
    const before = layout.camera.getState();
    layout.objects.update(id, {elements:[{id:"bar",frame:{heightFraction:0}}]});
    const accepted = layout.objects.get(id);
    accepted.structure.placement.x = -1;
    const layoutCell = layout.objects.get(id);
    off();
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const submitted = async () => { await frame(); await frame(); };
    window.contract = {host, treeHost, layout, tree, id, events, frame, submitted};
    await Promise.all([layout.ready, tree.ready]);
    return {before, earlyError, keys: Object.keys(layout).sort(), selectionKeys: Object.keys(layout.selection).sort(),
      interactionKeys: Object.keys(layout.interaction).sort(), initial: layout.camera.getState(),
      canvasName: host.querySelector('canvas').getAttribute('aria-label'), accepted: layoutCell.appearance.elements.find(e=>e.id==='bar').frame.heightFraction,
      sameCoordinates: layoutCell.structure.placement.x === tree.objects.get(id).structure.placement.x,
      fill: layoutCell.appearance.elements[0].fill, changes: events.changes,
      layoutLine: layout.objects.get('string').appearance.kind, treeNode: tree.objects.get('string').appearance.kind};
  });
  try {
    assert.deepEqual(mounted, {before: undefined, earlyError: 'DISPOSED',
      keys: ['camera','dispose','highlight','interaction','objects','on','ready','selection','structure'],
      selectionKeys: ['add','clear','get','remove','set','toggle'], interactionKeys: ['cancelGesture','configure'],
      initial: {center: [105, 65], zoom: 2, rotation: 0}, canvasName: 'Panel layout', accepted: 0,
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
    assert.deepEqual(result, {clicks: ['roof.0.2','roof.0.2','roof.0.2',null], changes: 1,
      selections: [['roof.0.2'], []], visibleOnRelease: false, isolated: [], error: 'D37_DRAW_FAILURE', released: true});
    return {restoredPixels: true, ...result};
  } finally {
    await page.evaluate(() => {
      const {layout, tree, host, treeHost} = window.contract;
      layout.dispose(); tree.dispose(); host.remove(); treeHost.remove(); delete window.contract;
    });
  }
}
