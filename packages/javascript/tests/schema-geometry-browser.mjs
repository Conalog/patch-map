import assert from 'node:assert/strict';

export async function verifySchemaGeometry(page) {
  const result = await page.evaluate(async () => {
    const {createDiagnosticViewer} = await import('/src/diagnostics.mjs');
    const makeHost = left => {
      const host = document.createElement('div');
      host.style.cssText = `position:fixed;left:${left}px;top:0;width:880px;height:360px`;
      document.body.append(host);
      return host;
    };
    const hosts = [makeHost(0), makeHost(900)];
    const panel = [
      {id:'body',kind:'rect',fill:'#31557a'},
      {id:'bar',kind:'rect',fill:'#2ee584',orientation:'readable',
        frame:{inset:{x:5,y:8},anchor:'bottom',heightFraction:0}},
    ];
    const label =
      {id:'name',kind:'text',text:'123\nW',fill:'#ff003c',font:{size:{min:1,max:128}},orientation:'readable',
        frame:{x:7,y:-8,width:56,height:24}};
    const definitions = {
      panel: {elements:[...panel,label]},
      canvas: {elements:[...panel,{...label,text:'INV 01'}]},
      follow: {elements:[...panel,{...label,orientation:'follow'}]},
    };
    const poses = [
      {x:150,y:70,angle:45},
      {x:400,y:70,angle:135,definition:'canvas'},
      {x:590,y:140,angle:45},
      {x:720,y:70,angle:135},
      {x:430,y:325,angle:180},
      {x:135,y:190,angle:0,definition:'follow'},
      {x:570,y:215,angle:0},
    ];
    const structure=poses.map(({x,y,angle},i)=>({kind:'object',id:'P'+i,placement:{x,y,angle},bounds:{width:80,height:100}}));
    const actualDoc={structure,appearance:{definitions,layoutView:{scene:structure.map((o,i)=>({ref:o.id,definition:poses[i].definition ?? 'panel'}))}}};
    // Reference geometry uses regular elements with explicit placement angles.
    const expectedObjects=[], expectedScene=[], expectedDefinitions={};
    const names = [];
    function around(cx, cy, width, height, angle) {
      const a = angle * Math.PI / 180;
      return {x: cx - Math.cos(a)*width/2 + Math.sin(a)*height/2,
        y: cy - Math.sin(a)*width/2 - Math.cos(a)*height/2, angle};
    }
    for(const [i,p] of poses.entries()) {
      const radians=p.angle*Math.PI/180, c=Math.cos(radians),s=Math.sin(radians);
      const dir=Math.cos(radians)>=0?1:-1;
      const readable = p.definition !== 'follow';
      const pieces=[
        {name:'body',cx:40,cy:50,width:80,height:100,angle:p.angle,fill:'#31557a'},
        {name:'bar',cx:40,cy:50+21*dir,width:64,height:42,angle:p.angle+(dir<0?180:0),fill:'#2ee584'},
        {name:'name',cx:47,cy:42,width:56,height:24,angle:p.angle+(readable&&dir<0?180:0),
          text:p.definition==='canvas'?'INV 01':'123\nW'},
      ];
      for(const part of pieces) {
        const id='P'+i+':'+part.name;
        const cx=p.x+part.cx*c-part.cy*s, cy=p.y+part.cx*s+part.cy*c;
        expectedObjects.push({kind:'object',id,placement:around(cx,cy,part.width,part.height,part.angle),
          bounds:{width:part.width,height:part.height}});
        if (part.text && readable) names.push({id,cx,cy,width:part.width,height:part.height,angle:p.angle});
        expectedDefinitions[id]={elements:[part.text?{id:'element',kind:'text',text:part.text,fill:'#ff003c',font:{size:{min:1,max:128}}}
          :{id:'element',kind:'rect',fill:part.fill}]};
        expectedScene.push({ref:id,definition:id});
      }
    }
    const actual=createDiagnosticViewer(hosts[0],{...actualDoc,backend:window.patchmapBackend,pixelRatio:1,capture:true,
      initialCamera:{pan:{x:0,y:0},zoom:1}});
    const expected=createDiagnosticViewer(hosts[1],{structure:expectedObjects,appearance:{definitions:expectedDefinitions,layoutView:{scene:expectedScene}},
      backend:window.patchmapBackend,pixelRatio:1,capture:true,initialCamera:{pan:{x:0,y:0},zoom:1}});
    expected.diagnostics.setCamera({pan:{x:0,y:0},zoom:1});
    function nextFrame(viewer) {
      const before=viewer.diagnostics.stats.frames;
      return new Promise((resolve,reject)=>{
        const deadline=Date.now()+10000;
        const tick=()=>{
          if(viewer.diagnostics.stats.frames>before) resolve();
          else if(Date.now()>deadline) reject(new Error('schema geometry frame timeout'));
          else requestAnimationFrame(tick);
        };
        tick();
      });
    }
    try {
      actual.objects.updateMany(structure.map(o=>({objectId:o.id,elements:{update: [{id:"bar",
        frame:{heightFraction:.5,inset:{x:8}}}]}})));
      await Promise.all([actual.ready,expected.ready]);
      const {glyphLabels,textUploads} = actual.diagnostics.stats;
      const canvas=document.createElement('canvas');canvas.width=880;canvas.height=360;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      const pixels=viewer=>{ctx.clearRect(0,0,880,360);ctx.drawImage(viewer.diagnostics.frameCanvas,0,0);return ctx.getImageData(0,0,880,360).data;};
      const a=pixels(actual), b=pixels(expected);let different=0,maximum=0;
      for(let i=0;i<a.length;i+=4) {
        const d=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]),Math.abs(a[i+3]-b[i+3]));
        if(d>3)different++;maximum=Math.max(maximum,d);
      }
      // Compare the live camera path with explicitly rotated labels. A slope of
      // exactly 90° is drawn at -90° by the readable-direction convention.
      const isTextInk = (data, i) => data[i] > 150 && data[i+1] < 90;
      const rotations = [];
      for (const rotation of [180, -50, 50, 45, 0]) {
        const frames = [nextFrame(actual), nextFrame(expected)];
        const uploads = actual.diagnostics.stats.textUploads;
        actual.camera.rotateTo(rotation, {animate: false, path: 'raw'});
        expected.camera.rotateTo(rotation, {animate: false, path: 'raw'});
        expected.objects.updateMany(names.map(({id,cx,cy,width,height,angle}) => {
          const screen = ((angle + rotation) % 360 + 360) % 360;
          const corrected = screen >= 90 && screen < 270 ? angle + 180 : angle;
          return {objectId:id, placement:around(cx,cy,width,height,corrected)};
        }));
        await Promise.all(frames);
        const turned = pixels(actual), reference = pixels(expected);
        let labelPixels = 0, differences = 0;
        for (let i = 0; i < reference.length; i += 4) {
          const expectedInk = isTextInk(reference, i);
          if (expectedInk) labelPixels++;
          if (expectedInk !== isTextInk(turned, i)) differences++;
        }
        rotations.push({rotation,labelPixels,differences,uploads:actual.diagnostics.stats.textUploads - uploads});
      }
      const before=actual.diagnostics.snapshot();
      const done=nextFrame(actual);actual.objects.updateMany([{objectId:'P0',animate:false,elements:{update: [{id:"bar",frame:{heightFraction:null}}]}}]);await done;
      const after=actual.diagnostics.snapshot();
      return {different,maximum,rotations,glyphLabels,textUploads,backend:actual.diagnostics.stats.backend,
        visibleBefore:before.objects[0].elements.map(x=>x.visible),
        visibleAfter:after.objects[0].elements.map(x=>x.visible)};
    } finally {
      actual.dispose();expected.dispose();hosts.forEach(h=>h.remove());
    }
  });
  assert.ok(result.different<=20,JSON.stringify(result));
  assert.ok(result.glyphLabels > 0 && result.textUploads > 1,JSON.stringify(result));
  for (const {rotation,labelPixels,differences,uploads} of result.rotations) {
    assert.ok(labelPixels > 100 && differences <= labelPixels * .02, JSON.stringify(result));
    if (rotation === 180) assert.equal(uploads, 0, JSON.stringify(result));
  }
  assert.deepEqual(result.visibleBefore,[true,true,true]);
  assert.deepEqual(result.visibleAfter,[true,false,true]);
  return result;
}

