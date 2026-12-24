import assert from 'node:assert/strict';

export async function verifyTreeSelectionOutlines(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'width:140px;height:150px';
    const shared = 'grid.0.0';
    const documentV1 = {structure: [
      {kind: 'grid', id: 'grid', rows: 1, columns: 3, placement: {x: 0, y: 0},
        cellBounds: {width: 24, height: 14}, gap: {x: 0, y: 0}},
      {kind: 'connection', id: 'first', links: [{source: shared, target: 'grid.0.1'}]},
      {kind: 'connection', id: 'second', links: [{source: shared, target: 'grid.0.2'}]},
    ], appearance: {palette: {primary: {base: '#228833'}},
      definitions: {node: {elements: [{id: 'body', kind: 'rect', fill: '#000000'}]}},
      layoutView: {scene: []}, treeView: {roots: ['first', 'second'],
        defaultNode: {definition: 'node', size: {width: 24, height: 14}}}}};
    const pan = {x: 4, y: 4};
    const viewer = createDiagnosticViewer(host, {...documentV1, view: 'treeView',
      palette: {primary: {base: '#2563eb'}}, selectionOutlineColor: {token: 'primary.base'}, backend: window.patchmapBackend,
      capture: true, pixelRatio: 1, initialCamera: {pan, zoom: 1}});
    try {
      await viewer.ready;
      const occurrences = viewer.diagnostics.snapshot().objects.filter(node => viewer.diagnostics.core.selectionId(node.id) === shared)
        .map(node => viewer.diagnostics.core.object(node.id));
      const context = document.createElement('canvas').getContext('2d', {willReadFrequently: true});
      function selectionOutlines() {
        return occurrences.map(({x, y, height}) => {
          context.drawImage(viewer.diagnostics.frameCanvas, pan.x + x + 1, pan.y + y + height / 2, 1, 1, 0, 0, 1, 1);
          const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
          return Math.abs(r - 37) <= 1 && Math.abs(g - 99) <= 1 && Math.abs(b - 235) <= 1;
        });
      }
      const before = selectionOutlines();
      viewer.selection.set([shared]);
      viewer.selection.clear();
      viewer.selection.add([shared]);
      const pending = selectionOutlines();
      await new Promise(requestAnimationFrame);
      const selected = selectionOutlines();
      viewer.selection.clear();
      const clearing = selectionOutlines();
      await new Promise(requestAnimationFrame);
      return {before, pending, selected, clearing, cleared: selectionOutlines()};
    } finally {viewer.dispose(); host.remove();}
  });
  assert.deepEqual(result, {before: [false, false], pending: [false, false], selected: [true, true],
    clearing: [true, true], cleared: [false, false]});
  return result;
}

export async function verifySelectionStroke(page) {
  const samples = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'width:160px;height:120px';
    const documentV1 = {structure: [
      {kind: 'grid', id: 'grid', rows: 1, columns: 2, placement: {x: 0, y: 0},
        cellBounds: {width: 80, height: 40}, gap: {x: 4, y: 0}},
    ], appearance: {definitions: {tile: {elements: [
      {id: 'body', kind: 'rect', fill: '#000000'},
      {id: 'label', kind: 'text', text: 'Tile', frame: {x: 20, y: 5, width: 40, height: 12}},
    ]}}, layoutView: {scene: [{ref: 'grid', definition: 'tile'}]}}};
    const pan = {x: 8, y: 8};
    const sampleCanvas = document.createElement('canvas');
    const context = sampleCanvas.getContext('2d', {willReadFrequently: true});
    const samples = [];
    try {
      for (const pixelRatio of [1, 2]) {
        const viewer = createDiagnosticViewer(host, {...documentV1, backend: window.patchmapBackend,
          capture: true, pixelRatio, initialCamera: {pan, zoom: 1}});
        try {
          await viewer.ready;
          viewer.selection.set(['grid.0.0']);
          for (const zoom of [.25, 2 / 3, 5 / 6, 1, 4, .5]) {
            viewer.diagnostics.setCamera({pan, zoom, animation: false});
            await new Promise(requestAnimationFrame);
            const x = pan.x * pixelRatio, y = (pan.y + 20 * zoom) * pixelRatio;
            context.drawImage(viewer.diagnostics.frameCanvas, x, y, 8 * pixelRatio, 1, 0, 0, 8 * pixelRatio, 1);
            const row = context.getImageData(0, 0, 8 * pixelRatio, 1).data;
            // Locate the inner edge halfway between the black body and orange stroke.
            let width = 0;
            while (width < row.length / 4 && row[width * 4] >= 120) width++;
            const interior = pixelRatio * 4;
            samples.push({pixelRatio, zoom, width, rgb: Array.from(row.slice(interior, interior + 3))});
          }
        } finally {viewer.dispose();}
      }
    } finally {host.remove();}
    return samples;
  });
  for (const {pixelRatio, zoom, width, rgb} of samples) {
    const expected = Math.min(3, Math.max(2, zoom * 3)) * pixelRatio;
    assert.ok(Math.abs(width - expected) <= .5,
      `selection at zoom ${zoom}, DPR ${pixelRatio}: measured ${width}, expected ${expected} physical pixels`);
    if (zoom === 1) assert.ok(rgb.every((channel, i) => Math.abs(channel - [239, 108, 0][i]) <= 1),
      `default selection outline at DPR ${pixelRatio}: measured ${rgb}`);
  }
  return samples;
}

