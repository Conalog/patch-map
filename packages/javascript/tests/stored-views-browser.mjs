import {verifyBlueprint} from './blueprint-browser.mjs';
import {crossGridCase} from './cross-grid-fixture.mjs';
import assert from 'node:assert/strict';
import {mkdir, realpath, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {verifyEditorPreviews} from './editor-preview-browser.mjs';
import {verifyEditorTransforms} from './editor-transform-browser.mjs';

const origin = process.env.PATCHMAP_TEST_URL ?? 'http://127.0.0.1:' + (process.env.PORT ?? 4319);
const identity = await (await fetch(new URL('/__patchmap_test_identity', origin))).json();
assert.equal(identity.root, await realpath(new URL('..', import.meta.url)));
const backend = process.env.PATCHMAP_TEST_BACKEND ?? 'webgl2';
const cases = [{name:'synthetic', path:'/tests/fixtures/storage-v1.json', cell:'matrix.0.2', connection:'route'}];
if (process.env.PATCHMAP_TEST_FULL_V1) {
  const path = process.env.PATCHMAP_TEST_FULL_V1;
  const response = await fetch(new URL(path, origin));
  assert.ok(response.ok, 'Missing fixture ' + path);
  cases.push({name:'external', path, ...crossGridCase(await response.json())});
}
const browser = await chromium.launch({channel:'chrome', headless:true, args:['--use-gl=angle','--use-angle=metal']});
const results = [];
const artifactDir = process.env.PATCHMAP_TEST_ARTIFACT_DIR ?? 'artifacts/storage-v1';
await mkdir(artifactDir, {recursive:true});

async function verifyLayoutGestures() {
  const viewport = {width: 360, height: 740};
  const page = await browser.newPage({viewport});
  try {
    await page.goto(new URL('/tests/fixtures/browser.html', origin).href);
    await page.evaluate(async ({backend, path}) => {
      const {createViewer} = await import('/src/three-viewer.mjs');
      const response = await fetch(path);
      if (!response.ok) throw new Error('Missing input ' + path);
      const host = document.getElementById('map');
      document.body.style.cssText = 'display:flex;flex-direction:column;height:100vh';
      host.style.cssText = 'flex:1;min-height:0;height:auto';
      const control = document.createElement('select');
      control.id = 'host-control';
      control.add(new Option('Host control'));
      host.before(control);
      const viewer = createViewer(host, {
        ...await response.json(),
        backend,
        interaction: {
          resolveGesture: ({drag, operation, modifiers}) =>
            modifiers.shift ? {drag: 'box', operation: 'add'} : {drag, operation},
          resolvePointSelection: ({objectId, selected, modifiers}) => {
            if (!modifiers.shift) return;
            return selected.includes(objectId) ? selected.filter(id => id !== objectId) : [...selected, objectId];
          },
        },
      });
      host.addEventListener('pointerdown', event => {
        viewer.interaction.configure({clearOnBlankClick: event.shiftKey ? 'never' : 'single'});
      }, {capture: true});
      window.layoutViewer = viewer;
      await viewer.ready;
    }, {backend, path: cases[0].path});
    assert.equal(await page.locator('canvas').count(), 1);
    const canvas = page.locator('#map canvas');
    const selected = () => page.evaluate(() => layoutViewer.selection.get());
    const afterFrame = () => page.evaluate(() => new Promise(requestAnimationFrame));
    const box = await canvas.boundingBox();
    assert.equal(box.x, 0);
    assert.equal(box.width, viewport.width);
    assert.equal(box.y + box.height, viewport.height);

    await page.keyboard.down('Shift');
    await page.mouse.move(2, box.y + 2); await page.mouse.down();
    await page.mouse.move(viewport.width - 2, viewport.height - 2); await page.mouse.up();
    await page.keyboard.up('Shift');
    const fullSelection = await selected();
    assert.ok(fullSelection.includes('matrix.0.0') && fullSelection.includes('matrix.0.2'));
    assert.deepEqual(await canvas.boundingBox(), box);
    await page.mouse.click(2, box.y + 2);
    assert.deepEqual(await selected(), []);
    assert.deepEqual(await canvas.boundingBox(), box);

    await page.evaluate(() => {
      layoutViewer.camera.configure({animate: false});
      layoutViewer.camera.focus('matrix.0.2');
    });
    await afterFrame();
    // Initial scene spans x=15..242 and y=18..162 in this authored fixture.
    // Focus keeps that scale. Brush two CSS pixels into the left edge of each row.
    const zoom = Math.min((box.width - 48) / (242 - 15), (box.height - 48) / (162 - 18));
    const centerX = box.x + box.width / 2;
    const left = box.x + box.width / 2 - 40 * zoom / 2;
    const firstY = box.y + box.height / 2;
    const secondY = firstY + (56 + 6) * zoom;
    const drag = async (x1, y1, x2, y2) => {
      await page.mouse.move(x1, y1); await page.mouse.down();
      await page.mouse.move(x2, y2); await page.mouse.up();
    };
    await page.locator('#host-control').focus();
    await page.keyboard.down('Shift');
    await drag(left - 4, firstY, left + 2, firstY + 8);
    assert.deepEqual(await selected(), ['matrix.0.2']);
    await drag(left + 2, secondY + 8, left - 4, secondY);
    const both = ['matrix.0.2', 'matrix.1.2'];
    assert.deepEqual(await selected(), both);
    await drag(left - 4, firstY, left + 2, firstY + 8);
    assert.deepEqual(await selected(), both, 'a repeated hit adds no duplicate');
    await drag(left - 6, firstY, left - 2, firstY + 8);
    assert.deepEqual(await selected(), both, 'an empty additive box preserves selection');
    await page.mouse.click(left - 3, firstY);
    assert.deepEqual(await selected(), both, 'a blank Shift press below drag threshold preserves selection');
    await page.mouse.click(centerX, firstY);
    assert.deepEqual(await selected(), ['matrix.1.2'], 'Shift click removes the selected cell');
    await page.mouse.click(centerX, firstY);
    assert.deepEqual(await selected(), ['matrix.1.2', 'matrix.0.2'], 'Shift click adds the unselected cell');
    await page.keyboard.up('Shift');
    await page.mouse.click(left - 3, firstY);
    assert.deepEqual(await selected(), []);

    await page.mouse.click(centerX, firstY);
    assert.deepEqual(await selected(), ['matrix.0.2']);
    for (const action of [
      () => layoutViewer.camera.fit(layoutViewer.selection.get()),
      () => layoutViewer.camera.zoomBy(1.25),
      () => layoutViewer.camera.zoomBy(1 / 1.25),
      () => layoutViewer.camera.rotateBy(90),
      () => layoutViewer.camera.fit(),
    ]) {
      await page.evaluate(action);
      await afterFrame();
    }
    assert.deepEqual(await selected(), ['matrix.0.2']);
    // At 90 degrees a positive world y offset lies to the left of the viewport center.
    const rotatedZoom = Math.min((box.width - 32) / (162 - 18), (box.height - 32) / (242 - 15));
    await page.mouse.click(centerX - (46 - 90) * rotatedZoom, firstY + (38 - 128.5) * rotatedZoom);
    assert.deepEqual(await selected(), ['matrix.0.0']);

    await page.evaluate(() => {
      layoutViewer.camera.configure({animate: true});
      layoutViewer.camera.focus('matrix.0.2');
      layoutViewer.camera.configure({animate: false});
    });
    await afterFrame();
    await page.mouse.click(centerX, firstY);
    assert.deepEqual(await selected(), ['matrix.0.2']);
  } finally {
    await page.close();
  }
}

async function verifyEditorRoundTrip() {
  const page = await browser.newPage({viewport: {width: 260, height: 150}});
  try {
    await page.goto(new URL('/tests/fixtures/browser.html', origin).href);
    await page.evaluate(async backend => {
      const {createEditor} = await import('/src/three-viewer.mjs');
      const host = document.getElementById('map');
      host.style.height = '150px';
      const nodes = ['start', 'middle', 'end'];
      const options = {backend, pixelRatio: 1, camera: {initial: {center: [130, 75], zoom: 1, rotation: 0}}};
      const editor = createEditor(host, {
        structure: [
          ...nodes.map((id, index) => ({kind: 'object', id,
            placement: {x: 27 + index * 100, y: 57}, bounds: {width: 6, height: 6}})),
          {id: 'route', kind: 'connection', links: [
            {source: 'start', target: 'middle'}, {source: 'middle', target: 'end'},
          ]},
        ],
        appearance: {layoutView: {scene: [
          ...nodes.map(ref => ({ref, elements: [{id: 'body', kind: 'rect', fill: '#000000'}]})),
          {ref: 'route', kind: 'line', width: 8, color: '#ff0000'},
        ]}},
      }, options);
      const changes = [];
      editor.onChange(change => changes.push(change));
      await editor.ready;
      window.editing = {editor, host, canvas: host.querySelector('canvas'), changes, options};
    }, backend);

    async function sampleFrame() {
      await page.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      });
      const screenshot = await page.screenshot();
      return page.evaluate(async png => {
        const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob());
        const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        return [[80, 60], [80, 90], [180, 60]].map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
      }, screenshot.toString('base64'));
    }

    const red = [255, 0, 0, 255], clear = [250, 250, 250, 255];
    const moved = [clear, red, red], shortened = [clear, clear, red], removed = [clear, clear, clear];
    assert.deepEqual(await sampleFrame(), [red, clear, red]);
    await page.mouse.move(30, 60);
    await page.mouse.down();
    await page.mouse.move(30, 120, {steps: 3});
    assert.deepEqual(await sampleFrame(), moved);
    assert.deepEqual(await page.evaluate(() => {
      const {editor, changes} = editing;
      return {authored: editor.export().structure[0].placement.y,
        preview: editor.structure.get('start').placement.y, edits: changes.length};
    }), {authored: 57, preview: 117, edits: 0});

    await page.mouse.up();
    await page.mouse.down();
    await page.mouse.move(30, 60, {steps: 3});
    assert.deepEqual(await sampleFrame(), [red, clear, red]);
    assert.equal(await page.evaluate(() => editing.editor.interaction.cancelGesture()), true);
    await page.mouse.up();
    assert.deepEqual(await sampleFrame(), moved);

    const initial = await page.evaluate(() => {
      const {editor, changes} = editing;
      window.pathInFit = () => {
        let found = false;
        editor.camera.fit(undefined, {filter: candidate => {
          if (candidate.id === 'route') found = true;
          return false;
        }});
        return found;
      };
      const state = {edits: [...changes], camera: editor.camera.getState(),
        movedY: editor.export().structure[0].placement.y};
      editor.transaction([{type: 'set-connection-links', id: 'route', links: [{source:'middle', target:'end'}]}]);
      return state;
    });
    assert.equal(initial.edits.length, 1);
    assert.deepEqual(initial.edits[0], {...initial.edits[0], revision: 1, canUndo: true, canRedo: false, origin: 'gesture'});
    assert.equal(initial.movedY, 117);
    assert.deepEqual(await sampleFrame(), shortened);
    assert.deepEqual(await page.evaluate(() => editing.editor.structure.connectionsOf('start')), []);

    await page.evaluate(() => editing.editor.transaction([{type: 'set-connection-links', id: 'route', links: []}]));
    assert.deepEqual(await sampleFrame(), removed);
    assert.equal(await page.evaluate(() => pathInFit()), false);
    assert.equal(await page.evaluate(() => editing.editor.structure.get('route').placement), null);
    assert.equal(await page.evaluate(() => editing.editor.undo()), true);
    assert.deepEqual(await sampleFrame(), shortened);
    assert.equal(await page.evaluate(() => pathInFit()), true);
    assert.equal(await page.evaluate(() => editing.editor.redo()), true);
    assert.deepEqual(await sampleFrame(), removed);

    const final = await page.evaluate(async () => {
      const {createViewer} = await import('/src/three-viewer.mjs');
      const {editor, host, canvas, options} = editing;
      const state = {sameCanvas: canvas === host.querySelector('canvas') && canvas.isConnected,
        camera: editor.camera.getState(), selection: editor.selection.get()};
      const saved = JSON.parse(JSON.stringify(editor.export({compactAppearance: true})));
      editor.dispose();
      const reopened = createViewer(host, {...saved, ...options});
      await reopened.ready;
      window.reopened = reopened;
      return state;
    });
    assert.equal(final.sameCanvas, true);
    assert.deepEqual(final.camera, initial.camera);
    assert.deepEqual(final.selection, ['start']);
    assert.deepEqual(await sampleFrame(), removed);
    await page.evaluate(() => reopened.dispose());
  } finally {
    await page.close();
  }
}