export async function verifySchemaPublishedHit(page) {
  await page.evaluate(async()=>{
    const {createDiagnosticViewer}=await import('/src/diagnostics.mjs');
    const host=document.createElement('div');host.id='schema-hit';
    host.style.cssText='position:fixed;left:0;top:0;width:300px;height:150px;z-index:50000';document.body.append(host);
    const doc={structure:[
      {kind:'object',id:'P',placement:{x:20,y:30},bounds:{width:20,height:20}},
      {kind:'object',id:'U',placement:null,bounds:{width:20,height:20}},
      {kind:'object',id:'B',placement:{x:180,y:30},bounds:{width:20,height:20}},
      {kind:'object',id:'rotated',placement:{x:160,y:100,angle:180},bounds:{width:20,height:20}},
      {kind:'object',id:'turn',placement:{x:160,y:140,angle:180},bounds:{width:20,height:20}},
      {kind:'connection',id:'missing',links:[{source:'P',target:'U'},{source:'U',target:'B'}]},
    ],appearance:{definitions:{p:{elements:[
      {id:'body',kind:'rect',fill:'#2563eb'},
      {id:'name',kind:'text',text:'123',fill:'#1f2937',font:{size:{min:1,max:128}},orientation:'readable',extendHitArea:true,
        frame:{x:50,width:40,height:20}},
    ]}},layoutView:{scene:[{ref:'P',definition:'p'},{ref:'B',definition:'p'},
      {ref:'rotated',definition:'p'},{ref:'turn',definition:'p'},
      {ref:'missing',kind:'line', width:8, color:'#ff0000', cap:'round', join:'round'}]}}};
    const picks=[];
    const viewer=createDiagnosticViewer(host,{...doc,backend:window.patchmapBackend,pixelRatio:1,capture:true,
      initialCamera:{pan:{x:0,y:0},zoom:1}});
    viewer.on('click', e=>picks.push(e.objectId));
    await viewer.ready;
    const canvas=document.createElement('canvas');canvas.width=300;canvas.height=150;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(viewer.diagnostics.frameCanvas,0,0);
    const pixel=Array.from(ctx.getImageData(100,40,1,1).data);
    window.schemaHit={host,viewer,picks,pixel};
  });
  try {
    await page.mouse.click(80,40);
    await page.mouse.click(120,40);
    for (const y of [90, 130]) {
      await page.mouse.click(100, y); // Center of the label, outside its owner's bounds.
      await page.mouse.click(200, y); // Opposite side of the owner.
    }
    await page.evaluate(() => window.schemaHit.viewer.camera.rotateTo(180, {animate: false}).finished);
    await page.mouse.click(220,110); // P's label moved by the camera and turned about its center.
    await page.mouse.click(180,110);
    const result=await page.evaluate(()=>({picks:window.schemaHit.picks,pixel:window.schemaHit.pixel,
      query:window.schemaHit.viewer.structure.get('P').bounds.width,
      unplaced:window.schemaHit.viewer.structure.get('U').placement,
      relationLabel:window.schemaHit.viewer.objects.get('missing').appearance.style.color}));
    assert.deepEqual(result.picks,['P',null,'rotated',null,'turn',null,'P',null]);
    assert.ok(result.pixel[0]!==255 || result.pixel[1]!==0,'Unplaced path must not bridge endpoints');
    assert.equal(result.query,20);assert.equal(result.unplaced,null);
    assert.equal(result.relationLabel,'#ff0000');
    return result;
  } finally {
    await page.evaluate(()=>{window.schemaHit.viewer.dispose();window.schemaHit.host.remove();delete window.schemaHit;});
  }
}

