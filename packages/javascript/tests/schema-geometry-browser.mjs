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
    const definitions = {panel:{elements:[
      {id:'body',kind:'rect',fill:'#31557a'},
      {id:'bar',kind:'rect',fill:'#2ee584',orientation:'readable',
        frame:{inset:8,anchor:'bottom',heightFraction:{input:'level'}}},
      {id:'name',kind:'text',text:'123\nW',fill:'#ff003c',font:{size:'contain'},orientation:'readable',
        frame:{x:7,y:-8,width:56,height:24,heightFraction:1}},
    ]}};
    const poses = [
      {x:150,y:70,angle:45,scaleX:1},
      {x:400,y:70,angle:135,scaleX:1},
      {x:590,y:140,angle:45,scaleX:-1},
      {x:720,y:70,angle:135,scaleX:-1},
      {x:430,y:325,angle:180,scaleX:1},
    ];
    const structure=poses.map((placement,i)=>({kind:'object',id:'P'+i,placement,bounds:{width:80,height:100}}));
    const actualDoc={schemaVersion:1,structure,appearance:{definitions,layoutView:{scene:structure.map(o=>({ref:o.id,definition:'panel'}))}}};
    // Explicit expected quads follow alpha.12's readable basis and owner-anchor rule.
    const expectedObjects=[], expectedScene=[], expectedDefinitions={};
    for(const [i,p] of poses.entries()) {
      const radians=p.angle*Math.PI/180, c=Math.cos(radians),s=Math.sin(radians);
      const dir=Math.cos(radians)>=0?1:-1;
      const pieces=[
        {name:'body',cx:40*p.scaleX,cy:50,width:80,height:100,angle:p.angle,fill:'#31557a'},
        {name:'bar',cx:40*p.scaleX,cy:50+21*dir,width:64,height:42,angle:p.angle+(dir<0?180:0),fill:'#2ee584'},
        {name:'name',cx:47*p.scaleX,cy:42,width:56,height:24,angle:p.angle+(dir<0?180:0),text:'123\nW'},
      ];
      for(const part of pieces) {
        const id='P'+i+':'+part.name;
        const a=part.angle*Math.PI/180;
        const cx=p.x+part.cx*c-part.cy*s, cy=p.y+part.cx*s+part.cy*c;
        expectedObjects.push({kind:'object',id,placement:{x:cx-Math.cos(a)*part.width/2+Math.sin(a)*part.height/2,
          y:cy-Math.sin(a)*part.width/2-Math.cos(a)*part.height/2,angle:part.angle},bounds:{width:part.width,height:part.height}});
        expectedDefinitions[id]={elements:[part.text?{id:'element',kind:'text',text:part.text,fill:'#ff003c',font:{size:'contain'}}
          :{id:'element',kind:'rect',fill:part.fill}]};
        expectedScene.push({ref:id,definition:id});
      }
    }
    const actual=createDiagnosticViewer(hosts[0],{document:actualDoc,backend:window.patchmapBackend,pixelRatio:1,capture:true,
      initialCamera:{pan:{x:0,y:0},zoom:1}});
    const expected=createDiagnosticViewer(hosts[1],{document:{schemaVersion:1,structure:expectedObjects,appearance:{definitions:expectedDefinitions,layoutView:{scene:expectedScene}}},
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
      actual.objects.updateMany(structure.map(o=>({objectId:o.id,inputs:{level:.5}})));
      await Promise.all([actual.ready,expected.ready]);
      const canvas=document.createElement('canvas');canvas.width=880;canvas.height=360;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      const pixels=viewer=>{ctx.clearRect(0,0,880,360);ctx.drawImage(viewer.diagnostics.frameCanvas,0,0);return ctx.getImageData(0,0,880,360).data;};
      const a=pixels(actual), b=pixels(expected);let different=0,maximum=0;
      for(let i=0;i<a.length;i+=4) {
        const d=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]),Math.abs(a[i+3]-b[i+3]));
        if(d>3)different++;maximum=Math.max(maximum,d);
      }
      // Red belongs only to the readable labels. A camera half-turn rotates
      // their already-corrected diagram pixels about the viewport center.
      const turnedFrame = nextFrame(actual);
      actual.camera.rotateBy(180, {animate: false});
      await turnedFrame;
      const turned = pixels(actual);
      const isTextInk = (data, i) => data[i] > 150 && data[i+1] < 90;
      let labelPixels = 0, turnedLabelDifferences = 0;
      for (let i = 0; i < b.length; i += 4) {
        const expectedInk = isTextInk(b, b.length - 4 - i);
        if (expectedInk) labelPixels++;
        if (expectedInk !== isTextInk(turned, i)) turnedLabelDifferences++;
      }
      const before=actual.diagnostics.snapshot();
      const done=nextFrame(actual);actual.objects.updateMany([{objectId:'P0',inputs:{level:null}}]);await done;
      const after=actual.diagnostics.snapshot();
      return {different,maximum,labelPixels,turnedLabelDifferences,backend:actual.diagnostics.stats.backend,
        visibleBefore:before.objects[0].elements.map(x=>x.visible),
        visibleAfter:after.objects[0].elements.map(x=>x.visible)};
    } finally {
      actual.dispose();expected.dispose();hosts.forEach(h=>h.remove());
    }
  });
  assert.ok(result.different<=20,JSON.stringify(result));
  assert.ok(result.labelPixels > 100 && result.turnedLabelDifferences <= result.labelPixels * .02, JSON.stringify(result));
  assert.deepEqual(result.visibleBefore,[true,true,true]);
  assert.deepEqual(result.visibleAfter,[true,false,true]);
  return result;
}

