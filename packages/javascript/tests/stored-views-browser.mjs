import assert from 'node:assert/strict';
import {mkdir, realpath, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';

const origin = process.env.PATCHMAP_TEST_URL ?? 'http://127.0.0.1:' + (process.env.PORT ?? 4319);
const identity = await (await fetch(new URL('/__patchmap_test_identity', origin))).json();
assert.equal(identity.root, await realpath(new URL('..', import.meta.url)));
const backend = process.env.PATCHMAP_TEST_BACKEND ?? 'webgl2';
const cases = [{name:'synthetic', path:'/tests/fixtures/storage-v1.json', panel:'roof.0.2', connection:'string'}];
if (process.env.PATCHMAP_TEST_FULL_V1) cases.push({name:'kuchinashi', path:process.env.PATCHMAP_TEST_FULL_V1,
  panel:'HXuYYJMgaZG2xy9.0.5', connection:'C29ZwIFD7KB7VO9'});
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
      const {createViewer} = await import('/src/index.mjs');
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
    assert.ok(fullSelection.includes('roof.0.0') && fullSelection.includes('roof.0.2'));
    assert.deepEqual(await canvas.boundingBox(), box);
    await page.mouse.click(2, box.y + 2);
    assert.deepEqual(await selected(), []);
    assert.deepEqual(await canvas.boundingBox(), box);

    await page.evaluate(() => {
      layoutViewer.camera.configure({animate: false});
      layoutViewer.camera.focus('roof.0.2');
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
    assert.deepEqual(await selected(), ['roof.0.2']);
    await drag(left + 2, secondY + 8, left - 4, secondY);
    const both = ['roof.0.2', 'roof.1.2'];
    assert.deepEqual(await selected(), both);
    await drag(left - 4, firstY, left + 2, firstY + 8);
    assert.deepEqual(await selected(), both, 'a repeated hit adds no duplicate');
    await drag(left - 6, firstY, left - 2, firstY + 8);
    assert.deepEqual(await selected(), both, 'an empty additive box preserves selection');
    await page.mouse.click(left - 3, firstY);
    assert.deepEqual(await selected(), both, 'a blank Shift press below drag threshold preserves selection');
    await page.mouse.click(centerX, firstY);
    assert.deepEqual(await selected(), ['roof.1.2'], 'Shift click removes the selected panel');
    await page.mouse.click(centerX, firstY);
    assert.deepEqual(await selected(), ['roof.1.2', 'roof.0.2'], 'Shift click adds the unselected panel');
    await page.keyboard.up('Shift');
    await page.mouse.click(left - 3, firstY);
    assert.deepEqual(await selected(), []);

    await page.mouse.click(centerX, firstY);
    assert.deepEqual(await selected(), ['roof.0.2']);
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
    assert.deepEqual(await selected(), ['roof.0.2']);
    // At 90 degrees a positive world y offset lies to the left of the viewport center.
    const rotatedZoom = Math.min((box.width - 32) / (162 - 18), (box.height - 32) / (242 - 15));
    await page.mouse.click(centerX - (46 - 90) * rotatedZoom, firstY + (38 - 128.5) * rotatedZoom);
    assert.deepEqual(await selected(), ['roof.0.0']);

    await page.evaluate(() => {
      layoutViewer.camera.configure({animate: true});
      layoutViewer.camera.focus('roof.0.2');
      layoutViewer.camera.configure({animate: false});
    });
    await afterFrame();
    await page.mouse.click(centerX, firstY);
    assert.deepEqual(await selected(), ['roof.0.2']);
  } finally {
    await page.close();
  }
}

async function verifyEditorRoundTrip() {
  const page = await browser.newPage({viewport: {width: 260, height: 150}});
  try {
    await page.goto(new URL('/tests/fixtures/browser.html', origin).href);
    await page.evaluate(async backend => {
      const {createEditor} = await import('/src/index.mjs');
      const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
      const host = document.getElementById('map');
      host.style.cssText = 'position:fixed;left:0;top:0;width:260px;height:150px';
      const equipment = ['inverter', 'panel-1', 'panel-2'];
      const editor = createEditor({
        structure: [
          ...equipment.map((id, index) => ({kind: 'object', id,
            placement: {x: 27 + index * 100, y: 57}, bounds: {width: 6, height: 6}})),
          {id: 'string', kind: 'connection', attributes: {display: 'string'}, links: [
            {source: 'inverter', target: 'panel-1'}, {source: 'panel-1', target: 'panel-2'},
          ]},
        ],
        appearance: {layoutView: {scene: [
          ...equipment.map(ref => ({ref, elements: [{id: 'body', kind: 'rect', fill: '#000000'}]})),
          {ref: 'string', kind: 'line', width: 8, color: '#ff0000'},
        ]}},
      });
      const sample = document.createElement('canvas');
      sample.width = 260;
      sample.height = 150;
      const pixels = sample.getContext('2d', {willReadFrequently: true});
      const options = {backend, capture: true, pixelRatio: 1, initialCamera: {pan: {x: 0, y: 0}, zoom: 1}};
      const viewer = createDiagnosticViewer(host, {editor, ...options});
      const changes = [];
      editor.onChange(change => changes.push(change));
      async function sampleFrame(active = viewer) {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        pixels.drawImage(active.diagnostics.frameCanvas, 0, 0);
        return [[80, 60], [80, 90], [180, 60]].map(([x, y]) => [...pixels.getImageData(x, y, 1, 1).data]);
      }
      await viewer.ready;
      window.editing = {editor, viewer, canvas: viewer.diagnostics.canvas, changes, sampleFrame, options};
    }, backend);
    const red = [255, 0, 0, 255];
    const clear = [237, 241, 247, 255];
    const initial = await page.evaluate(() => editing.sampleFrame());
    await page.mouse.move(30, 60);
    await page.mouse.down();
    await page.mouse.move(30, 120, {steps: 3});
    const preview = await page.evaluate(async () => {
      const {editor, viewer, sampleFrame, changes} = editing;
      return {pixels: await sampleFrame(), authored: editor.exportDocument().structure[0].placement.y,
        runtime: viewer.structure.get('inverter').placement.y, edits: changes.length};
    });
    assert.deepEqual(preview, {pixels: [clear, red, red], authored: 57, runtime: 117, edits: 0});
    await page.mouse.up();
    await page.mouse.down();
    await page.mouse.move(30, 60, {steps: 3});
    const cancelled = await page.evaluate(async () => {
      const {viewer, sampleFrame, changes} = editing;
      const before = await sampleFrame();
      const result = viewer.interaction.cancelGesture();
      return {before, after: await sampleFrame(), result, edits: changes.length};
    });
    await page.mouse.up();
    assert.deepEqual(cancelled, {before: [red, clear, red], after: [clear, red, red], result: true, edits: 1});
    const frames = await page.evaluate(async () => {
      const {editor, viewer, canvas, changes, sampleFrame, options} = editing;
      const moved = await sampleFrame();
      const dragEdits = [...changes];
      const movedY = editor.exportDocument().structure[0].placement.y;
      const camera = viewer.camera.getState();
      editor.transaction([{type: 'set-string-members', id: 'string', memberIds: ['panel-1', 'panel-2']}]);
      const shortened = await sampleFrame();
      const connections = viewer.structure.connectionsOf('inverter');
      editor.transaction([{type: 'set-string-members', id: 'string', memberIds: ['panel-1']}]);
      const removed = await sampleFrame();
      const removedFromView = viewer.structure.get('string') === undefined;
      const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
      const secondHost = document.body.appendChild(document.createElement('div'));
      secondHost.style.cssText = 'position:fixed;left:0;top:0;width:260px;height:150px';
      const secondViewer = createDiagnosticViewer(secondHost, {editor, ...options});
      await secondViewer.ready;
      const attachedAfterRemoval = await sampleFrame(secondViewer);
      editor.undo();
      const undone = await sampleFrame();
      const restoredAfterAttach = await sampleFrame(secondViewer);
      secondViewer.dispose();
      secondHost.remove();
      editor.redo();
      const redone = await sampleFrame();
      const sameCanvas = canvas === viewer.diagnostics.canvas && canvas.isConnected;
      const currentCamera = viewer.camera.getState();
      const saved = JSON.parse(JSON.stringify(editor.exportDocument()));
      const viewerSnapshot = viewer.snapshot();
      const selection = viewer.selection.get();
      viewer.dispose();
      const reopened = createDiagnosticViewer(document.getElementById('map'), {...saved, ...options});
      try {
        await reopened.ready;
        return {moved, dragEdits, movedY, shortened, removed, undone, redone, sameCanvas, camera, currentCamera,
          attachedAfterRemoval, restoredAfterAttach,
          connections, removedFromView, saved, viewerSnapshot, selection, reopened: await sampleFrame(reopened)};
      } finally {
        reopened.dispose();
      }
    });
    assert.deepEqual(initial, [red, clear, red]);
    assert.equal(frames.sameCanvas, true);
    assert.deepEqual(frames.dragEdits, [{revision: 1, canUndo: true, canRedo: false}]);
    assert.equal(frames.movedY, 117);
    assert.deepEqual(frames.selection, ['inverter']);
    assert.deepEqual(frames.camera, frames.currentCamera);
    assert.deepEqual(frames.connections, []);
    assert.equal(frames.removedFromView, true);
    assert.deepEqual(frames.moved, [clear, red, red]);
    assert.deepEqual(frames.shortened, [clear, clear, red]);
    assert.deepEqual(frames.removed, [clear, clear, clear]);
    assert.deepEqual(frames.undone, frames.shortened);
    assert.deepEqual(frames.attachedAfterRemoval, frames.removed);
    assert.deepEqual(frames.restoredAfterAttach, frames.shortened);
    assert.deepEqual(frames.redone, frames.removed);
    assert.deepEqual(frames.reopened, frames.redone);
    assert.deepEqual(frames.viewerSnapshot, frames.saved);
  } finally {
    await page.close();
  }
}

try {
  await verifyEditorRoundTrip();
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
        const source = v.structure.get(specimen.panel);
        const shape = v.diagnostics.core.object(specimen.panel);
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
        // In the layout the link endpoints are panels. In the tree the target is the string's box.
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
        await navigate(() => v.camera.focus(specimen.panel));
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
          {objectId: specimen.panel, visible: false},
        ]));
        const hidden=pixel(), camera=v.diagnostics.snapshot().camera;
        return {picks,hidden,camera,connectionValue:v.objects.get(specimen.connection).appearance.elements?.find(e=>e.kind==='text')?.text};
      },specimen);
      assert.deepEqual(published.picks,[specimen.panel]);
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
      assert.ok(mount.members.includes(specimen.panel));
      if (specimen.name==='kuchinashi') {
        assert.equal(mount.parent,'ib4yQzD9I1HYrVN');
        assert.equal(mount.members.length,24);
        assert.deepEqual([...new Set(mount.members.map(id=>id.split('.')[0]))],['HXuYYJMgaZG2xy9','qGCkIFIKXX9z4wW']);
      }
      assert.deepEqual(errors,[]);
      await page.evaluate(async panel=>{
        const {v,nextFrame}=window.observed;
        await nextFrame(() => v.objects.update(panel, {visible: true}));
      },specimen.panel);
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
  await writeFile(artifactDir+'/stored-views.json',JSON.stringify(results,null,2));
} finally {
  await browser.close();
}