// Called by browser.mjs so this uses its Chrome, backend, page-error collection
// and worktree-identity check. Only frame submission is controlled by the test.
export async function verifySelectionGestures(page) {
  await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const previous = {request: window.requestAnimationFrame, cancel: window.cancelAnimationFrame};
    const callbacks = new Map();
    let serial = 0, time = performance.now();
    window.requestAnimationFrame = callback => {callbacks.set(++serial, callback); return serial;};
    window.cancelAnimationFrame = id => callbacks.delete(id);
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:190px;z-index:100000';
    host.tabIndex = 0;
    const documentV1 = {structure: [
      {kind: 'grid', id: 'matrix', rows: 2, columns: 4, emptyCells: [[0, 1]],
        placement: {x: 20, y: 30}, cellBounds: {width: 30, height: 30}, gap: {x: 10, y: 20}},
      ...['bottom', 'top', 'cover', 'hidden'].map(id => ({kind: 'object', id,
        placement: {x: id === 'cover' ? 20 : id === 'hidden' ? 100 : 210, y: 30},
        bounds: {width: 30, height: 30}})),
      {kind: 'grid', id: 'distant', rows: 1, columns: 128, placement: {x: 10000, y: 10000},
        cellBounds: {width: 10, height: 10}, gap: {x: 0, y: 0}},
      {kind: 'object', id: 'moving', placement: {x: 10000, y: 10000}, bounds: {width: 20, height: 12}},
    ], appearance: {definitions: {tile: {elements: [{id: 'body', kind: 'rect', fill: '#31557a'}]}},
      layoutView: {scene: [
        {ref: 'matrix', definition: 'tile'}, {ref: 'bottom', definition: 'tile'},
        {ref: 'top', definition: 'tile'},
        {ref: 'cover', definition: 'tile', interactive: false},
        {ref: 'hidden', definition: 'tile', visible: false},
        {ref: 'distant', definition: 'tile'}, {ref: 'moving', definition: 'tile'},
      ]}}};
    const counts = [], changes = [], pointers = [], legacy = [], gestures = [], hover = [], tooltips = [], resolverCalls = [];
    let viewer;
    const state = {host, counts, changes, pointers, legacy, gestures, hover, tooltips, resolverCalls, extraDisposers: [],
      advance(ms = 16) {
        time += ms;
        for (const [id, callback] of [...callbacks]) if (callbacks.delete(id)) callback(time);
      },
      resetEvents() {
        for (const events of [counts, changes, pointers, legacy, gestures, hover, tooltips, resolverCalls]) events.length = 0;
      },
      pixels() {
        const canvas = document.createElement('canvas');
        canvas.width = 320; canvas.height = 190;
        const context = canvas.getContext('2d');
        context.drawImage(viewer.diagnostics.frameCanvas, 0, 0);
        return Array.from(context.getImageData(135, 75, 40, 40).data);
      },
      finish() {
        for (const release of [state.disposeChange, state.disposePointer, state.disposeGesture,
          state.disposeHover, state.disposeTooltip, ...state.extraDisposers]) release?.();
        host.removeEventListener('keydown', keydown); host.removeEventListener('keyup', keyup);
        viewer?.dispose(); host.remove();
        window.requestAnimationFrame = previous.request;
        window.cancelAnimationFrame = previous.cancel;
        delete window.selectionTest;
      },
    };
    // Modifier and Escape policy belongs to the host application.
    function keydown(event) {
      if (event.key === 'Shift') viewer.interaction.configure({drag: 'box', operation: 'add'});
      if (event.key === 'Escape') viewer.interaction.cancelGesture();
    }
    function keyup(event) {
      if (event.key === 'Shift') viewer.interaction.configure({drag: 'pan', operation: 'replace'});
    }
    window.selectionTest = state;
    try {
      viewer = state.viewer = createDiagnosticViewer(host, {...documentV1, backend: window.patchmapBackend, camera: {animate: false},
        capture: true, pixelRatio: 1, initialCamera: {pan: {x: 0, y: 0}, zoom: 1}});
      viewer.on('click', event => { legacy.push(event.objectId); counts.push(event.clickCount); });
      state.disposeChange = viewer.on('selectionchange', event => changes.push(structuredClone(event)));
      state.disposePointer = viewer.on('selectionchange', event => { if (event.source === 'pointer') pointers.push(structuredClone(event)); });
      state.disposeGesture = viewer.on('gesture', event => gestures.push(structuredClone(event)));
      state.disposeHover = viewer.on('hover', event => hover.push(structuredClone(event)));
      state.disposeTooltip = viewer.on('tooltip', event => tooltips.push(structuredClone(event)));
      host.addEventListener('keydown', keydown); host.addEventListener('keyup', keyup);
      await window.waitForCanvas(viewer);
      viewer.diagnostics.canvas.addEventListener('pointerdown', event => {state.pointerId = event.pointerId;});
      state.advance();
      await viewer.ready;
    } catch (error) {state.finish(); throw error;}
  });

  const read = () => page.evaluate(() => ({selected: selectionTest.viewer.selection.get(),
    snapshot: selectionTest.viewer.diagnostics.snapshot().selectedIds, changes: selectionTest.changes,
    pointers: selectionTest.pointers, legacy: selectionTest.legacy, counts: selectionTest.counts,
    gestures: selectionTest.gestures, hover: selectionTest.hover, tooltips: selectionTest.tooltips,
    resolverCalls: selectionTest.resolverCalls,
    camera: selectionTest.viewer.diagnostics.snapshot().camera}));
  const sorted = ids => [...ids].sort();
  const selected = async ids => {
    const state = await read();
    assert.deepEqual(sorted(state.selected), sorted(ids));
    assert.deepEqual(sorted(state.snapshot), sorted(ids), 'snapshot must report every selected ID');
    return state;
  };
  const reset = async (ids = [], interaction = {drag: 'pan', operation: 'replace'}) => {
    await page.evaluate(({ids, interaction}) => {
      const {viewer} = selectionTest;
      viewer.interaction.cancelGesture();
      viewer.selection.set(ids);
      viewer.interaction.configure({drag: 'pan', operation: 'replace', partialIntersection: false,
        paintRadius: 2, showPaintPath: true, clearOnBlankClick: 'single', deselectOnTargetDoubleClick: false,
        pinOnContextMenu: false, hoverDuringPress: false, wheelZoom: true,
        resolvePointSelection: null, resolveGesture: null, isSelectable: null, ...interaction});
      viewer.diagnostics.setCamera({pan: {x: 0, y: 0}, zoom: 1});
      selectionTest.advance(); selectionTest.resetEvents();
    }, {ids, interaction});
  };
  const drag = async (from, to, options = {}) => {
    await page.mouse.move(...from); await page.mouse.down(options);
    await page.mouse.move(...to); await page.mouse.up(options);
  };
  const event = (actual, expected) => {
    assert.deepEqual({selected: sorted(actual.selected), added: sorted(actual.added), removed: sorted(actual.removed),
      source: actual.source, gesture: actual.gesture}, {...expected,
      selected: sorted(expected.selected), added: sorted(expected.added), removed: sorted(expected.removed)});
  };
  const result = {};
  try {
    const api = await page.evaluate(() => {
      const {viewer, changes, pointers, legacy} = selectionTest;
      viewer.selection.set(['matrix.0.0', 'matrix.0.2']);
      viewer.selection.add(['matrix.0.3']);
      viewer.selection.remove(['matrix.0.0']);
      viewer.selection.toggle(['matrix.0.2', 'matrix.1.0']);
      const beforeClear = viewer.selection.get();
      viewer.selection.clear();
      return {beforeClear, changes, pointers, legacy};
    });
    assert.deepEqual(sorted(api.beforeClear), ['matrix.0.3', 'matrix.1.0']);
    assert.equal(api.changes.length, 5);
    event(api.changes[0], {selected: ['matrix.0.0', 'matrix.0.2'], added: ['matrix.0.0', 'matrix.0.2'], removed: [], source: 'api', gesture: null});
    event(api.changes[3], {selected: ['matrix.0.3', 'matrix.1.0'], added: ['matrix.1.0'], removed: ['matrix.0.2'], source: 'api', gesture: null});
    assert.deepEqual(api.pointers, []); assert.deepEqual(api.legacy, []);
    await selected([]);
    result.api = true;

    await reset();
    for (const [point, id] of [[[225, 45], 'top'], [[25, 45], 'matrix.0.0'], [[105, 45], 'matrix.0.2'], [[65, 45], null]]) {
      await page.mouse.click(...point);
      await selected(id ? [id] : []);
    }
    let state = await read();
    assert.deepEqual(state.legacy, ['top', 'matrix.0.0', 'matrix.0.2', null]);
    assert.equal(state.changes.length, 4); assert.deepEqual(state.pointers, state.changes);
    event(state.pointers[0], {selected: ['top'], added: ['top'], removed: [], source: 'pointer', gesture: 'point'});
    event(state.pointers[3], {selected: [], added: [], removed: ['matrix.0.2'], source: 'pointer', gesture: 'point'});
    result.point = true;

    await reset();
    await page.mouse.click(25, 45); await page.mouse.click(25, 45);
    await page.mouse.dblclick(25, 45);
    state = await selected(['matrix.0.0']);
    assert.equal(state.changes.length, 1, 'default repeated target clicks must preserve membership');
    assert.deepEqual(state.legacy, Array(4).fill('matrix.0.0'), 'legacy point notification repeats even without a selection change');
    await reset(['matrix.0.0'], {clearOnBlankClick: 'double'});
    await page.mouse.click(65, 45); await selected(['matrix.0.0']);
    await page.waitForTimeout(550); // The preceding single click is a separate sequence.
    await page.mouse.dblclick(65, 45); state = await selected([]);
    assert.equal(state.changes.length, 1, 'double blank policy clears once');
    await reset(['matrix.0.0'], {clearOnBlankClick: 'never'});
    await page.mouse.click(65, 45); await page.mouse.dblclick(65, 45);
    state = await selected(['matrix.0.0']); assert.deepEqual(state.changes, []);
    await reset(['matrix.0.0'], {deselectOnTargetDoubleClick: true});
    await page.mouse.click(25, 45); await selected(['matrix.0.0']);
    await page.waitForTimeout(550);
    await page.mouse.dblclick(25, 45); state = await selected([]);
    assert.equal(state.changes.length, 1, 'target double-click policy deselects once');
    await reset();
    await page.mouse.dblclick(25, 45);
    await page.mouse.click(25, 45);
    await page.evaluate(() => selectionTest.viewer.interaction.configure({clickContext: 'next'}));
    await page.mouse.dblclick(25, 45);
    assert.deepEqual((await selected(['matrix.0.0'])).counts, [1, 2, 1, 1, 2]);
    result.repeatedClicks = true;

    await reset();
    await page.evaluate(() => selectionTest.viewer.interaction.configure({resolvePointSelection: query => {
      selectionTest.resolverCalls.push(structuredClone(query));
      if (query.objectId === 'matrix.0.0' && query.modifiers.ctrl) return ['matrix.0.0', 'matrix.0.2'];
      if (query.objectId === 'top') return [];
      return undefined;
    }}));
    await page.keyboard.down('Control');
    await page.mouse.click(25, 45);
    await page.keyboard.up('Control');
    state = await selected(['matrix.0.0', 'matrix.0.2']);
    const query = state.resolverCalls[0];
    assert.equal(query.objectId, 'matrix.0.0'); assert.deepEqual(query.selected, []);
    assert.equal(query.operation, 'replace');
    assert.deepEqual(query.modifiers, {ctrl: true, meta: false, shift: false, alt: false});
    await page.mouse.click(145, 45); state = await selected(['matrix.0.3']);
    assert.deepEqual(sorted(state.resolverCalls[1].selected), ['matrix.0.0', 'matrix.0.2']);
    await page.mouse.click(225, 45); state = await selected([]);
    assert.deepEqual(state.legacy, ['matrix.0.0', 'matrix.0.3', 'top']);
    assert.ok(state.changes.every(change => change.source === 'pointer' && change.gesture === 'point'));
    result.pointResolver = true;

    await reset([], {pinOnContextMenu: true});
    await page.mouse.move(350, 150); // Begin with no hovered owner.
    await page.evaluate(() => selectionTest.resetEvents());
    await page.mouse.move(25, 45); await page.mouse.move(26, 46); await page.mouse.move(105, 45);
    state = await read();
    assert.deepEqual(state.hover.map(({objectId, phase}) => [objectId, phase]), [
      ['matrix.0.0', 'hover'], ['matrix.0.0', 'move'], ['matrix.0.0', 'leave'], ['matrix.0.2', 'hover'],
    ]);
    assert.deepEqual(state.hover[0].screen, {x: 25, y: 45});
    assert.deepEqual(state.hover[0].world, {x: 25, y: 45});
    assert.equal(state.hover[0].pointerType, 'mouse');
    assert.deepEqual(state.tooltips.map(({objectId, phase}) => [objectId, phase]), [
      ['matrix.0.0', 'show'], ['matrix.0.0', 'move'], ['matrix.0.2', 'show'],
    ]);
    await page.mouse.click(25, 45, {button: 'right'});
    state = await selected([]);
    assert.deepEqual(state.changes, []); assert.deepEqual(state.legacy, []);
    assert.equal(state.tooltips.at(-1).phase, 'pin'); assert.equal(state.tooltips.at(-1).pinned, true);
    assert.equal(state.tooltips.at(-1).objectId, 'matrix.0.0');
    const pinnedCount = state.tooltips.length;
    await page.mouse.move(225, 45); await page.mouse.move(350, 150);
    state = await read(); assert.equal(state.tooltips.length, pinnedCount, 'hover and leave must preserve pinned tooltip');
    await page.mouse.click(225, 45); state = await selected(['top']);
    assert.equal(state.tooltips.at(-1).objectId, 'top');
    assert.equal(state.tooltips.at(-1).phase, 'show'); assert.equal(state.tooltips.at(-1).pinned, false);
    await page.mouse.move(350, 150); state = await read();
    assert.equal(state.tooltips.at(-1).phase, 'hide');
    result.hoverTooltip = true;

    await reset(['matrix.1.0']);
    await drag([260, 130], [280, 145]);
    await page.evaluate(() => selectionTest.advance());
    state = await selected(['matrix.1.0']);
    assert.deepEqual(state.changes, []); assert.deepEqual(state.legacy, []);
    assert.notDeepEqual(state.camera.pan, {x: 0, y: 0});
    await reset(['matrix.1.0'], {drag: 'box', operation: 'replace'});
    await drag([260, 130], [280, 145], {button: 'middle'});
    await page.evaluate(() => selectionTest.advance());
    state = await selected(['matrix.1.0']);
    assert.deepEqual(state.changes, []); assert.deepEqual(state.legacy, []);
    assert.notDeepEqual(state.camera.pan, {x: 0, y: 0});
    result.pan = true;

    await reset(['matrix.1.0']);
    await page.evaluate(() => selectionTest.host.focus());
    await page.keyboard.down('Shift');
    await page.mouse.move(15, 25); await page.mouse.down(); await page.mouse.move(90, 65);
    assert.deepEqual((await read()).changes, [], 'box must commit only on release');
    await page.keyboard.up('Shift'); // Host changes to pan/replace during this box/add gesture.
    await page.mouse.move(175, 65); await page.mouse.up();
    state = await selected(['matrix.1.0', 'matrix.0.0', 'matrix.0.2', 'matrix.0.3']);
    assert.equal(state.changes.length, 1); assert.deepEqual(state.pointers, state.changes);
    assert.deepEqual(state.legacy, []);
    event(state.changes[0], {selected: state.selected, added: ['matrix.0.0', 'matrix.0.2', 'matrix.0.3'], removed: [], source: 'pointer', gesture: 'box'});
    assert.deepEqual(state.camera.pan, {x: 0, y: 0});
    result.hostModifiers = true;

    for (const partialIntersection of [false, true]) {
      await reset(['matrix.1.0'], {drag: 'box', operation: 'replace', partialIntersection});
      await drag([15, 25], [35, 45]);
      await selected(partialIntersection ? ['matrix.0.0'] : []);
    }
    await reset(['matrix.0.0', 'matrix.0.2', 'matrix.1.0'], {drag: 'box', operation: 'remove'});
    await drag([15, 25], [175, 65]);
    state = await selected(['matrix.1.0']);
    event(state.changes[0], {selected: ['matrix.1.0'], added: [], removed: ['matrix.0.0', 'matrix.0.2'], source: 'pointer', gesture: 'box'});
    result.box = true;

    // Chrome on a Mac trackpad can report capture loss with no buttons down,
    // then a buttonless move, just before the actual primary release.
    for (const drag of ['pan', 'box', 'paint']) {
      await reset([], {drag});
      await page.mouse.move(25, 45); await page.mouse.down(); await page.mouse.move(27, 45);
      await page.evaluate(() => {
        const {viewer, pointerId} = selectionTest;
        for (const type of ['lostpointercapture', 'pointermove']) {
          viewer.diagnostics.canvas.dispatchEvent(new PointerEvent(type, {bubbles: true, isPrimary: true,
            pointerId, pointerType: 'mouse', clientX: 27, clientY: 45, buttons: 0}));
        }
      });
      await page.mouse.up();
      state = await selected(['matrix.0.0']);
      assert.deepEqual(state.legacy, ['matrix.0.0'], drag);
      assert.deepEqual(state.gestures, [], drag);
    }
    result.clickAfterCaptureLoss = true;

    for (const mode of ['box', 'paint']) for (const finish of ['canvas', 'outside', 'cancel', 'held loss', 'blur', 'abandoned']) {
      await reset(['matrix.1.3'], {drag: mode, operation: 'add', partialIntersection: true});
      await page.mouse.move(25, 35); await page.mouse.down();
      // A detour and revisit belong to the paint path, outside the final box.
      await page.mouse.move(25, 95); await page.mouse.move(25, 45); await page.mouse.move(90, 45);
      await page.evaluate(finish => {
        const {viewer, pointerId} = selectionTest;
        const fire = (target, type, x, y, buttons, button = -1) => target.dispatchEvent(new PointerEvent(type,
          {bubbles: true, pointerId, pointerType: 'mouse', clientX: x, clientY: y, buttons, button}));
        fire(viewer.diagnostics.canvas, 'lostpointercapture', 90, 45, finish === 'held loss' ? 1 : 0);
        if (finish === 'cancel') fire(document.body, 'pointercancel', 90, 45, 0);
        if (finish === 'blur') window.dispatchEvent(new Event('blur'));
        fire(viewer.diagnostics.canvas, 'pointermove', 101, 95, 0);
        if (finish === 'abandoned') return;
        fire(finish === 'canvas' ? viewer.diagnostics.canvas : document.body, 'pointerup', finish === 'outside' ? 335 : 175, 55, 0, 0);
      }, finish);
      if (finish === 'abandoned') {
        await page.waitForFunction(() => selectionTest.gestures.at(-1)?.phase === 'cancel', null, {polling: 20});
      }
      await page.mouse.up();
      const completed = finish === 'canvas' || finish === 'outside';
      const hits = ['matrix.0.0'];
      if (mode === 'paint') hits.push('matrix.1.0');
      hits.push('matrix.0.2', 'matrix.0.3');
      // Paint breaks simultaneous contacts in topmost-first order.
      if (finish === 'outside') hits.push(...(mode === 'paint' ? ['top', 'bottom'] : ['bottom', 'top']));
      state = await selected(completed ? ['matrix.1.3', ...hits] : ['matrix.1.3']);
      if (completed) assert.deepEqual(state.gestures.at(-1).ids, hits, mode + ' ' + finish);
      assert.equal(state.changes.length, completed ? 1 : 0, finish);
      assert.deepEqual(state.gestures.filter(e => ['end', 'cancel'].includes(e.phase)).map(e => e.phase),
        [completed ? 'end' : 'cancel'], finish);
    }

    // The marquee overlaps just 1 CSS pixel of each of two disjoint tiles.
    const both = ['matrix.0.0', 'matrix.0.2'];
    for (const [change, expected] of [
      ['wheel', both], ['queued pan', both], ['published pan', ['matrix.0.2']],
      ['surface moved', ['matrix.0.2']], ['surface scaled', ['matrix.0.0']], ['outside surface', []],
    ]) {
      await reset(['matrix.1.3'], {drag: 'box', partialIntersection: true});
      await page.mouse.move(49, 40); await page.mouse.down(); await page.mouse.move(101, 50);
      assert.deepEqual((await read()).gestures.at(-1).ids, both);
      if (change === 'wheel') {
        await page.mouse.wheel(0, 1);
        await page.waitForFunction(() => {
          selectionTest.advance();
          return selectionTest.viewer.diagnostics.snapshot().camera.zoom < 1;
        }, null, {polling: 10});
      } else {
        await page.evaluate(change => {
          const {viewer, host} = selectionTest;
          if (change === 'surface moved') host.style.left = '-4px';
          else if (change === 'outside surface') host.style.left = '110px';
          else if (change === 'surface scaled') {
            host.style.transformOrigin = '0 0';
            host.style.transform = 'scale(1.1)';
          } else viewer.diagnostics.setCamera({pan: {x: -4, y: 0}, zoom: 1});
          if (change === 'published pan') selectionTest.advance();
        }, change);
      }
      await page.mouse.up();
      state = await selected(expected);
      assert.equal(state.gestures.at(-1).phase, 'end', change);
      assert.deepEqual(state.gestures.at(-1).ids, expected, change);
      assert.equal(state.changes.length, 1, change);
      await page.evaluate(() => {
        selectionTest.host.style.left = '0px';
        selectionTest.host.style.transform = '';
      });
    }
    result.partialBoxOnChangingView = true;

    await reset(['matrix.1.1'], {drag: 'paint', operation: 'toggle', paintRadius: 2});
    await page.mouse.move(25, 95); await page.mouse.down();
    await page.mouse.move(165, 95); // One event spans all four cells.
    await page.mouse.move(25, 95); await page.mouse.move(350, 95);
    const paintPath = page.locator('body > canvas[aria-hidden="true"]');
    assert.equal(await paintPath.count(), 1);
    state = await selected(['matrix.1.1']); assert.deepEqual(state.changes, []);
    await page.mouse.up();
    assert.equal(await paintPath.count(), 0);
    state = await selected(['matrix.1.0', 'matrix.1.2', 'matrix.1.3']);
    assert.equal(state.changes.length, 1); assert.deepEqual(state.pointers, state.changes);
    assert.deepEqual(state.legacy, []);
    event(state.changes[0], {selected: state.selected, added: state.selected, removed: ['matrix.1.1'], source: 'pointer', gesture: 'paint'});
    result.paint = true;

    await reset([], {drag: 'paint', showPaintPath: false});
    await page.mouse.move(25, 95); await page.mouse.down(); await page.mouse.move(165, 95);
    assert.equal(await paintPath.count(), 0);
    const live = await selected([]);
    assert.ok(live.gestures.some(({phase, ids}) => phase === 'update' && ids.includes('matrix.1.1')));
    await page.mouse.up();
    const committed = await read();
    assert.deepEqual(committed.selected, committed.gestures.at(-1).ids);
    assert.ok(committed.selected.includes('matrix.1.1'));

    for (const [scaleX, scaleY] of [[2, 1], [1, 2]]) {
      await page.evaluate(([x, y]) => {
        selectionTest.host.style.transformOrigin = 'top left';
        selectionTest.host.style.transform = 'scale(' + x + ',' + y + ')';
      }, [scaleX, scaleY]);
      for (const distance of [7, 11]) {
        await reset([], {drag: 'paint', paintRadius: 10});
        const y = 30 * scaleY - distance;
        await drag([25 * scaleX, y], [45 * scaleX, y]);
        await selected(distance < 10 ? ['matrix.0.0'] : []);
      }
    }
    await page.evaluate(() => { selectionTest.host.style.transform = ''; });
    result.cssPaintRadius = true;

    await reset([], {drag: 'paint', operation: 'replace', paintRadius: 2});
    await page.mouse.move(165, 95); await page.mouse.down();
    await page.mouse.move(25, 95); await page.mouse.move(165, 95); await page.mouse.move(25, 95);
    state = await read(); assert.deepEqual(state.changes, []);
    await page.mouse.up();
    state = await selected(['matrix.1.3', 'matrix.1.2', 'matrix.1.1', 'matrix.1.0']);
    const paintEvents = state.gestures.filter(event => event.gesture === 'paint');
    assert.equal(paintEvents[0].phase, 'start'); assert.deepEqual(paintEvents[0].ids, []);
    assert.equal(paintEvents[0].objectId, 'matrix.1.3');
    assert.equal(paintEvents.at(-1).phase, 'end');
    const ordered = ['matrix.1.3', 'matrix.1.2', 'matrix.1.1', 'matrix.1.0'];
    assert.deepEqual(paintEvents.filter(event => event.phase === 'update').flatMap(event => event.ids), ordered,
      'updates must report only newly touched IDs in directed stroke order');
    assert.deepEqual(paintEvents.at(-1).ids, ordered, 'end must retain the full first-touch order');
    assert.equal(paintEvents.filter(event => event.phase === 'start').length, 1);
    assert.equal(paintEvents.filter(event => event.phase === 'end').length, 1);
    assert.deepEqual(state.selected, ordered, 'paint replace must preserve first-touch order');
    result.orderedPaint = true;

    await reset(['matrix.0.0'], {drag: 'paint', operation: 'replace'});
    await page.evaluate(() => {
      const {viewer, extraDisposers} = selectionTest;
      selectionTest.reentry = [];
      extraDisposers.push(viewer.on('gesture', event => {
        selectionTest.reentry.push('first:' + event.phase);
        if (event.phase === 'start') viewer.interaction.cancelGesture();
      }));
      extraDisposers.push(viewer.on('gesture', event => selectionTest.reentry.push('second:' + event.phase)));
    });
    await drag([165, 95], [25, 95]);
    state = await selected(['matrix.0.0']);
    assert.deepEqual(state.changes, []);
    assert.deepEqual(state.gestures.map(event => event.phase), ['start', 'cancel']);
    assert.deepEqual(await page.evaluate(() => selectionTest.reentry),
      ['first:start', 'second:start', 'first:cancel', 'second:cancel'],
      'reentrant cancellation must finish delivering start before delivering cancel');
    await page.evaluate(() => selectionTest.extraDisposers.splice(0).forEach(release => release()));
    result.gestureReentry = true;

    await reset();
    await page.evaluate(() => selectionTest.viewer.interaction.configure({
      isSelectable: id => id.startsWith('matrix.') && id !== 'matrix.0.2' && id !== 'matrix.1.1',
    }));
    await page.evaluate(() => selectionTest.viewer.selection.set(['matrix.0.2']));
    await selected(['matrix.0.2']); // The host predicate filters pointer candidates only.
    await page.mouse.click(225, 45); await selected([]);
    await page.mouse.click(105, 45); state = await selected([]);
    assert.equal(state.tooltips.at(-1).objectId, 'matrix.0.2', 'a filtered owner still supplies its tooltip');
    await page.evaluate(() => selectionTest.viewer.interaction.configure({isSelectable: id => id !== 'top'}));
    await page.mouse.click(225, 45); state = await selected([]);
    assert.equal(state.tooltips.at(-1).objectId, 'top', 'filtered topmost owner prevents selecting through it');
    await page.mouse.click(65, 45); state = await selected([]);
    assert.deepEqual(state.legacy, ['top', 'matrix.0.2', 'top', null], 'click reports filtered hits and distinguishes empty space');
    assert.equal(state.pointers.length, 1);
    event(state.pointers[0], {selected: [], added: [], removed: ['matrix.0.2'], source: 'pointer', gesture: 'point'});
    await page.evaluate(() => selectionTest.viewer.interaction.configure({
      isSelectable: id => id.startsWith('matrix.') && id !== 'matrix.0.2' && id !== 'matrix.1.1',
    }));
    await page.mouse.click(25, 45); await selected(['matrix.0.0']);
    await page.evaluate(() => selectionTest.viewer.interaction.configure({drag: 'box'}));
    await drag([15, 25], [175, 65]); await selected(['matrix.0.0', 'matrix.0.3']);
    await page.evaluate(() => selectionTest.viewer.interaction.configure({drag: 'paint'}));
    await drag([165, 95], [25, 95]); await selected(['matrix.1.3', 'matrix.1.2', 'matrix.1.0']);
    result.selectableFilter = true;

    await reset(['matrix.1.0', 'matrix.1.1', 'matrix.1.2', 'matrix.1.3'], {drag: 'pan', operation: 'add'});
    await page.evaluate(() => {
      selectionTest.operationCalls = [];
      selectionTest.viewer.interaction.configure({resolveGesture: query => {
        selectionTest.operationCalls.push(structuredClone(query));
        return {drag: 'paint', operation: query.selected.includes(query.objectId) ? 'remove' : 'add'};
      }});
    });
    await drag([165, 95], [25, 95]);
    state = await selected([]);
    assert.ok(state.gestures.every(event => event.operation === 'remove'));
    await drag([165, 95], [25, 95]);
    state = await selected(['matrix.1.3', 'matrix.1.2', 'matrix.1.1', 'matrix.1.0']);
    const operationCalls = await page.evaluate(() => selectionTest.operationCalls);
    assert.equal(operationCalls.length, 2, 'operation resolver runs once per pointerdown');
    assert.equal(operationCalls[0].objectId, 'matrix.1.3');
    assert.equal(operationCalls[0].drag, 'pan'); assert.equal(operationCalls[0].operation, 'add');
    assert.deepEqual(operationCalls[1].selected, []);
    assert.equal(state.gestures.at(-1).operation, 'add');
    result.gestureResolver = true;

    await reset();
    await page.mouse.move(25, 45);
    await page.evaluate(() => {
      selectionTest.resetEvents();
      selectionTest.viewer.diagnostics.canvas.dispatchEvent(new PointerEvent('pointerleave',
        {pointerId: 22, pointerType: 'touch', isPrimary: false}));
    });
    state = await read();
    assert.deepEqual(state.hover, []);
    assert.deepEqual(state.tooltips, []);

    for (const mode of ['box', 'paint', 'pan']) for (const hoverDuringPress of [false, true]) {
      await reset([], {drag: mode, hoverDuringPress});
      await page.mouse.move(25, 45); await page.mouse.down();
      await page.evaluate(() => selectionTest.resetEvents());
      await page.mouse.move(105, 45);
      state = await read();
      if (hoverDuringPress) {
        assert.equal(state.hover.at(-1).objectId, 'matrix.0.2');
        assert.equal(state.tooltips.at(-1).objectId, 'matrix.0.2');
      } else {
        assert.deepEqual(state.hover, []); assert.deepEqual(state.tooltips, []);
      }
      await page.mouse.up();
      state = await read();
      assert.equal(state.hover.at(-1)?.objectId, 'matrix.0.2', mode);
      assert.equal(state.tooltips.at(-1)?.objectId, 'matrix.0.2', mode);
      assert.equal(state.hover.filter(e => e.objectId === 'matrix.0.2').length, 1);
    }
    result.releaseHover = true;
    await reset([], {wheelZoom: false});
    const wheel = await page.evaluate(() => {
      const {viewer} = selectionTest;
      const dispatch = () => {
        const event = new WheelEvent('wheel', {clientX: 100, clientY: 100, deltaY: -100,
          bubbles: true, cancelable: true});
        const propagated = viewer.diagnostics.canvas.dispatchEvent(event);
        selectionTest.advance();
        return {propagated, prevented: event.defaultPrevented, camera: viewer.diagnostics.snapshot().camera};
      };
      const disabled = dispatch();
      viewer.interaction.configure({wheelZoom: true});
      return {disabled, enabled: dispatch()};
    });
    assert.deepEqual(wheel.disabled, {propagated: true, prevented: false, camera: {pan: {x: 0, y: 0}, zoom: 1}},
      'disabled wheel zoom must leave the event available to the host');
    assert.equal(wheel.enabled.propagated, false); assert.equal(wheel.enabled.prevented, true);
    assert.ok(wheel.enabled.camera.zoom > 1);
    result.hostControls = true;

    for (const cancellation of ['escape', 'pointercancel', 'lostcapture', 'blur']) {
      await reset(['matrix.0.0'], {drag: 'paint', operation: 'replace', paintRadius: 2});
      await page.evaluate(() => selectionTest.host.focus());
      await page.mouse.move(25, 95); await page.mouse.down(); await page.mouse.move(165, 95);
      if (cancellation === 'escape') await page.keyboard.press('Escape');
      else await page.evaluate(cancellation => {
        const {viewer, pointerId} = selectionTest;
        if (cancellation === 'pointercancel') viewer.diagnostics.canvas.dispatchEvent(new PointerEvent('pointercancel', {pointerId, bubbles: true}));
        if (cancellation === 'lostcapture') viewer.diagnostics.canvas.releasePointerCapture(pointerId);
        if (cancellation === 'blur') window.dispatchEvent(new Event('blur'));
      }, cancellation);
      await page.mouse.move(164, 95); // Flush pending capture loss before release.
      await page.mouse.up();
      state = await selected(['matrix.0.0']);
      assert.deepEqual(state.changes, [], cancellation); assert.deepEqual(state.pointers, [], cancellation);
      assert.deepEqual(state.legacy, [], cancellation);
      assert.equal(state.gestures.at(-1).phase, 'cancel', cancellation);
      assert.equal(state.gestures.filter(event => event.phase === 'end').length, 0, cancellation);
    }
    result.cancel = true;

    await reset();
    const outlinePixels = await page.evaluate(() => {
      const before = selectionTest.pixels();
      selectionTest.viewer.selection.set(['matrix.1.3']); selectionTest.advance();
      const after = selectionTest.pixels();
      return before.reduce((count, value, i) => count + (i % 4 === 0 &&
        before.slice(i, i + 4).some((channel, offset) => channel !== after[i + offset]) ? 1 : 0), 0);
    });
    assert.ok(outlinePixels > 0, 'selection must change rendered pixels around the selected owner');
    result.selectionOutlinePixels = outlinePixels;

    // The last group contains the distant grid and one movable object. Its
    // cached bounds exclude the new location until the new placement is drawn.
    const oldSpot = {x: 30, y: 145}, newSpot = {x: 4, y: 118};
    const moveOwner = spot => page.evaluate(spot => selectionTest.viewer.objects.update('moving', {placement: spot}), spot);
    const cross = ({x, y}) => drag([x - 2, y + 2], [x + 6, y + 6]);
    for (const mode of ['box', 'paint']) {
      await moveOwner(oldSpot);
      await reset([], {drag: mode, partialIntersection: true});
      await cross(oldSpot); await selected(['moving']);
      await moveOwner(newSpot);
      await cross(newSpot); await selected([]);
      await cross(oldSpot); await selected(['moving']);
      await page.evaluate(() => selectionTest.advance());
      await cross(oldSpot); await selected([]);
      await cross(newSpot); await selected(['moving']);
    }
    result.regionPlacementPublication = true;

    // Current core mutations must not affect a pointer until a frame publishes them.
    await reset();
    await page.evaluate(() => selectionTest.viewer.objects.update('top', {visible: false}));
    await page.mouse.click(225, 45); await selected(['top']);
    await page.evaluate(() => selectionTest.advance());
    await page.mouse.click(225, 45); await selected(['bottom']);
    await page.evaluate(() => selectionTest.viewer.objects.update('bottom', {placement: {x: 250}}));
    await page.mouse.click(225, 45); await selected(['bottom']);
    await page.evaluate(() => selectionTest.advance());
    await page.mouse.click(225, 45); await selected([]);
    await page.mouse.click(265, 45); await selected(['bottom']);
    await page.evaluate(() => selectionTest.viewer.diagnostics.setCamera({pan: {x: -100, y: 0}, zoom: 1}));
    await page.mouse.click(265, 45); await selected(['bottom']);
    await page.evaluate(() => selectionTest.advance());
    await page.mouse.click(165, 45); await selected(['bottom']);
    result.publication = true;

    await page.evaluate(() => {
      selectionTest.disposeChange(); selectionTest.disposePointer(); selectionTest.resetEvents();
      selectionTest.viewer.selection.clear();
    });
    await page.mouse.click(165, 45);
    state = await selected(['bottom']);
    assert.deepEqual(state.changes, []); assert.deepEqual(state.pointers, []);
    assert.deepEqual(state.legacy, ['bottom']);
    result.disposers = true;
    return result;
  } finally {
    await page.mouse.up().catch(() => {});
    await page.keyboard.up('Shift').catch(() => {});
    await page.evaluate(() => window.selectionTest?.finish());
  }
}
