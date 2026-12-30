import assert from 'node:assert/strict';

export async function verifyBlueprint(browser, origin, backend) {
  const p = await browser.newPage({viewport: {width: 800, height: 600}, deviceScaleFactor: 1});
  const errors = [];
  p.on('pageerror', (error) => errors.push(error.message));
  try {
    await p.goto(new URL('/tests/fixtures/browser.html', origin).href);
    await p.evaluate(async (backend) => {
      const map = document.querySelector('#map');
      map.style.height = '100vh';
      const {createEditor} = await import('/src/index.mjs');
      const bp = {
        georeference: {origin: [127, 37], bearing: 12},
        structure: [
          {id: 'r', kind: 'entity', geometry: {kind: 'rect', x: 2, y: 2, width: 2, height: 2}},
          {id: 'p', kind: 'entity', geometry: {kind: 'point', x: 7, y: 5}},
          {
            id: 'g',
            kind: 'grid',
            rows: 2,
            columns: 2,
            emptyCells: [[0, 1]],
            geometry: {x: 14, y: 9, cellBounds: {width: 1, height: 2}, gap: {x: 0.1, y: 0.1}},
          },
          {id: 'n', kind: 'annotation', geometry: {kind: 'point', x: 11, y: 2}},
          {id: 'link', kind: 'connection', links: [{source: 'p', target: 'g.0.0'}]},
        ],
        appearance: {
          definitions: {
            tile: {elements: [{id: 'body', kind: 'rect', fill: '#1583ca'}]},
            icon: {box: {width: 2, height: 2}, elements: [{id: 'body', kind: 'rect', fill: '#fc237c'}]},
          },
          layoutView: {
            scene: [
              {ref: 'r', definition: 'tile'},
              {ref: 'p', definition: 'icon'},
              {ref: 'g', definition: 'tile'},
              {ref: 'n', elements: [{id: 'note', kind: 'text', text: 'Hello'}]},
              {ref: 'link', kind: 'line', color: '#333333', width: 0.04},
            ],
          },
        },
      };
      const editor = createEditor(map, bp, {
        backend,
        transformControls: true,
        resolveMoveOrigin(point) {
          window.lastOrigin = point;
          return point;
        },
        camera: {animate: false, initial: {center: [10, 7.5], zoom: 1, rotation: 0}},
      });
      await editor.ready;
      const settle = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      const snapshot = () => ({
        doc: editor.export(),
        geo: editor.spatial.toGeoJSON(),
        selection: editor.selection.get(),
        r: editor.objects.get('r').layout,
        p: editor.objects.get('p').layout,
      });
      Object.assign(window, {editor, bp, settle, snapshot});
      await settle();
    }, backend);
    const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' != ' + b);
    const select = (ids) =>
      p.evaluate(async (ids) => {
        editor.selection.set(ids);
        await settle();
      }, ids);
    const snap = () => p.evaluate(() => snapshot());
    const handle = async (name) => {
      const box = await p.locator('[data-patchmap-transform-handle="' + name + '"]').boundingBox();
      if (!box) return null;
      return [box.x + box.width / 2, box.y + box.height / 2];
    };
    const check = async (name, fn) => {
      try {
        await fn();
      } catch (error) {
        throw new Error(name, {cause: error});
      }
    };
    const original = await snap();
    const reset = () =>
      p.evaluate(async () => {
        while (editor.undo()) {}
        await settle();
      });
    const drag = async (from, to, cancel = false) => {
      await p.mouse.move(...from);
      await p.mouse.down();
      await p.mouse.move(...to, {steps: 6});
      assert.deepEqual((await snap()).geo, original.geo, 'spatial preview must use committed state');
      if (cancel) {
        await p.evaluate(() => {
          window.hostEscapes = 0;
          document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') window.hostEscapes++;
          }, {once: true});
        });
        await p.keyboard.press('Escape');
        assert.equal(await p.evaluate(() => window.hostEscapes), 0, 'drag cancellation must not exit host editing');
        await p.keyboard.press('Escape');
        assert.equal(await p.evaluate(() => window.hostEscapes), 1, 'idle Escape belongs to the host');
      }
      await p.mouse.up();
      await p.evaluate(() => settle());
    };
    const history = async (after) => {
      assert.equal(await p.evaluate(() => editor.undo()), true);
      await p.evaluate(() => settle());
      assert.deepEqual((await snap()).doc, original.doc);
      assert.deepEqual((await snap()).geo, original.geo);
      assert.equal(await p.evaluate(() => editor.redo()), true);
      await p.evaluate(() => settle());
      assert.deepEqual(await snap(), after);
    };
    await check('projection and physical features', async () => {
      assert.deepEqual(await p.evaluate(() => editor.camera.toScreen([2, 2])), [80, 80]);
      assert.deepEqual(original.geo.features.map((f) => f.id).sort(), ['g.0.0', 'g.1.0', 'g.1.1', 'p', 'r']);
    });
    await check('single move uses metres for both directions', async () => {
      await select(['r']);
      await drag([120, 120], [160, 160]);
      assert.deepEqual(await p.evaluate(() => window.lastOrigin), {x: 2, y: 2});
      const after = await snap();
      near(after.r.x, 3);
      near(after.r.y, 3);
      await history(after);
    });
    await reset();
    await check('grid excluded from resize frame', async () => {
      await select(['r', 'p', 'g']);
      const br = await handle('bottom-right');
      near(br[0], 320);
      near(br[1], 240);

      await drag(br, [560, 400]);
      const after = await snap();
      near(after.r.width, 4);
      near(after.r.height, 4);
      near(after.r.x, 2);
      near(after.r.y, 2);
      near(after.p.x, 12);
      near(after.p.y, 8);
      near(after.p.width, 4);
      near(after.p.height, 4);
      assert.deepEqual(
        after.doc.structure.find((o) => o.id === 'g'),
        original.doc.structure.find((o) => o.id === 'g')
      );
      assert.deepEqual(after.doc.appearance.definitions, original.doc.appearance.definitions);
    });
    await reset();
    await check('single eligible point stays fixed', async () => {
      await select(['p', 'g']);
      const br = await handle('bottom-right');
      await drag(br, [360, 280]);
      const after = await snap();
      near(after.p.x, 7);
      near(after.p.y, 5);
      near(after.p.width, 4);
      near(after.p.height, 4);
      assert.deepEqual(after.geo, original.geo);
      await history(after);
    });
    await reset();
    await check('grid alone no handles', async () => {
      await select(['g']);
      assert.equal(await handle('bottom-right'), null);
    });
    await check('cancel restores selection and source', async () => {
      await select(['r', 'p', 'g']);
      const before = await snap();
      await drag([120, 120], [180, 180], true);
      assert.deepEqual(await snap(), before);
    });
    await reset();
    await check('atomic rejection', async () => {
      const rejected = await p.evaluate(() => {
        try {
          editor.objects.updateMany(['r', 'p', 'g'], {layout: {width: 3}});
          return false;
        } catch {
          return true;
        }
      });
      assert.ok(rejected);
      assert.deepEqual((await snap()).doc, original.doc);
    });
    await reset();
    await check('registration undo and redo', async () => {
      await p.evaluate(() => editor.spatial.setGeoreference({origin: [127, 37], bearing: 90}));
      const after = await snap();
      assert.notDeepEqual(after.geo, original.geo);
      assert.deepEqual(after.doc.structure, original.doc.structure);
      await history(after);
    });

    await p.evaluate(() => editor.dispose());
    const runtime = await p.evaluate(async (backend) => {
      const {createViewer} = await import('/src/index.mjs');
      const viewer = createViewer(document.querySelector('#map'), {...bp, backend});
      try {
        await viewer.ready;
        const initial = viewer.spatial.toGeoJSON();
        viewer.objects.updateMany(['r', 'p', 'g'], {layout: {x: 1}});
        await settle();
        const positions = ['r', 'p', 'g', 'g.0.0'].map((id) => viewer.objects.get(id).layout.x);
        return {initial, positions, after: viewer.spatial.toGeoJSON()};
      } finally {
        viewer.dispose();
      }
    }, backend);
    assert.deepEqual(runtime.positions, [1, 1, 1, 1]);
    assert.deepEqual(runtime.initial, runtime.after);
    for (const zoom of [1, 3]) {
      const render = async (explicit) => {
        const bounds = await p.evaluate(async ({backend, zoom, explicit}) => {
          const {createViewer} = await import('/src/index.mjs');
          const text = {kind: 'text', id: 'note', text: '12.5 한글'};
          if (explicit) text.font = {size: 0.35, weight: 400};
          const viewer = createViewer(document.querySelector('#map'), {
            backend,
            structure: [{id: 'n', kind: 'annotation', geometry: {kind: 'point', x: 1, y: 1}}],
            appearance: {layoutView: {scene: [{ref: 'n', elements: [text]}]}},
            camera: {initial: {center: [1, 1], zoom, rotation: 0}},
          });
          window.labelViewer = viewer;
          await viewer.ready;
          viewer.selection.set(['n']);
          await settle();
          return viewer.selection.getBounds('n');
        }, {backend, zoom, explicit});
        const pixels = await p.screenshot();
        await p.evaluate(() => labelViewer.dispose());
        assert.ok(bounds?.width > 0 && bounds.height > 0);
        return {bounds, pixels};
      };
      const implicit = await render(false);
      const explicit = await render(true);
      assert.deepEqual(implicit.bounds, explicit.bounds);
      assert.ok(implicit.pixels.equals(explicit.pixels), 'default and explicit text pixels at zoom ' + zoom);
    }
    assert.deepEqual(errors, []);
  } finally {
    await p.close();
  }
}
