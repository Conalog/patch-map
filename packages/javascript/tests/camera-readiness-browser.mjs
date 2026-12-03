import assert from 'node:assert/strict';
import {realpath} from 'node:fs/promises';
import {chromium} from 'playwright-core';

const origin = process.env.PATCHMAP_TEST_URL ?? 'http://127.0.0.1:' + (process.env.PORT ?? 4319);
const identity = await (await fetch(new URL('/__patchmap_test_identity', origin))).json();
assert.equal(identity.root, await realpath(new URL('..', import.meta.url)));
const backends = process.env.PATCHMAP_TEST_BACKEND ? [process.env.PATCHMAP_TEST_BACKEND] : ['webgl2', 'webgpu'];
const browser = await chromium.launch({channel:'chrome',headless:true,args:['--use-gl=angle','--use-angle=metal']});
const html = '<style>*{margin:0}#host{width:320px;height:200px}</style><div id="host"></div>' +
  '<script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js",' +
  '"three/webgpu":"/node_modules/three/build/three.webgpu.js","three/tsl":"/node_modules/three/build/three.tsl.js"}}</script>';

async function pageFor() {
  const page = await browser.newPage({viewport:{width:320,height:200},deviceScaleFactor:1});
  await page.route('**/__camera_readiness',route=>route.fulfill({contentType:'text/html',body:html}));
  await page.goto(new URL('/__camera_readiness',origin).href);
  return page;
}

