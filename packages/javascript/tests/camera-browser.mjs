import assert from 'node:assert/strict';

export async function verifyCamera(page) {
  await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:320px;height:200px;z-index:10000';
    const rows = [['east',16,-6,20,12], ['west',-38,-5,12,10], ['south',-6,62,12,12], ['farEast',62,-6,12,12]];
    const doc = {structure: rows.map(([id,x,y,width,height]) => ({kind:'object', id, placement:{x,y}, bounds:{width,height}})),
      appearance:{definitions:{body:{elements:[{id:'body',kind:'rect',fill:'#dd4444'}]},
        label:{elements:[{id:'label',kind:'text',font:{size:{min:1,max:128}},text:'88',fill:'#0055ff'}]}},
        layoutView:{scene:rows.map(([ref], i) => ({ref,definition:i < 2 ? 'body' : 'label'}))}}};
    const frames = [];
    const viewer = createDiagnosticViewer(host, {...doc, backend:window.patchmapBackend, capture:true, pixelRatio:1,
      onFrame: ({view}) => frames.push(view),
      camera:{initial:{center:[0,0],zoom:2,rotation:0}, wheel:{activationModifier:'control'}, zoomLimits:[.2,4]}});
    await viewer.ready;
    window.cameraTest = {v:viewer, host,
      async motion(action) {
        frames.length = 0;
        let off, timeout;
        try {
          const settled = new Promise((resolve, reject) => {
            off = viewer.on('camerasettled', resolve);
            timeout = setTimeout(() => reject(new Error('Camera did not settle')), 5000);
          });
          action();
          await settled;
          return frames.slice();
        } finally { clearTimeout(timeout); off(); }
      },
      async flush() { await new Promise(requestAnimationFrame); },
      pixel(x,y) {
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.drawImage(viewer.diagnostics.frameCanvas, x, y, 1, 1, 0, 0, 1, 1);
        return [...ctx.getImageData(0,0,1,1).data];
      },
      label(id) { return viewer.diagnostics.snapshot().objects.find(obj => obj.id === id).elements[0].visible; }};
  });
  const drag = async (x1,y1,x2,y2) => {
    await page.mouse.move(x1,y1); await page.mouse.down(); await page.mouse.move(x2,y2,{steps:3}); await page.mouse.up();
  };
  const selected = () => page.evaluate(() => cameraTest.v.selection.get());
  try {
    const at45 = await page.evaluate(async () => {
      const {v,motion,pixel,label} = cameraTest;
      const before = [label('south'), label('farEast')];
      const path = await motion(() => v.camera.rotateTo(45));
      return {before, angles:path.map(view => view.angle), pixel:pixel(197,137)};
    });
    assert.deepEqual(at45.before, [false,true]);
    assert.ok(at45.angles.some(angle => angle > 0 && angle < 45));
    assert.equal(at45.angles.at(-1),45);
    assert.deepEqual(at45.pixel,[221,68,68,255]);
    await page.mouse.click(197,137);
    assert.deepEqual(await selected(),['east']);
    await page.evaluate(() => cameraTest.v.interaction.configure({drag:'box',partialIntersection:true}));
    await drag(175,150,184,157);
    assert.deepEqual(await selected(),[], 'blank wedge inside the rotated panel AABB');
    await drag(174,129,180,134);
    assert.deepEqual(await selected(),['east'], 'a box clipping one corner of the rotated panel');
    const at90 = await page.evaluate(async () => {
      const {v,flush,pixel,label} = cameraTest;
      const animation = v.camera.rotateTo(90,{durationMs:90,path:'clockwise'});
      const result = await animation.finished;
      const selected = v.selection.get();
      const center = v.camera.getState().center;
      const labels = [label('south'),label('farEast')];
      const body = pixel(160,152);
      v.interaction.configure({drag:'paint',operation:'replace',paintRadius:2});
      await flush();
      return {result,selected,center,labels,body};
    });
    assert.deepEqual(at90.result,{status:'completed',angle:90});
    assert.deepEqual(at90.selected,['east']);
    assert.ok(at90.center.every(v => Math.abs(v) < 1e-8));
    assert.deepEqual(at90.labels,[true,false]);
    assert.deepEqual(at90.body,[221,68,68,255]);
    await drag(160,28,160,161);
    assert.deepEqual(await selected(),['west','east']);
    const controls = await page.evaluate(async () => {
      const {v,host,flush,motion} = cameraTest;
      const focusing = await motion(() => v.camera.focus('east'));
      const focus = v.camera.getState();
      v.camera.setState({center:[-40,-40],zoom:.2,rotation:90},{animate:false}); await flush();
      const fitting = await motion(() => v.camera.fit('east',{padding:10}));
      // At 90°, the east panel's world center (26, 0) projects to (x, y + 26 × zoom).
      const distances = fitting.map(view => Math.hypot(view.x - view.width / 2,
        view.y + 26 * view.zoom - view.height / 2));
      const fit = v.camera.getState();
      const wheel = (deltaY, mods = {}) => {
        const event = new WheelEvent('wheel',{clientX:200,clientY:100,deltaY,cancelable:true,...mods});
        v.diagnostics.canvas.dispatchEvent(event);
        return event.defaultPrevented;
      };
      const ignored = wheel(100);
      const atLimit = wheel(-200,{ctrlKey:true});
      let accepted;
      const wheeling = await motion(() => { accepted = wheel(200,{metaKey:true}); });
      const anchor = v.camera.getState();
      v.camera.setState({center:[0,0],zoom:1,rotation:0},{animate:false}); await flush();
      v.camera.configure({wheel:{sensitivity:Math.LN2 * 1.1 / 500,lineHeight:20}});
      let pixelZoom, lineZoom;
      await motion(() => { pixelZoom = wheel(-200,{ctrlKey:true}); });
      const afterPixel = v.camera.getState().zoom;
      v.camera.configure({wheel:{activationModifier:'none'}});
      await motion(() => { lineZoom = wheel(10,{deltaMode:1}); });
      const afterLine = v.camera.getState().zoom;
      v.camera.setState(focus,{animate:false}); await flush();
      host.style.width='380px';
      const deadline = performance.now() + 5000;
      while (v.diagnostics.frameCanvas.width !== 380) {
        if (performance.now() > deadline) throw new Error('Camera resize was not submitted');
        await flush();
      }
      const resized = v.camera.getState();
      const interrupted = v.camera.rotateTo(0,{durationMs:400});
      v.camera.rotateBy(15);
      return {focus,fit,distances,
        focusIntermediate:focusing.some(view => view.y < 100 && view.y > 48),
        fitIntermediate:fitting.some(view => view.zoom > 2 && view.zoom < 4),
        wheelScales:wheeling.map(view => view.zoom),
        anchorError:Math.max(...wheeling.map(view => Math.abs((200 - view.x)/view.zoom - 10))),
        wheel:[ignored,atLimit,accepted],anchor,resized,selected:v.selection.get(),
        customWheel:{pixelZoom,lineZoom,afterPixel,afterLine},
        cancelled:await interrupted.finished};
    });
    const near = (values,expected) => values.every((v,i) => Math.abs(v - expected[i]) < 1e-8);
    assert.ok(controls.focusIntermediate && controls.fitIntermediate);
    assert.ok(controls.wheelScales.length > 0);
    assert.ok(controls.wheelScales.every(zoom => Math.abs(zoom - 4 * Math.exp(-.2)) < 1e-8),
      'wheel zoom reaches its target on the first submitted frame and stays there');
    let previous = Math.hypot(66,40) * .2;
    for (const d of controls.distances) {
      assert.ok(d <= previous + 1e-7, 'fit must move the off-center panel toward the center on each submitted frame');
      previous = d;
    }
    assert.ok(previous < 1e-7);
    assert.ok(controls.anchorError < 1e-8, 'the point under the wheel cursor stays fixed');
    assert.ok(near(controls.focus.center,[26,0]));
    assert.equal(controls.focus.zoom,2);
    assert.equal(controls.fit.zoom,4);
    assert.deepEqual(controls.wheel,[false,false,true]);
    assert.equal(controls.customWheel.pixelZoom,true);
    assert.equal(controls.customWheel.lineZoom,true);
    assert.ok(near([controls.customWheel.afterPixel,controls.customWheel.afterLine],[2 ** .44,1]));
    // The wheel cursor is 40 px right of center. At 90° this lies on the negative world y axis.
    assert.ok(near(controls.anchor.center,[26,-10 + 40 / controls.anchor.zoom]));
    assert.ok(near(controls.resized.center,[26,0]));
    assert.equal(controls.resized.zoom,2);
    assert.deepEqual(controls.selected,['west','east']);
    assert.equal(controls.cancelled.status,'cancelled');
    await page.emulateMedia({reducedMotion:'reduce'});
    const reducedAngles = await page.evaluate(async () => {
      const {v,motion} = cameraTest;
      return (await motion(() => v.camera.rotateTo(225))).map(view => view.angle);
    });
    assert.deepEqual([...new Set(reducedAngles)],[225]);
    return {rotatedPixel:at90.body, labelsAt90:at90.labels, paint:controls.selected, fitScale:controls.fit.zoom};
  } finally {
    await page.emulateMedia({reducedMotion:null});
    await page.evaluate(() => {cameraTest.v.dispose(); cameraTest.host.remove(); delete window.cameraTest;});
  }
}