async function verifyEditorImageHistory(withCommands) {
  const page = await browser.newPage({viewport: {width: 260, height: 150}});
  const loads = new Map();
  try {
    // A second image allocation can finish from Chromium's decoded image cache.
    // Hold those loads so the test still observes any frame that lost its texture.
    await page.addInitScript(() => {
      const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
      const started = new Set();
      Object.defineProperty(HTMLImageElement.prototype, 'src', {...src, set(value) {
        if (value.startsWith('/editor-history-') && !value.endsWith('-new.svg')) {
          if (started.has(value)) return;
          started.add(value);
        }
        src.set.call(this, value);
      }});
    });
    await page.route('**/editor-history-*.svg', async route => {
      const name = new URL(route.request().url()).pathname;
      loads.set(name, (loads.get(name) ?? 0) + 1);
      const color = name === '/editor-history-new.svg' ? '#1260e0' : '#ff0000';
      await route.fulfill({contentType: 'image/svg+xml', headers: {'Cache-Control': 'no-store'},
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="${color}"/></svg>`});
    });
    await page.goto(new URL('/tests/fixtures/browser.html', origin).href);
    await page.evaluate(async ({backend}) => {
      const {createEditor} = await import('/src/three-viewer.mjs');
      const host = document.getElementById('map');
      host.style.height = '150px';
      const initial = {
        structure: ['named', 'direct'].map((id, index) => ({kind: 'object', id,
          placement: {x: 30 + index * 100, y: 55}, bounds: {width: 40, height: 40}})),
        appearance: {assets: {logo: {source: '/editor-history-named.svg'}}, layoutView: {scene: [
          {ref: 'named', elements: [{id: 'body', kind: 'image', asset: 'logo'}]},
          {ref: 'direct', elements: [{id: 'body', kind: 'image', asset: '/editor-history-direct.svg'}]},
        ]}},
      };
      const editor = createEditor(host, initial,
        {backend, pixelRatio: 1, camera: {initial: {center: [130, 75], zoom: 1, rotation: 0}}});
      await editor.ready;
      window.imageHistory = {editor, initial, canvas: host.querySelector('canvas')};
    }, {backend});

    async function sample() {
      const screenshot = await page.screenshot();
      return page.evaluate(async png => {
        const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob());
        const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        return [50, 150].map(x => [...context.getImageData(x, 75, 1, 1).data]);
      }, screenshot.toString('base64'));
    }

    const red = [255, 0, 0, 255], blue = [18, 96, 224, 255];
    const initialPixels = [red, red];
    async function waitForPixels(expected) {
      for (let attempt = 0; attempt < 30; attempt++) {
        const actual = await sample();
        if (actual.every((pixel, i) => pixel.every((channel, j) => channel === expected[i][j]))) return;
      }
      assert.deepEqual(await sample(), expected);
    }
    await waitForPixels(initialPixels);
    await page.evaluate(withCommands => {
      const {editor, initial} = imageHistory;
      const edits = [{type: 'update', id: 'named', patch: {placement: {x: initial.structure[0].placement.x + 5}}}];
      if (withCommands) {
        imageHistory.privateValue = 0;
        editor.transaction({edits, commands: [{
          execute() { imageHistory.privateValue = 1; }, undo() { imageHistory.privateValue = 0; },
        }]});
      } else editor.transaction(edits);
    }, withCommands);
    assert.deepEqual(await sample(), initialPixels);
    for (const action of ['undo', 'redo']) {
      await page.evaluate(action => imageHistory.editor[action](), action);
      assert.deepEqual(await sample(), initialPixels, action + ' keeps both images visible');
      if (withCommands) assert.equal(await page.evaluate(() => imageHistory.privateValue), action === 'undo' ? 0 : 1);
    }
    assert.deepEqual(await page.evaluate(() => imageHistory.canvas === document.querySelector('#map canvas')), true);
    assert.equal(loads.get('/editor-history-named.svg'), 1);
    assert.equal(loads.get('/editor-history-direct.svg'), 1);

    await page.evaluate(() => {
      const {editor} = imageHistory;
      editor.transaction([{type: 'set', at: 'asset', key: 'logo', value: {source: '/editor-history-new.svg'}}]);
    });
    await waitForPixels([blue, red]);
    assert.equal(loads.get('/editor-history-new.svg'), 1);
    assert.equal(loads.get('/editor-history-direct.svg'), 1);
    await page.evaluate(() => imageHistory.editor.dispose());
  } finally {
    await page.close();
  }
}

async function verifyEditorSelectionTools() {
  const page = await browser.newPage({viewport: {width: 300, height: 160}});
  try {
    await page.goto(new URL('/tests/fixtures/browser.html', origin).href);
    await page.evaluate(async backend => {
      const {createEditor} = await import('/src/three-viewer.mjs');
      const host = document.getElementById('map');
      host.style.height = '160px';
      const structure = [30, 100, 180].map((x, index) => ({
        id: String(index), kind: 'object', placement: {x, y: 45}, bounds: {width: 24, height: 25},
      }));
      structure.push({kind: 'grid', id: 'matrix', rows: 1, columns: 2, placement: {x: 230, y: 45},
        cellBounds: {width: 18, height: 25}, gap: {x: 6, y: 0}});
      const appearance = {layoutView: {scene: structure.map(row => ({
        ref: row.id, ...(row.id === '0' && {interactive: false}), elements: [{id: 'body', kind: 'rect', fill: '#000000'}],
      }))}};
      const editor = createEditor(host, {structure, appearance}, {
        backend, canSelectDecoration: row => row.id === '0', camera: {initial: {center: [150, 80], zoom: 1, rotation: 0}},
        edgePan: {distance: 20, speed: 400},
        resolveMoveDelta: ({x, y, modifiers}) => ({x: Math.trunc(x), y: modifiers.shift ? 0 : Math.trunc(y)}),
        interaction: {
          resolveGesture: ({objectId, modifiers}) => modifiers.shift
            ? {drag: 'box', operation: 'add', clearOnBlankClick: 'never'}
            : {drag: objectId === null ? 'box' : 'pan'},
        },
      });
      await editor.ready;
      window.toolsEditor = editor;
    }, backend);

    async function drag(x, y, toX, toY) {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(toX, toY, {steps: 4});
      await page.mouse.up();
    }

    await page.mouse.click(40, 55);
    await page.keyboard.down('Shift');
    await page.mouse.click(78, 35);
    assert.deepEqual(await page.evaluate(() => toolsEditor.selection.get()), ['0']);
    await drag(80, 25, 215, 83);
    await page.keyboard.up('Shift');
    assert.deepEqual(await page.evaluate(() => toolsEditor.selection.get()), ['0', '1', '2']);

    await drag(40, 55, 52, 64);
    assert.deepEqual(await page.evaluate(() => toolsEditor.export().structure.filter(row => row.kind === 'object').map(row => row.placement)),
      [42, 112, 192].map(x => ({x, y: 54})));
    assert.equal(await page.evaluate(() => toolsEditor.undo()), true);
    assert.deepEqual(await page.evaluate(() => toolsEditor.export().structure.filter(row => row.kind === 'object').map(row => row.placement)),
      [30, 100, 180].map(x => ({x, y: 45})));
    await page.mouse.move(40, 55);
    await page.mouse.down();
    await page.keyboard.down('Shift');
    await page.mouse.move(52.75, 64.75, {steps: 4});
    await page.mouse.up();
    await page.keyboard.up('Shift');
    assert.deepEqual(await page.evaluate(() => toolsEditor.export().structure[0].placement), {x: 42, y: 45});
    assert.equal(await page.evaluate(() => toolsEditor.undo()), true);
    await page.evaluate(async () => {
      toolsEditor.interaction.configure({resolveGesture: null, drag: 'pan', moveObjects: false});
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
    const camera = await page.evaluate(() => toolsEditor.camera.getState());
    await drag(40, 55, 54, 64);
    await page.waitForFunction(before => {
      const center = toolsEditor.camera.getState().center;
      return center[0] !== before.center[0] || center[1] !== before.center[1];
    }, camera);
    assert.equal(await page.evaluate(() => toolsEditor.export().structure[0].placement.x), 30);
    await page.evaluate(async () => {
      toolsEditor.camera.setState({center: [150, 80], zoom: 1, rotation: 0}, {animate: false});
      toolsEditor.interaction.configure({moveObjects: true, resolveSelectionTarget(id) {
        return toolsEditor.structure.get(id)?.gridId ?? id;
      }});
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
    await page.mouse.click(238, 55);
    assert.deepEqual(await page.evaluate(() => toolsEditor.selection.get()), ['matrix']);
    await drag(238, 55, 248, 63);
    assert.deepEqual(await page.evaluate(() => [toolsEditor.structure.get('matrix').placement,
      toolsEditor.structure.get('matrix.0.1').placement]), [{x: 240, y: 53, angle: 0}, {x: 264, y: 53, angle: 0}]);
    await page.evaluate(() => toolsEditor.interaction.configure({resolveSelectionTarget: null}));
    await page.mouse.click(272, 63);
    assert.deepEqual(await page.evaluate(() => toolsEditor.selection.get()), ['matrix.0.1']);
    const projection = await page.evaluate(async () => {
      const editor = toolsEditor;
      const host = document.getElementById('map');
      const canvas = host.querySelector('canvas');
      const structure = editor.structure;
      const camera = editor.camera.getState();
      editor.selection.add(['1']);
      editor.transaction([
        {type: 'remove', at: 'row', key: 'matrix'}, {type: 'remove', at: 'layer', key: 'matrix'},
        {type: 'insert', at: 'row', key: 'new', value: {id: 'new', kind: 'object', placement: {x: 235, y: 94}, bounds: {width: 25, height: 20}}},
        {type: 'insert', at: 'layer', key: 'new', value: {ref: 'new', elements: [{id: 'body', kind: 'rect', fill: '#2468ac'}]}},
      ]);
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return {canvas: canvas === host.querySelector('canvas'), camera: editor.camera.getState(), initialCamera: camera,
        selected: editor.selection.get(), newX: structure.get('new').placement.x, old: structure.get('matrix') ?? null};
    });
    assert.deepEqual(projection, {canvas: true, camera: projection.initialCamera, initialCamera: projection.initialCamera,
      selected: ['1'], newX: 235, old: null});
    await page.mouse.click(244, 100);
    assert.deepEqual(await page.evaluate(() => toolsEditor.selection.get()), ['new']);
    assert.equal(await page.evaluate(() => toolsEditor.undo()), true);
    assert.equal(await page.evaluate(() => toolsEditor.structure.get('matrix').placement.x), 240);
    assert.deepEqual(await page.evaluate(() => toolsEditor.selection.get()), ['matrix.0.1', '1']);
    const saved = await page.evaluate(async () => {
      const editor = toolsEditor;
      editor.transaction([
        {type: 'insert', at: 'row', key: 'wire', value: {kind: 'connection', id: 'wire', links: [{source: '1', target: '2'}]}},
        {type: 'insert', at: 'layer', key: 'wire', value: {ref: 'wire', kind: 'line', color: '#000000', width: 2}},
      ]);
      editor.interaction.configure({drag: 'box', pickConnections: true});
      editor.preview.updateMany([{objectId: 'matrix.0.1', visible: false}]);
      editor.preview.transform([{type: 'transform-object', id: '0', placement: {x: 28}},
        {type: 'transform-object', id: '0', bounds: {width: 31}}]);
      if (editor.structure.get('0').placement.x !== 28 || editor.structure.get('0').bounds.width !== 31 ||
          editor.export().structure[0].placement.x !== 30) {
        throw new Error('Editor resize preview changed authored geometry');
      }
      editor.preview.resetTransforms(['0']);
      if (editor.structure.get('0').bounds.width !== 24) throw new Error('Editor resize preview was not restored');
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return {export: editor.export(), visible: editor.preview.get('matrix.0.1').appearance.visible};
    });
    assert.equal(saved.visible, false);
    assert.equal(saved.export.appearance.layoutView.scene.find(row => row.ref === 'matrix').cellOverrides, undefined);
    await page.mouse.click(150, 58);
    assert.deepEqual(await page.evaluate(() => toolsEditor.selection.get()), ['wire']);
    await drag(145, 54, 160, 62);
    assert.deepEqual(await page.evaluate(() => toolsEditor.selection.get()), ['wire']);
    await page.evaluate(async () => {
      toolsEditor.preview.setConnectionLinks('wire', [{source: '0', target: '1'}]);
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
    assert.deepEqual(await page.evaluate(() => toolsEditor.export().structure.find(row => row.id === 'wire').links),
      [{source: '1', target: '2'}]);
    await page.mouse.click(75, 58);
    assert.deepEqual(await page.evaluate(() => toolsEditor.selection.get()), ['wire']);
    await page.evaluate(async () => {
      toolsEditor.preview.setConnectionLinks('wire');
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
    await page.mouse.click(75, 58);
    assert.deepEqual(await page.evaluate(() => toolsEditor.selection.get()), []);
    await page.evaluate(() => toolsEditor.interaction.configure({pickConnections: false}));
    await page.mouse.click(150, 58);
    assert.deepEqual(await page.evaluate(() => toolsEditor.selection.get()), []);
    await page.evaluate(() => {
      toolsEditor.transaction([{type: 'insert', at: 'row', key: 'draft',
        value: {id: 'draft', kind: 'object', placement: null}}]);
    });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const draftClip = {x: 65, y: 50, width: 30, height: 16};
    const draftStyle = {color: '#287449', width: 8, cap: 'round', join: 'bevel', alpha: .65};
    const beforeDraft = await page.screenshot({clip: draftClip});
    await page.evaluate(async style => {
      toolsEditor.preview.setConnectionLinks('draft', [{source: '0', target: '1'}], style);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, draftStyle);
    const draftPixels = await page.screenshot({clip: draftClip});
    assert.notDeepEqual(draftPixels, beforeDraft);
    assert.equal(await page.evaluate(() => toolsEditor.export().structure.find(row => row.id === 'draft').placement), null);
    await page.evaluate(async () => {
      toolsEditor.preview.setConnectionLinks('draft');
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.deepEqual(await page.screenshot({clip: draftClip}), beforeDraft);
    await page.evaluate(async style => {
      toolsEditor.transaction([{type: 'set-connection-links', id: 'draft', links: [{source:'0',target:'1'}], draftStyle: style}]);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, draftStyle);
    assert.ok((await page.screenshot({clip: draftClip})).equals(draftPixels),
      'preview and committed connection must render the same stroke');
    await page.mouse.move(75, 25);
    await page.mouse.down();
    await page.mouse.move(296, 90, {steps: 5});
    await page.waitForFunction(() => toolsEditor.camera.getState().center[0] > 255);
    await page.mouse.up();
    assert((await page.evaluate(() => toolsEditor.selection.get())).includes('1'));
    await page.evaluate(async () => {
      toolsEditor.camera.setState({center: [150, 80], zoom: 1, rotation: 0}, {animate: false});
      toolsEditor.interaction.configure({drag: 'pan'});
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await page.mouse.move(40, 55);
    await page.mouse.down();
    await page.mouse.move(296, 55, {steps: 5});
    await page.waitForFunction(() => toolsEditor.camera.getState().center[0] > 175);
    await page.mouse.up();
    assert((await page.evaluate(() => toolsEditor.export().structure[0].placement.x)) > 300);
    await page.evaluate(() => toolsEditor.dispose());
  } finally {
    await page.close();
  }
}

async function verifyEditorFailure() {
  const page = await browser.newPage();
  try {
    await page.goto(new URL('/tests/fixtures/browser.html', origin).href);
    const result = await page.evaluate(async backend => {
      const {createEditor} = await import('/src/three-viewer.mjs');
      const {WebGPURenderer} = await import('three/webgpu');
      const prototype = WebGPURenderer.prototype;
      const originalRender = prototype.render;
      const originalContext = HTMLCanvasElement.prototype.getContext;
      const host = document.getElementById('map');
      const drawing = {
        structure: [{kind: 'object', id: 'tile', placement: {x: 0, y: 0}, bounds: {width: 20, height: 20}}],
        appearance: {layoutView: {scene: [{ref: 'tile', elements: [{id: 'body', kind: 'rect'}]}]}},
      };
      const move = {type: 'move', id: 'tile', x: 42, y: 10};
      const message = call => {
        try { call(); return null; } catch (error) { return error.message; }
      };
      const result = {};
      let editor;
      try {
        HTMLCanvasElement.prototype.getContext = function(kind, ...args) {
          return kind === 'webgl2' ? null : originalContext.call(this, kind, ...args);
        };
        editor = createEditor(host, drawing, {backend: 'webgl2'});
        result.startupFailure = await editor.ready.then(() => null, error => error.message);
        result.beforeReadyExport = editor.export().structure[0].placement.x;
        result.noCanvasOnFailure = !host.querySelector('canvas');
        editor.dispose();

        HTMLCanvasElement.prototype.getContext = originalContext;
        editor = createEditor(host, drawing, {backend});
        editor.dispose();
        result.cancellation = await editor.ready.then(() => null, error => error.message);
        result.disposedExport = message(() => editor.export());
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        result.noCanvasOnCancel = !host.querySelector('canvas');

        let renderer;
        prototype.render = function(...args) {
          renderer = this;
          return originalRender.apply(this, args);
        };
        editor = createEditor(host, drawing, {backend});
        let changes = 0;
        const off = editor.onChange(() => changes++);
        await editor.ready;
        editor.transaction([move]);
        const failed = new Promise(resolve => editor.on('error', error => resolve(error.message)));
        renderer.onError({api: 'test', message: 'editor failure'});
        result.lateFailure = await failed;
        result.recoveredX = editor.export().structure[0].placement.x;
        result.closedEdit = message(() => editor.undo());
        result.changes = changes;
        result.unsubscribed = !off();
        result.noCanvasOnRendererFailure = !host.querySelector('canvas');
        return result;
      } finally {
        editor?.dispose();
        HTMLCanvasElement.prototype.getContext = originalContext;
        prototype.render = originalRender;
      }
    }, backend);
    assert.deepEqual(result, {startupFailure: 'WEBGL2_UNAVAILABLE', beforeReadyExport: 0, noCanvasOnFailure: true,
      cancellation: 'DISPOSED', disposedExport: 'DISPOSED', noCanvasOnCancel: true,
      lateFailure: 'RENDERER_GPU_ERROR: editor failure', recoveredX: 42, closedEdit: 'DISPOSED',
      changes: 1, unsubscribed: true, noCanvasOnRendererFailure: true});
  } finally {
    await page.close();
  }
}

try {
  await verifyEditorImageHistory(true);
  await verifyEditorImageHistory(false);
  await verifyEditorPreviews(browser, origin, backend);
  await verifyEditorTransforms(browser, origin, backend, artifactDir);
  await verifyEditorRoundTrip();
  await verifyEditorSelectionTools();
  await verifyEditorFailure();
  await verifyLayoutGestures();
  for (const specimen of cases) for (const view of ['layoutView','treeView']) {
    const page = await browser.newPage({viewport:{width:600,height:400}, deviceScaleFactor:1});
    const errors = [];
    page.on('pageerror', error=>errors.push(error.message));
    try {
      await page.route('**/__storage_test', route=>route.fulfill({contentType:'text/html',body:
        '<meta charset="utf-8"><style>*{margin:0}#host{width:600px;height:400px}</style><div id="host"></div>' +
        '<script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/webgpu":"/node_modules/three/build/three.webgpu.js","three/tsl":"/node_modules/three/build/three.tsl.js"}}</script>'}));
      await page.goto(new URL('/__storage_test',origin).href);
      const mount = await page.evaluate(async ({specimen,view,backend}) => {
        const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
        const response = await fetch(specimen.path);
        if (!response.ok) throw new Error('Missing input ' + specimen.path);
        const doc = await response.json();
        const picks = [];
        const v = createDiagnosticViewer(document.getElementById('host'),{...doc,view,backend,capture:true,pixelRatio:1});
        v.on('click', event=>picks.push(event.objectId));
        const source = v.structure.get(specimen.cell);
        const shape = v.diagnostics.core.object(specimen.cell);
        const members = v.structure.serialMembersOf(specimen.connection);
        // Connection values can arrive before mount and after the first published frame.
        if (view === 'treeView') v.objects.update(specimen.connection, {elements:{update: [{id:v.objects.get(specimen.connection).appearance.elements.find(e=>e.kind==='text').id,text:'initial'}]}});
        await v.ready;
        const firstCamera = v.diagnostics.snapshot().camera;
        const nextFrame = async action=>{
          const before=v.diagnostics.stats.frames;
          action();
          const deadline = performance.now()+20000;
          while(v.diagnostics.stats.frames===before) {
            if (performance.now()>deadline) throw new Error('frame timeout');
            await new Promise(resolve=>requestAnimationFrame(resolve));
          }
        };
        const navigate = async action => {
          let off, timeout;
          try {
            const settled = new Promise((resolve,reject) => {
              off = v.on('camerasettled', resolve);
              timeout = setTimeout(() => reject(new Error('Camera did not settle')), 5000);
            });
            action();
            await settled;
          } finally { clearTimeout(timeout); off(); }
        };
        await navigate(()=>v.diagnostics.canvas.dispatchEvent(new WheelEvent('wheel',{
          clientX:300,clientY:200,deltaY:-20,cancelable:true})));
        const afterWheel=v.diagnostics.snapshot().camera.zoom;
        // Independently project authored corners for this serial connection.
        // Fit the endpoint cells in layout view and the connection node in tree view.
        const corners = (view === 'layoutView' ? members : [specimen.connection]).flatMap(id => {
          const obj = v.diagnostics.core.object(id), angle = obj.angle * Math.PI / 180;
          const c = Math.cos(angle), s = Math.sin(angle);
          return [0, obj.width].flatMap(dx =>
            [0, obj.height].map(dy => [obj.x + dx*c - dy*s, obj.y + dx*s + dy*c]));
        });
        const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]);
        const left = Math.min(...xs), top = Math.min(...ys), right = Math.max(...xs), bottom = Math.max(...ys);
        const expectedFit = {centerWorld:[(left+right)/2,(top+bottom)/2],scale:Math.min(562/(right-left),378/(bottom-top))};
        await navigate(() => v.camera.fit(specimen.connection,{padding:[19,11]}));
        const fitted = v.camera.getState();
        await navigate(() => v.camera.focus(specimen.cell));
        const focused = v.camera.getState();
        const zoom=2, angle=shape.angle*Math.PI/180;
        const u=shape.width*.18, w=shape.height*.33;
        const x=shape.x+u*Math.cos(angle)-w*Math.sin(angle), y=shape.y+u*Math.sin(angle)+w*Math.cos(angle);
        const camera = {pan:{x:300-x*zoom,y:200-y*zoom},zoom};
        await nextFrame(()=>v.diagnostics.setCamera({...camera,animation:false}));
        const pixel=()=>{
          const c=document.createElement('canvas'); c.width=c.height=1;
          const ctx=c.getContext('2d'); ctx.drawImage(v.diagnostics.frameCanvas,300,200,1,1,0,0,1,1);
          return Array.from(ctx.getImageData(0,0,1,1).data);
        };
        window.observed={v,picks,nextFrame,pixel};
        return {backend:v.diagnostics.stats.backend,source:source.placement,shape:{x:shape.x,y:shape.y},
          fitted,expectedFit,focused,expectedCenter:[
            shape.x+(shape.width*Math.cos(angle)-shape.height*Math.sin(angle))/2,
            shape.y+(shape.width*Math.sin(angle)+shape.height*Math.cos(angle))/2],
          members,firstCamera,afterWheel,camera,pixel:pixel(), parent:v.structure.parentOf(specimen.connection)};
      },{specimen,view,backend});
      await page.mouse.click(300,200);
      const published = await page.evaluate(async specimen=>{
        const {v,picks,pixel,nextFrame}=window.observed;
        await nextFrame(() => v.objects.updateMany([
          ...(v.objects.get(specimen.connection).appearance.kind === 'elements' ? [{objectId:specimen.connection,elements:{update: [{id:v.objects.get(specimen.connection).appearance.elements.find(e=>e.kind==='text').id,text:'next'}]}}] : []),
          {objectId: specimen.cell, visible: false},
        ]));
        const hidden=pixel(), camera=v.diagnostics.snapshot().camera;
        if (JSON.stringify(v.appearance.get(specimen.connection)) !== JSON.stringify(v.objects.get(specimen.connection).appearance))
          throw Error('Viewer appearance mismatch');
        return {picks,hidden,camera,connectionValue:v.objects.get(specimen.connection).appearance.elements?.find(e=>e.kind==='text')?.text};
      },specimen);
      assert.deepEqual(published.picks,[specimen.cell]);
      assert.notDeepEqual(mount.pixel,published.hidden,'owner must contribute visible pixels at the picked location');
      assert.deepEqual(published.camera,mount.camera);
      assert.ok(mount.firstCamera.zoom>0 && mount.firstCamera.zoom!==1);
      const expectedWheelZoom=mount.firstCamera.zoom*Math.exp(.02);
      assert.ok(Math.abs(mount.afterWheel-expectedWheelZoom)<1e-8);
      const close = (actual,expected) => assert.ok(Math.abs(actual-expected)<1e-7, actual+' vs '+expected);
      close(mount.fitted.zoom,mount.expectedFit.scale);
      close(mount.focused.zoom,mount.fitted.zoom);
      for (let i=0;i<2;i++) {
        close(mount.fitted.center[i],mount.expectedFit.centerWorld[i]);
        close(mount.focused.center[i],mount.expectedCenter[i]);
      }
      assert.equal(published.connectionValue,view==='treeView'?'next':undefined);
      assert.equal(mount.backend,backend);
      assert.ok(mount.members.includes(specimen.cell));
      if (specimen.members) {
        assert.equal(mount.parent, specimen.parent);
        assert.deepEqual(mount.members, specimen.members);
      }
      assert.deepEqual(errors,[]);
      await page.evaluate(async cell=>{
        const {v,nextFrame}=window.observed;
        await nextFrame(() => v.objects.update(cell, {visible: true}));
      },specimen.cell);
      await page.screenshot({path:artifactDir+'/'+specimen.name+'-'+view+'.png'});
      const result={scene:specimen.name,view,selected:published.picks[0],source:mount.source,
        viewPosition:mount.shape,backend,visiblePixel:mount.pixel,hiddenPixel:published.hidden,serialMembers:mount.members.length};
      results.push(result);
      console.log(JSON.stringify(result));
    } finally {
      await page.evaluate(()=>window.observed?.v.dispose()).catch(()=>{});
      await page.close();
    }
  }
  for (const specimen of cases) {
    const [layout,tree]=results.filter(r=>r.scene===specimen.name);
    assert.equal(layout.selected,tree.selected);
    assert.deepEqual(layout.source,tree.source);
    assert.notDeepEqual(layout.viewPosition,tree.viewPosition);
  }
  await verifyBlueprint(browser,origin,backend);
  await writeFile(artifactDir+'/stored-views.json',JSON.stringify(results,null,2));
} finally {
  await browser.close();
}