try {
  for (const backend of backends) {
    for (const operation of ['focus','fit']) {
      const page = await pageFor();
      let releaseFont, fontRequested;
      let fontTimeout;
      const permitted = new Promise(resolve=>{releaseFont=resolve;});
      const requested = new Promise(resolve=>{fontRequested=resolve;});
      try {
        await page.route('**/shared/assets/fonts/FiraCode-VF.woff2',async route=>{
          fontRequested();
          await permitted;
          await route.continue();
        });
        const accepted = await page.evaluate(async ({backend,operation})=>{
          const {createDiagnosticViewer}=await import('/src/diagnostics.mjs');
          const viewer=createDiagnosticViewer(document.getElementById('host'),{
            backend,pixelRatio:1,camera:{animate:false},
            structure:[{kind:'object',id:'label',placement:{x:100,y:20}}],
            appearance:{layoutView:{scene:[{ref:'label',elements:[
              {id:'caption',kind:'text',text:'WWWWiiii0000',font:{size:30}},
            ]}]}},
          });
          let filterCalls=0;
          const accepted=viewer.camera[operation]('label',{filter(){filterCalls++;return true;}});
          window.startup={viewer,filterCalls:()=>filterCalls};
          return accepted;
        },{backend,operation});
        assert.equal(accepted.status,'applied');
        await Promise.race([requested,new Promise((_,reject)=>{
          fontTimeout=setTimeout(()=>reject(new Error('Default font request did not start')),10000);
        })]);
        clearTimeout(fontTimeout);
        releaseFont();
        await page.waitForFunction(()=>window.startup.viewer.diagnostics.stats.frames>0 ||
          window.startup.viewer.diagnostics.stats.disposed,{timeout:10000});
        const result = await page.evaluate(async operation=>{
          const {viewer,filterCalls}=window.startup;
          try {
            await viewer.ready;
            const first=viewer.camera.getState();
            const before=viewer.diagnostics.stats.frames;
            viewer.camera[operation]('label');
            if (viewer.diagnostics.stats.frames===before)
              await new Promise(resolve=>requestAnimationFrame(resolve));
            return {first,repeated:viewer.camera.getState(),filterCalls:filterCalls(),
              backend:viewer.diagnostics.stats.backend};
          } finally {viewer.dispose();}
        },operation);
        assert.equal(result.backend,backend);
        assert.equal(result.filterCalls,1);
        for (let i=0;i<2;i++) assert.ok(Math.abs(result.first.center[i]-result.repeated.center[i])<1e-8,JSON.stringify(result));
        assert.ok(Math.abs(result.first.zoom-result.repeated.zoom)<1e-8,JSON.stringify(result));
        console.log(JSON.stringify({backend,operation,...result}));
      } finally {
        clearTimeout(fontTimeout);
        releaseFont();
        await page.close();
      }
    }

    const startupPage=await pageFor();
    try {
      const result=await startupPage.evaluate(async backend=>{
        const {createDiagnosticViewer}=await import('/src/diagnostics.mjs');
        const viewer=createDiagnosticViewer(document.getElementById('host'),{
          backend,pixelRatio:1,camera:{animate:false},
          structure:[{kind:'object',id:'panel',placement:{x:90,y:0},bounds:{width:20,height:20}}],
          appearance:{layoutView:{scene:[{ref:'panel',elements:[
            {kind:'rect',id:'body',fill:'#123456'},
          ]}]}},
        });
        try {
          viewer.camera.focus('panel');
          viewer.camera.panBy([20,0]);
          viewer.camera.configure({zoomLimits:[.2,.5]});
          await viewer.ready;
          return {backend:viewer.diagnostics.stats.backend,pose:viewer.camera.getState()};
        } finally {viewer.dispose();}
      },backend);
      assert.deepEqual(result,{backend,pose:{center:[80,10],zoom:.5,rotation:0}});
      console.log(JSON.stringify({...result,operation:'startup-zoom-limits'}));
    } finally {
      await startupPage.close();
    }

    const page=await pageFor();
    try {
      const result=await page.evaluate(async backend=>{
        const {createDiagnosticViewer}=await import('/src/diagnostics.mjs');
        const viewer=createDiagnosticViewer(document.getElementById('host'),{
          backend,pixelRatio:1,capture:true,
          initialCamera:{pan:{x:0,y:0},zoom:1},camera:{animate:false},
          structure:[
            {id:'head',kind:'object',placement:{x:10,y:10},bounds:{width:20,height:20}},
            {id:'edge',kind:'object',placement:{x:320,y:80},bounds:{width:100,height:40}},
          ],
          appearance:{layoutView:{scene:[
            {ref:'head',elements:[{id:'body',kind:'rect',fill:'#000000'}]},
            {ref:'edge',elements:[{id:'caption',kind:'text',text:'OLD',fill:'#ff0000',font:{size:30}}]},
          ]}},
        });
        await viewer.ready;
        const request=window.requestAnimationFrame,cancel=window.cancelAnimationFrame;
        const clock=Object.getOwnPropertyDescriptor(performance,'now');
        const callbacks=new Map();
        let serial=0,time=performance.now(),budget=time;
        window.requestAnimationFrame=callback=>{callbacks.set(++serial,callback);return serial;};
        window.cancelAnimationFrame=id=>callbacks.delete(id);
        Object.defineProperty(performance,'now',{value:()=>budget+=3,configurable:true});
        function step() {
          time+=16;
          for (const [id,callback] of [...callbacks]) if (callbacks.delete(id)) callback(time);
        }
        function ink() {
          const context=document.createElement('canvas').getContext('2d');
          context.canvas.width=320;context.canvas.height=200;
          context.drawImage(viewer.diagnostics.frameCanvas,0,0);
          const data=context.getImageData(200,70,120,70).data;
          let red=0,blue=0;
          for(let i=0;i<data.length;i+=4) {
            if(data[i]>200&&data[i+1]<40&&data[i+2]<40) red++;
            if(data[i+2]>200&&data[i]<40&&data[i+1]<40) blue++;
          }
          return {red,blue};
        }
        try {
          const contactVisible=viewer.diagnostics.snapshot().objects.find(row=>row.id==='edge').elements[0].visible;
          viewer.objects.updateMany([
            {objectId:'head',elements:{update:[{id:'body',fill:'#ffffff'}]}},
            {objectId:'edge',elements:{update:[{id:'caption',text:'NEW',fill:'#0000ff'}]}},
          ]);
          viewer.camera.panBy([-100,0],{animate:false});
          step();
          const first=ink();
          step();
          const second=ink();
          let filters=0;
          viewer.camera.focus('head',{animate:false,filter(){
            filters++;viewer.camera.rotateBy(90,{animate:false});return true;
          }});
          step();
          return {contactVisible,first,second,filters,focused:viewer.camera.getState(),
            backend:viewer.diagnostics.stats.backend};
        } finally {
          viewer.dispose();
          if(clock) Object.defineProperty(performance,'now',clock);else delete performance.now;
          window.requestAnimationFrame=request;window.cancelAnimationFrame=cancel;
        }
      },backend);
      assert.equal(result.contactVisible,false);
      assert.equal(result.first.red,0);
      assert.ok(result.first.blue>0,JSON.stringify(result));
      assert.deepEqual(result.first,result.second);
      assert.equal(result.filters,1);
      assert.deepEqual(result.focused,{center:[20,20],zoom:1,rotation:0});
      assert.equal(result.backend,backend);
      console.log(JSON.stringify({backend,operation:'boundary-and-reentrant-focus',...result}));
    } finally {await page.close();}
  }
} finally {await browser.close();}
