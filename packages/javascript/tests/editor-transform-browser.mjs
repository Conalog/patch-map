import assert from 'node:assert/strict';

export async function verifyEditorTransforms(browser, origin, backend, artifactDir) {
  const page = await browser.newPage({viewport: {width: 360, height: 250}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(new URL('/tests/fixtures/browser.html', origin).href);
    await page.evaluate(async backend => {
      const {createEditor} = await import('/src/index.mjs');
      const host = document.getElementById('map');
      host.style.height = '250px';
      const rect = {kind: 'object', id: 'rect', attributes: {display: 'rect'},
        placement: {x: 50, y: 50, angle: 7}, bounds: {width: 40, height: 30}};
      const equipment = {kind: 'object', id: 'equipment', attributes: {display: 'inverter'},
        placement: {x: 150, y: 65}, bounds: {width: 30, height: 20}};
      const caption = {kind: 'object', id: 'caption', attributes: {display: 'text'},
        placement: {x: 205, y: 45}, bounds: {width: 80, height: 28}};
      const grid = {kind: 'grid', id: 'grid', placement: {x: 240, y: 120},
        rows: 1, columns: 3, cellBounds: {width: 18, height: 15}, gap: {x: 5, y: 0}, emptyCells: [[0, 0]]};
      const string = {kind: 'connection', id: 'string', attributes: {display: 'string'},
        links: [{source: 'grid.0.1', target: 'grid.0.2'}]};
      const body = [{id: 'body', kind: 'rect', fill: '#123456'}];
      window.editor = createEditor(host, {structure: [rect, equipment, caption, grid, string], appearance: {
        layoutView: {scene: [{ref: 'rect', elements: body}, {ref: 'equipment', elements: body},
          {ref: 'caption', interactive: false, elements: [{id: 'text', kind: 'text', text: '12',
            frame: {width: 20, height: 14, anchor: 'left-top'}}]},
          {ref: 'grid', elements: body}, {ref: 'string', kind: 'line', color: '#c05040', width: 4, cap: 'round'}]},
      }}, {backend, pixelRatio: 1, camera: {initial: {center: [180, 125], zoom: 1, rotation: 0}},
        resolveMoveOrigin(position) {
          return window.snapMoveOrigin ? {x: Math.round(position.x), y: Math.round(position.y)} : position;
        },
        transformControls: {keepAspectRatio() {
          if (window.interruptResize) {
            window.interruptResize = false;
            editor.transformControls.setEnabled(false);
          }
          return false;
        }}, edgePan: {distance: 20, speed: 200}});
      await editor.ready;
    }, backend);

    const overlay = page.locator('[data-patchmap-transform-controls]');
    const handle = name => overlay.locator(`[data-patchmap-transform-handle="${name}"]`);
    const selected = () => page.evaluate(() => editor.selection.get());
    const documentRect = () => page.evaluate(() => editor.export().structure.find(({id}) => id === 'rect'));
    const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const centerOf = async loc => {
      const box = await loc.boundingBox();
      return [box.x + box.width / 2, box.y + box.height / 2];
    };

    const beforeVacancyPreview = await page.evaluate(() => editor.export());
    await page.evaluate(() => {
      editor.preview.setGridVacancies('grid');
      if (editor.appearance.get('grid.0.0') !== undefined) throw new Error('Vacancy leaked into authored grid');
      const slot = editor.preview.get('grid.0.0');
      if (slot.appearance.visible) throw new Error('Vacant slot must start hidden');
      editor.preview.updateMany([{objectId: 'grid.0.0', visible: true, elements: [{id: 'body', alpha: .3}]}]);
    });
    await frame();
    assert.deepEqual(await page.evaluate(() => editor.structure.cellsOf('grid')), ['grid.0.0','grid.0.1','grid.0.2']);
    assert.equal(await page.evaluate(() => editor.selection.canSelect('grid.0.0')), true);
    assert.deepEqual(await page.evaluate(() => editor.export()), beforeVacancyPreview);
    assert.equal(await page.evaluate(() => editor.undo()), false);
    await page.evaluate(() => editor.preview.setGridVacancies());
    await frame();
    assert.deepEqual(await page.evaluate(() => editor.structure.cellsOf('grid')), ['grid.0.1','grid.0.2']);

    const appearance = await page.evaluate(() => {
      editor.preview.updateMany([{objectId: 'rect', visible: false, elements: [{id: 'body', fill: '#ffeedd'}]}]);
      const preview = editor.preview.get('rect').appearance;
      const stored = editor.appearance.get('rect');
      editor.preview.updateMany([{objectId: 'rect', visible: true, elements: [{id: 'body', fill: '#123456'}]}]);
      return [preview.visible, preview.elements[0].fill, stored.visible, stored.elements[0].fill];
    });
    assert.deepEqual(appearance, [false, '#ffeedd', true, '#123456']);

    const selectionIds = ['rect', 'equipment'];
    const placements = () => page.evaluate(ids => editor.export().structure
      .filter(({id}) => ids.includes(id)).map(({placement: {x, y}}) => [x, y]), selectionIds);
    await page.evaluate(ids => editor.selection.set(ids), selectionIds);
    await frame();
    const targetAt = (clientX, clientY) => page.evaluate(
      point => editor.interaction.getTargetAt(point), {clientX, clientY});
    assert.equal(await targetAt(110, 69), 'rect');
    assert.equal(await targetAt(12, 12), null);
    assert.deepEqual(await selected(), selectionIds);
    await page.evaluate(() => editor.objects.update('equipment', {interactive: false}));
    await frame();
    assert.deepEqual(await selected(), ['rect']);
    assert.equal(await targetAt(165, 75), null);
    assert.equal(await page.evaluate(() => editor.selection.canSelect('equipment')), false);
    await page.mouse.click(165, 75);
    assert.deepEqual(await selected(), []);
    await page.evaluate(() => editor.undo());
    await frame();
    assert.deepEqual(await selected(), selectionIds);
    assert.equal(await page.evaluate(() => editor.selection.canSelect('equipment')), true);
    await page.evaluate(() => editor.redo());
    await frame();
    assert.equal(await targetAt(165, 75), null);
    await page.evaluate(() => editor.undo());
    await frame();
    assert.deepEqual(await selected(), selectionIds);
    const originalPlacements = await placements();
    await page.mouse.click(110, 69);
    assert.deepEqual(await selected(), selectionIds, 'clicking the gap inside the outline preserves selection');
    await page.mouse.move(110, 69);
    await page.mouse.down();
    await page.mouse.move(127, 86, {steps: 4});
    assert.deepEqual(await placements(), originalPlacements, 'the group move stays in preview until release');
    await page.mouse.up();
    assert.deepEqual(await placements(), originalPlacements.map(([x, y]) => [x + 17, y + 17]));
    assert.deepEqual(await selected(), selectionIds);
    assert.equal(await page.evaluate(() => editor.undo()), true);
    assert.deepEqual(await placements(), originalPlacements);
    assert.deepEqual(await selected(), selectionIds);
    await frame();
    await page.keyboard.down('Shift');
    await page.mouse.move(110, 69);
    await page.mouse.down();
    await page.mouse.move(168, 89, {steps: 4});
    await page.mouse.up();
    await page.keyboard.up('Shift');
    assert.deepEqual(await placements(), originalPlacements.map(([x, y]) => [x + 58, y]),
      'the visible selection frame takes priority over Shift box selection');
    assert.deepEqual(await selected(), selectionIds);
    assert.equal(await page.evaluate(() => editor.undo()), true);
    await frame();

    const originalDocument = await page.evaluate(() => editor.export());
    await page.evaluate(() => {
      const row = editor.records.get('row', 'equipment');
      editor.objects.update('equipment', {attributes: {...row.attributes, editorLocked: true}});
    });
    await frame();
    const camera = await page.evaluate(() => editor.camera.getState());
    await page.keyboard.down('Shift');
    await page.mouse.move(110, 69);
    await page.mouse.down();
    await page.mouse.move(275, 130, {steps: 4});
    await page.mouse.up();
    await page.keyboard.up('Shift');
    assert.deepEqual(await placements(), originalPlacements, 'a locked member prevents the whole selection from moving');
    assert.deepEqual(await selected(), selectionIds, 'a locked member does not turn the frame into a marquee');
    assert.deepEqual(await page.evaluate(() => editor.camera.getState()), camera);
    await page.evaluate(map => editor.objects.update('equipment', {attributes: map.structure.find(({id}) => id === 'equipment').attributes}), originalDocument);
    await frame();

    await page.evaluate(() => editor.interaction.configure({
      resolveGesture({objectId, selected, modifiers}) {
        return modifiers.shift
          ? {drag: selected.includes(objectId) ? 'pan' : 'box', operation: 'add', clearOnBlankClick: 'never'}
          : {drag: objectId ? 'pan' : 'box'};
      },
    }));
    await page.keyboard.down('Shift');
    await page.mouse.move(110, 69);
    await page.mouse.down();
    await page.mouse.move(138, 81, {steps: 4});
    await page.mouse.up();
    await page.keyboard.up('Shift');
    assert.deepEqual(await placements(), originalPlacements.map(([x, y]) => [x + 28, y]));
    assert.deepEqual(await selected(), selectionIds);
    assert.equal(await page.evaluate(() => editor.undo()), true);
    await frame();

    await page.mouse.move(110, 69);
    await page.mouse.down();
    await page.mouse.move(124, 104, {steps: 4});
    await page.keyboard.down('Shift');
    await page.mouse.up();
    await page.keyboard.up('Shift');
    assert.deepEqual(await placements(), originalPlacements.map(([x, y]) => [x, y + 35]));
    assert.deepEqual(await selected(), selectionIds);
    assert.equal(await page.evaluate(() => editor.undo()), true);
    await frame();

    await page.mouse.click(12, 12);
    assert.deepEqual(await selected(), [], 'clicking outside the outline still clears selection');
    await page.evaluate(ids => {
      editor.selection.set(ids);
      editor.transformControls.setBoundsMode('elementOnly');
    }, selectionIds);
    await frame();
    assert.equal(await targetAt(110, 69), null);
    await page.mouse.click(110, 69);
    assert.deepEqual(await selected(), [], 'an element-only outline leaves the gap available to the canvas');
    await page.evaluate(() => editor.transformControls.setBoundsMode('all'));

    await page.evaluate(() => editor.interaction.configure({pickConnections: true}));
    await page.mouse.click(283, 128);
    assert.deepEqual(await selected(), ['string']);
    await frame();
    const stringOutline = overlay.locator('path').first();
    assert.equal(await stringOutline.getAttribute('d'), 'M270,125.5L297,125.5L297,129.5L270,129.5Z');
    assert.equal(await handle('bottom-right').isVisible(), false);
    assert.equal(await handle('rotate-bottom-right').isVisible(), false);
    await page.evaluate(() => editor.preview.setStringLinks('string', [{source: 'equipment', target: 'grid.0.2'}]));
    await frame();
    assert.notEqual(await stringOutline.getAttribute('d'), 'M270,125.5L297,125.5L297,129.5L270,129.5Z');
    await page.evaluate(() => editor.selection.set(['equipment']));
    await frame();
    const rotateHandle = handle('rotate-bottom-right');
    const equipmentRotateHandle = await centerOf(rotateHandle);
    await page.evaluate(() => editor.selection.add(['string']));
    await frame();
    assert.deepEqual(await centerOf(rotateHandle), equipmentRotateHandle,
      'adding a string to the selection does not move the equipment rotation handle');
    await page.evaluate(() => {
      editor.preview.setStringLinks('string');
      editor.selection.clear();
      editor.interaction.configure({pickConnections: false});
    });
    await frame();

    await page.mouse.click(270, 127);
    assert.deepEqual(await selected(), ['grid']);
    assert.equal(await targetAt(65, 65), 'rect');
    await frame();
    assert.equal(await handle('bottom-right').isVisible(), false);
    assert.equal(await handle('rotate-bottom-right').isVisible(), true);
    assert.match(await handle('rotate-bottom-right').evaluate(element => element.style.cursor), /data:image\/svg\+xml.*crosshair$/);
    const gridPath = await overlay.locator('path').first().getAttribute('d');
    assert.match(gridPath, /^M263,120L304,120L304,135L263,135Z$/);

    await page.mouse.click(65, 65);
    assert.deepEqual(await selected(), ['rect']);
    await frame();
    assert.equal(await handle('top').isVisible(), true);
    const unmoved = await documentRect();
    await page.mouse.move(65, 65);
    await page.mouse.down();
    await frame();
    assert.equal(await handle('top').isVisible(), true, 'pressing the selected rectangle keeps its resize handles');
    await page.mouse.move(78, 73, {steps: 4});
    await frame();
    assert.equal(await handle('top').isVisible(), true, 'moving the selected rectangle keeps its resize handles');
    assert.deepEqual(await documentRect(), unmoved);
    await page.mouse.up();
    assert.equal(await page.evaluate(() => editor.undo()), true);
    assert.deepEqual(await documentRect(), unmoved);
    await frame();
    const originalOutline = await overlay.locator('path').first().getAttribute('d');
    const deferred = await page.evaluate(async () => {
      const read = () => document.querySelector('[data-patchmap-transform-controls] path').getAttribute('d');
      const now = performance.now;
      let time = now.call(performance);
      performance.now = () => time += 10;
      try {
        editor.preview.updateMany([
          {objectId: 'equipment', elements: [{id: 'body', frame: {width: 20}}]},
          {objectId: 'rect', elements: [{id: 'body', frame: {width: 25}}]},
        ]);
        await new Promise(requestAnimationFrame);
        const first = read();
        await new Promise(requestAnimationFrame);
        return [first, read()];
      } finally {
        delete performance.now;
      }
    });
    assert.equal(deferred[0], originalOutline);
    assert.notEqual(deferred[1], originalOutline);
    await page.evaluate(() => editor.preview.updateMany([{objectId: 'rect', elements: [{id: 'body', frame: null}]}]));
    await frame();
    assert.equal(await overlay.locator('path').first().getAttribute('d'), originalOutline);
    const from = await centerOf(handle('bottom-right'));
    const initial = await documentRect();
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(from[0] + 15, from[1] + 10, {steps: 5});
    assert.deepEqual(await documentRect(), initial);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await frame();
    assert.deepEqual(await centerOf(handle('bottom-right')), from);

    await page.evaluate(() => { window.interruptResize = true; });
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(from[0] + 15, from[1] + 10);
    await page.mouse.up();
    assert.deepEqual(await documentRect(), initial);
    assert.equal(await page.evaluate(() => editor.preview.get('rect').structure.bounds.width), initial.bounds.width);
    await page.evaluate(() => editor.transformControls.setEnabled(true));
    await frame();

    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(from[0] + 15, from[1] + 10, {steps: 5});
    await page.mouse.up();
    assert.ok((await documentRect()).bounds.width > initial.bounds.width);
    assert.equal(await page.evaluate(() => editor.undo()), true);
    assert.deepEqual(await documentRect(), initial);
    await frame();

    const [x, y] = await centerOf(handle('rotate-top-right'));
    const corners = [await centerOf(handle('top-left')), await centerOf(handle('bottom-right'))];
    const cx = (corners[0][0] + corners[1][0]) / 2, cy = (corners[0][1] + corners[1][1]) / 2;
    const a = 20 * Math.PI / 180;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.keyboard.down('Shift');
    await page.mouse.move(cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a),
      cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a), {steps: 6});
    await page.mouse.up();
    await page.keyboard.up('Shift');
    assert.equal((await documentRect()).placement.angle, 30);
    assert.equal(await page.evaluate(() => editor.undo()), true);

    await page.keyboard.down('Shift');
    await page.mouse.move(137, 45);
    await page.mouse.down();
    await page.mouse.move(184, 93, {steps: 5});
    await frame();
    assert.deepEqual(await selected(), ['rect']);
    assert.equal((await overlay.locator('path').first().getAttribute('d')).split('M').length, 4);
    await page.mouse.up();
    await page.keyboard.up('Shift');
    assert.deepEqual(await selected(), ['rect', 'equipment']);
    await frame();
    assert.equal((await overlay.locator('path').first().getAttribute('d')).split('M').length, 4);
    await page.screenshot({path: `${artifactDir}/editor-transform-selection.png`});
    await page.evaluate(() => editor.transformControls.setBoundsMode('elementOnly'));
    await frame();
    assert.equal((await overlay.locator('path').first().getAttribute('d')).split('M').length, 3);
    await page.evaluate(() => editor.transformControls.setBoundsMode('all'));
    await page.mouse.click(260, 52);
    assert.deepEqual(await selected(), []);
    await page.mouse.click(211, 52);
    assert.deepEqual(await selected(), ['caption']);

    await page.evaluate(() => editor.selection.set(['rect']));
    await frame();
    const edgeFrom = await centerOf(handle('bottom-right'));
    const cameraBefore = await page.evaluate(() => editor.camera.getState().center[0]);
    await page.mouse.move(...edgeFrom);
    await page.mouse.down();
    await page.mouse.move(354, 135, {steps: 4});
    await page.waitForFunction(x => editor.camera.getState().center[0] > x + 5, cameraBefore);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.deepEqual(await documentRect(), initial);

    await page.evaluate(() => {
      window.snapMoveOrigin = true;
      editor.camera.setState({center: [180, 125], zoom: 1, rotation: 0}, {animate: false});
      editor.transaction([{type: 'transform-object', id: 'rect', placement: {x: 50.6, y: 50.4}}]);
      window.beforeCancelledMove = editor.stateId;
      editor.selection.set(['rect']);
    });
    await frame();
    const fractional = await documentRect();
    const livePlacement = () => page.evaluate(() => editor.structure.get('rect').placement);
    await page.mouse.move(70, 65);
    await page.mouse.down();
    await page.mouse.move(82, 73, {steps: 4});
    assert.deepEqual(await livePlacement(), {x: 63, y: 58, angle: fractional.placement.angle});
    assert.deepEqual(await documentRect(), fractional, 'the drag preview does not enter the authored document');
    await page.evaluate(() => editor.interaction.cancelGesture());
    await page.mouse.up();
    assert.deepEqual(await livePlacement(), fractional.placement);
    assert.equal(await page.evaluate(() => editor.stateId !== window.beforeCancelledMove), false);
    await page.mouse.move(70, 65);
    await page.mouse.down();
    await page.mouse.move(82, 73, {steps: 4});
    const preview = await livePlacement();
    await page.mouse.up();
    assert.deepEqual((await documentRect()).placement, preview);
    assert.equal(await page.evaluate(() => editor.undo()), true);
    assert.deepEqual(await documentRect(), fractional);

    await page.evaluate(() => editor.selection.set(['rect', 'equipment']));
    await frame();
    await page.mouse.move(70, 65);
    await page.mouse.down();
    await page.mouse.move(82, 73, {steps: 4});
    assert.deepEqual(await livePlacement(), {x: 62.6, y: 58.4, angle: fractional.placement.angle});
    await page.mouse.up();

    await page.evaluate(() => editor.selection.set(['equipment']));
    await frame();
    assert.equal(await handle('right').isVisible(), false);
    assert.equal(await handle('rotate-top-left').isVisible(), true);
    await page.evaluate(() => editor.transformControls.setEnabled(false));
    await frame();
    assert.equal(await handle('rotate-top-left').isVisible(), false);

    const {measured, outlineBounds, fixed, missing} = await page.evaluate(async () => {
      editor.transaction([
        {type: 'insert', at: 'row', key: 'auto-caption', value: {kind: 'object', id: 'auto-caption',
          attributes: {display: 'text'}, placement: {x: 100, y: 100}}},
        {type: 'insert', at: 'layer', key: 'auto-caption', value: {ref: 'auto-caption', elements: [{id: 'text', kind: 'text',
          text: '123', align: 'left-top', font: {size: 32}, orientation: 'readable'}]}},
      ]);
      editor.camera.setState({center: [180, 125], zoom: 1, rotation: 0}, {animate: false});
      editor.selection.set(['auto-caption']);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const {x, y, width, height} = document.querySelector('[data-patchmap-transform-controls] path').getBBox();
      return {measured: editor.transformControls.getBounds('auto-caption'), outlineBounds: {x, y, width, height},
        fixed: editor.transformControls.getBounds('caption'), missing: editor.transformControls.getBounds('missing')};
    });
    assert.equal(measured.height, 40, 'the auto text retains its line-box height');
    assert.ok(measured.y < 100 && measured.y > 90, 'the auto outline centers around the top-aligned visible digits');
    for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(measured[key] - outlineBounds[key]) < 1e-4);
    assert.deepEqual(fixed, {x: 205, y: 45, width: 20, height: 14});
    assert.equal(missing, undefined);
    await page.evaluate(() => editor.camera.setState({center: [180, 125], zoom: 1, rotation: 180}, {animate: false}));
    await frame();
    const turned = await page.evaluate(() => editor.transformControls.getBounds('auto-caption'));
    assert.ok(Math.abs(turned.y + measured.y - 200) < 1e-6, 'the outline follows the visible ink through a readable half-turn');
    await page.evaluate(() => editor.dispose());
    assert.equal(await overlay.count(), 0);
    assert.equal(await page.locator('canvas').count(), 0);
    await page.evaluate(async ({backend, map}) => {
      const {createEditor} = await import('/src/index.mjs');
      map.appearance.palette = {brand: {base: '#112233'}};
      map.appearance.layoutView.scene[0].elements[0].fill = {token: 'brand.base'};
      window.editor = createEditor(document.getElementById('map'), map, {
        backend, transformControls: true, pointerSelectionHistory: () => true, palette: {brand: {base: '#445566'}},
        camera: {initial: {center: [180, 125], zoom: 1, rotation: 0}},
      });
      await editor.ready;
      editor.selection.set(['rect']);
    }, {backend, map: beforeVacancyPreview});
    assert.deepEqual(await page.evaluate(() => [
      editor.appearance.get('rect').elements[0].fill,
      editor.preview.get('rect').appearance.elements[0].fill,
    ]), ['#112233', '#445566']);
    await frame();
    await page.mouse.move(70, 68);
    await page.mouse.down();
    await page.mouse.move(90, 78, {steps: 3});
    await page.mouse.up();
    await frame();
    const moved = await page.evaluate(() => editor.export().structure.find(row => row.id === 'rect'));
    assert.equal(moved.placement.x, 70);
    assert.equal(await page.evaluate(() => editor.undo()), true);
    await frame();
    const rollback = await page.evaluate(() => {
      const before = JSON.stringify(editor.export());
      const state = editor.stateId;
      const events = [];
      for (const subscribe of [editor.onChange, editor.onHistoryChange]) subscribe(event => events.push(event));
      editor.on('selectionchange', event => events.push(event));
      let local = 0;
      try {
        editor.transaction({
          edits: [{type:'remove', at:'layer', key:'rect'}, {type:'remove', at:'row', key:'rect'}],
          commands: [
            {execute() { local = 1; }, undo() { local = 0; }},
            {execute() { local = 2; throw new Error('injected'); }, undo() { local = 1; }},
          ],
          selectionAfter: [],
        });
      } catch (error) {
        return [error.cause?.message, local, events.length, before === JSON.stringify(editor.export()),
          state === editor.stateId, editor.selection.get(), editor.appearance.get('rect').elements[0].fill];
      }
    });
    assert.deepEqual(rollback, ['injected', 0, 0, true, true, ['rect'], '#112233']);
    assert.equal(await page.evaluate(() => editor.redo()), true);
    assert.equal((await documentRect()).placement.x, 70);
    await frame();
    await page.mouse.click(165, 75);
    assert.deepEqual(await selected(), ['equipment']);
    await page.evaluate(() => editor.undo());
    assert.deepEqual(await selected(), ['rect']);
    await frame();
    await page.mouse.move(165, 75);
    await page.mouse.down();
    await page.mouse.move(180, 90, {steps: 3});
    await page.evaluate(() => editor.interaction.cancelGesture());
    await page.mouse.up();
    assert.deepEqual(await selected(), ['rect']);
    assert.equal(await page.evaluate(() => editor.redo()), true, 'cancel preserves the prior branch');
    assert.deepEqual(await selected(), ['equipment']);
    await frame();
    await page.mouse.move(90, 78);
    await page.mouse.down();
    await page.mouse.move(100, 88, {steps: 3});
    await page.mouse.up();
    assert.deepEqual(await selected(), ['rect']);
    assert.equal((await documentRect()).placement.x, 80);
    await page.evaluate(() => editor.undo());
    assert.deepEqual(await selected(), ['equipment']);
    assert.equal((await documentRect()).placement.x, 70);
    await page.evaluate(() => editor.redo());
    assert.deepEqual(await selected(), ['rect']);
    assert.equal((await documentRect()).placement.x, 80);
    await page.evaluate(() => editor.dispose());
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