export async function verifySchemaPublishedHit(page) {
  await page.evaluate(async()=>{
    const {createDiagnosticViewer}=await import('/src/diagnostics.mjs');
    const host=document.createElement('div');host.id='schema-hit';
    host.style.cssText='position:fixed;left:0;top:0;width:300px;height:150px;z-index:50000';document.body.append(host);
    const doc={schemaVersion:1,structure:[
      {kind:'object',id:'P',placement:{x:20,y:30},bounds:{width:20,height:20}},
      {kind:'object',id:'U',placement:null,bounds:{width:20,height:20}},
      {kind:'object',id:'B',placement:{x:180,y:30},bounds:{width:20,height:20}},
      {kind:'object',id:'mirror',placement:{x:160,y:80,scaleX:-1},bounds:{width:20,height:20}},
      {kind:'object',id:'turn',placement:{x:160,y:140,angle:180},bounds:{width:20,height:20}},
      {kind:'connection',id:'missing',links:[{source:'P',target:'U'},{source:'U',target:'B'}]},
    ],appearance:{definitions:{p:{elements:[
      {id:'body',kind:'rect',fill:'#2563eb'},
      {id:'name',kind:'text',text:'123',fill:'#1f2937',font:{size:'contain'},orientation:'readable',extendHitArea:true,
        frame:{x:50,width:40,height:20,heightFraction:1}},
    ]}},layoutView:{scene:[{ref:'P',definition:'p'},{ref:'B',definition:'p'},
      {ref:'mirror',definition:'p'},{ref:'turn',definition:'p'},
      {ref:'missing',definition:{kind:'line',width:8,color:'#ff0000',cap:'round',join:'round'}}]}}};
    const picks=[];
    const viewer=createDiagnosticViewer(host,{document:doc,backend:window.patchmapBackend,pixelRatio:1,capture:true,
      initialCamera:{pan:{x:0,y:0},zoom:1}});
    viewer.on('click', e=>picks.push(e.objectId));
    await viewer.ready;
    viewer.objects.updateMany([{objectId:'missing',inputs:{label:'Connection status'}}]);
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
    const result=await page.evaluate(()=>({picks:window.schemaHit.picks,pixel:window.schemaHit.pixel,
      query:window.schemaHit.viewer.structure.get('P').bounds.width,
      unplaced:window.schemaHit.viewer.structure.get('U').placement,
      relationLabel:window.schemaHit.viewer.diagnostics.core.values('missing').label}));
    assert.deepEqual(result.picks,['P',null,'mirror',null,'turn',null]);
    assert.ok(result.pixel[0]!==255 || result.pixel[1]!==0,'Unplaced path must not bridge endpoints');
    assert.equal(result.query,20);assert.equal(result.unplaced,null);
    assert.equal(result.relationLabel,'Connection status');
    return result;
  } finally {
    await page.evaluate(()=>{window.schemaHit.viewer.dispose();window.schemaHit.host.remove();delete window.schemaHit;});
  }
}

export async function verifySchemaImageReflection(page) {
  const result=await page.evaluate(async()=>{
    const {createDiagnosticViewer}=await import('/src/diagnostics.mjs');
    const host=document.createElement('div');host.style.cssText='position:fixed;left:0;top:0;width:620px;height:380px';document.body.append(host);
    const source='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><path fill="#ff0000" d="M0 0h30v60H0z"/><path fill="#0000ff" d="M30 0h30v60H30z"/></svg>');
    const poses=[
      {x:110,y:110,angle:45,scaleX:-1,scaleY:1,orientation:'follow'},
      {x:220,y:110,angle:135,scaleX:1,scaleY:-1,orientation:'follow'},
      {x:350,y:110,angle:135,scaleX:-1,scaleY:1,orientation:'readable'},
      {x:480,y:230,angle:45,scaleX:1,scaleY:-1,orientation:'readable'},
    ];
    const doc={schemaVersion:1,structure:poses.map(({orientation,...placement},i)=>({kind:'object',id:'image'+i,placement,bounds:{width:60,height:60}})),
      appearance:{assets:{icon:{source}},definitions:{},layoutView:{scene:poses.map(({orientation},i)=>({ref:'image'+i,
        definition:{elements:[{id:'icon',kind:'image',asset:'icon',orientation}]}}))}}};
    const viewer=createDiagnosticViewer(host,{document:doc,backend:window.patchmapBackend,capture:true,pixelRatio:1,
      initialCamera:{pan:{x:0,y:0},zoom:1}});
    try {
      await viewer.ready;
      const deadline=Date.now()+10000;
      while(!viewer.diagnostics.snapshot().assets.every(a=>a.ready)) {
        if(Date.now()>deadline)throw new Error('image reflection load timeout');
        await new Promise(resolve=>requestAnimationFrame(resolve));
      }
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const canvas=document.createElement('canvas');canvas.width=620;canvas.height=380;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(viewer.diagnostics.frameCanvas,0,0);
      return poses.map(p=>{
        const a=p.angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
        const center={x:p.x+30*p.scaleX*c-30*p.scaleY*s,y:p.y+30*p.scaleX*s+30*p.scaleY*c};
        let angle=a, sx=p.scaleX,sy=p.scaleY;
        if(p.orientation==='readable') {angle=a+(c<0?Math.PI:0);sx=sy=1;}
        const colorAt=offset=>{
          const x=Math.round(center.x+offset*sx*Math.cos(angle));
          const y=Math.round(center.y+offset*sx*Math.sin(angle));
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
