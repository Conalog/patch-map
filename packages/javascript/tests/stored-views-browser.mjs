import assert from 'node:assert/strict';
import {mkdir, realpath, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';

const origin = process.env.PATCHMAP_TEST_URL ?? 'http://127.0.0.1:' + (process.env.PORT ?? 4319);
const identity = await (await fetch(new URL('/__patchmap_test_identity', origin))).json();
assert.equal(identity.root, await realpath(new URL('..', import.meta.url)));
const backend = process.env.PATCHMAP_TEST_BACKEND ?? 'webgl2';
const cases = [{name:'synthetic', path:'/examples/storage-v1.json', panel:'roof.0.2', connection:'string'}];
if (process.env.PATCHMAP_TEST_FULL_V1) cases.push({name:'kuchinashi', path:process.env.PATCHMAP_TEST_FULL_V1,
  panel:'HXuYYJMgaZG2xy9.0.5', connection:'C29ZwIFD7KB7VO9'});
const browser = await chromium.launch({channel:'chrome', headless:true, args:['--use-gl=angle','--use-angle=metal']});
const results = [];
const artifactDir = process.env.PATCHMAP_TEST_ARTIFACT_DIR ?? 'artifacts/storage-v1';
await mkdir(artifactDir, {recursive:true});

async function verifyExampleLayout() {
  const viewport = {width: 360, height: 740};
  const page = await browser.newPage({viewport});
  try {
    await page.goto(new URL('/examples/storage-v1.html', origin).href);
    await page.waitForFunction(() => !document.querySelector('#focus').disabled);
    assert.equal(await page.locator('canvas').count(), 1);
    const canvas = page.locator('#layoutView canvas');
    const selection = page.locator('#selection');
    const empty = await selection.innerText();
    const box = await canvas.boundingBox();
    assert.equal(box.x, 0);
    assert.equal(box.width, viewport.width);
    assert.equal(box.y + box.height, viewport.height);

    await page.keyboard.down('Shift');
    await page.mouse.move(2, box.y + 2); await page.mouse.down();
    await page.mouse.move(viewport.width - 2, viewport.height - 2); await page.mouse.up();
    await page.keyboard.up('Shift');
    assert.match(await selection.innerText(), /roof\.0\.0.*roof\.0\.2/);
    assert.deepEqual(await canvas.boundingBox(), box);
    await page.mouse.click(2, box.y + 2);
    assert.equal(await selection.innerText(), empty);
    assert.deepEqual(await canvas.boundingBox(), box);

    await page.locator('#focus').click();
    await page.evaluate(() => new Promise(requestAnimationFrame));
    // The example focuses roof.0.2 at 3x. Brush two CSS pixels into the left
    // edge of each row, with Shift already held on leaving the toolbar.
    const left = box.x + box.width / 2 - 40 * 3 / 2;
    const firstY = box.y + box.height / 2;
    const secondY = firstY + (56 + 6) * 3;
    const drag = async (x1, y1, x2, y2) => {
      await page.mouse.move(x1, y1); await page.mouse.down();
      await page.mouse.move(x2, y2); await page.mouse.up();
    };
    await page.locator('#selection-operation').focus();
    await page.keyboard.down('Shift');
    await drag(left - 4, firstY, left + 2, firstY + 8);
    assert.equal(await selection.innerText(), '선택 1개 · roof.0.2');
    assert.match(await page.locator('#interaction-state').innerText(), /영역 선택 \/ 추가/);
    await drag(left + 2, secondY + 8, left - 4, secondY);
    const both = '선택 2개 · roof.0.2, roof.1.2';
    assert.equal(await selection.innerText(), both);
    await drag(left - 4, firstY, left + 2, firstY + 8);
    assert.equal(await selection.innerText(), both, 'a repeated hit adds no duplicate');
    await drag(left - 6, firstY, left - 2, firstY + 8);
    assert.equal(await selection.innerText(), both, 'an empty additive box preserves selection');
    await page.mouse.click(left - 3, firstY);
    assert.equal(await selection.innerText(), both, 'a blank Shift press below drag threshold preserves selection');
    await page.keyboard.up('Shift');
    assert.match(await page.locator('#interaction-state').innerText(), /화면 이동 \/ 교체/);
    await page.mouse.click(left - 3, firstY);
    assert.equal(await selection.innerText(), empty);
  } finally {
    await page.close();
  }
}

try {
  await verifyExampleLayout();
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
        const {createViewer} = await import('/src/index.mjs');
        const response = await fetch(specimen.path);
        if (!response.ok) throw new Error('Missing input ' + specimen.path);
        const doc = await response.json();
        const picks = [];
        const v = createViewer(document.getElementById('host'),{document:doc,view,backend,capture:true,pixelRatio:1,
          onSelect:event=>picks.push(event.objectId)});
        const source = v.structure.object(specimen.panel);
        const shape = v.core.object(specimen.panel);
        const members = v.structure.connection(specimen.connection).serialMembers;
        // Connection values can arrive before mount and after the first published frame.
        v.setInputs([{objectId:specimen.connection,inputs:{liveName:'initial'}}]);
        await v.ready;
        const firstCamera = v.snapshot().camera;
        const nextFrame = async action=>{
          const before=v.stats.frames;
          action();
          const deadline = performance.now()+20000;
          while(v.stats.frames===before) {
            if (performance.now()>deadline) throw new Error('frame timeout');
            await new Promise(resolve=>requestAnimationFrame(resolve));
          }
        };
        await nextFrame(()=>v.canvas.dispatchEvent(new WheelEvent('wheel',{
          clientX:300,clientY:200,deltaY:-20,cancelable:true})));
        const afterWheel=v.snapshot().camera.zoom;
        const zoom=2, angle=shape.angle*Math.PI/180;
        const u=shape.width*.18*(shape.scaleX??1), w=shape.height*.33*(shape.scaleY??1);
        const x=shape.x+u*Math.cos(angle)-w*Math.sin(angle), y=shape.y+u*Math.sin(angle)+w*Math.cos(angle);
        const camera = {pan:{x:300-x*zoom,y:200-y*zoom},zoom};
        await nextFrame(()=>v.setCamera(camera));
        const pixel=()=>{
          const c=document.createElement('canvas'); c.width=c.height=1;
          const ctx=c.getContext('2d'); ctx.drawImage(v.frameCanvas,300,200,1,1,0,0,1,1);
          return Array.from(ctx.getImageData(0,0,1,1).data);
        };
        window.observed={v,picks,nextFrame,pixel};
        return {backend:v.stats.backend,source:source.placement,shape:{x:shape.x,y:shape.y},
          members,firstCamera,afterWheel,camera,pixel:pixel(), parent:v.structure.parent(specimen.connection)};
      },{specimen,view,backend});
      await page.mouse.click(300,200);
      const published = await page.evaluate(async specimen=>{
        const {v,picks,pixel,nextFrame}=window.observed;
        v.setInputs([{objectId:specimen.connection,inputs:{liveName:'next'}}]);
        await nextFrame(()=>v.setVisible(specimen.panel,false));
        const hidden=pixel(), camera=v.snapshot().camera;
        return {picks,hidden,camera,connectionValue:v.core.values(specimen.connection).liveName};
      },specimen);
      assert.deepEqual(published.picks,[specimen.panel]);
      assert.notDeepEqual(mount.pixel,published.hidden,'owner must contribute visible pixels at the picked location');
      assert.deepEqual(published.camera,mount.camera);
      assert.ok(mount.firstCamera.zoom>0 && mount.firstCamera.zoom!==1);
      const expectedWheelZoom=mount.firstCamera.zoom*Math.exp(.02);
      assert.ok(Math.abs(mount.afterWheel-expectedWheelZoom)<1e-8);
      assert.equal(published.connectionValue,'next');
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
        await nextFrame(()=>v.setVisible(panel,true));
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