export async function verifySchemaImageOrientation(page) {
  const result=await page.evaluate(async()=>{
    const {createDiagnosticViewer}=await import('/src/diagnostics.mjs');
    const host=document.createElement('div');host.style.cssText='position:fixed;left:0;top:0;width:620px;height:380px';document.body.append(host);
    const source='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><path fill="#ff0000" d="M0 0h30v60H0z"/><path fill="#0000ff" d="M30 0h30v60H30z"/></svg>');
    const poses=[
      {x:110,y:110,angle:45,orientation:'follow'},
      {x:220,y:110,angle:135,orientation:'follow'},
      {x:350,y:110,angle:135,orientation:'readable'},
      {x:480,y:230,angle:45,orientation:'readable'},
    ];
    const doc={structure:poses.map(({orientation,...placement},i)=>({kind:'object',id:'image'+i,placement,bounds:{width:60,height:60}})),
      appearance:{definitions:{},layoutView:{scene:poses.map(({orientation},i)=>({ref:'image'+i,
        elements:[{id:'icon',kind:'image',asset:source,orientation}]}))}}};
    const viewer=createDiagnosticViewer(host,{...doc,backend:window.patchmapBackend,capture:true,pixelRatio:1,
      initialCamera:{pan:{x:0,y:0},zoom:1}});
    try {
      await viewer.ready;
      const deadline=Date.now()+10000;
      while(!viewer.diagnostics.snapshot().assets.every(a=>a.ready)) {
        if(Date.now()>deadline)throw new Error('image rotation load timeout');
        await new Promise(resolve=>requestAnimationFrame(resolve));
      }
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const canvas=document.createElement('canvas');canvas.width=620;canvas.height=380;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(viewer.diagnostics.frameCanvas,0,0);
      return poses.map(p=>{
        const a=p.angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
        const center={x:p.x+30*c-30*s,y:p.y+30*s+30*c};
        let angle=a;
        if(p.orientation==='readable') {angle=a+(c<0?Math.PI:0);}
        const colorAt=offset=>{
          const x=Math.round(center.x+offset*Math.cos(angle));
          const y=Math.round(center.y+offset*Math.sin(angle));
          return Array.from(ctx.getImageData(x,y,1,1).data);
        };
        return {orientation:p.orientation,left:colorAt(-15),right:colorAt(15)};
      });
    } finally {viewer.dispose();host.remove();}
  });
  for(const item of result) {
    assert.deepEqual(item.left,[255,0,0,255],JSON.stringify(item));
    assert.deepEqual(item.right,[0,0,255,255],JSON.stringify(item));
  }
  return result;
}
