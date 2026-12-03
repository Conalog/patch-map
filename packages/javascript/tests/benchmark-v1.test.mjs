import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {createDocumentCore} from '../src/core.mjs';
import {decodeBenchmarkInputs,duplicateScene,initializeBenchmarkScene,prepareBenchmarkScene} from '../tools/benchmark-scene.mjs';
import {convertKuchinashiV1} from '../tools/kuchinashi-v1.mjs';
import {adaptV1ToAlpha} from '../examples/benchmark-alpha.mjs';
import {layout} from '../src/element-geometry.mjs';
import {preparePanelStates} from '../tools/benchmark-panel-states.mjs';

function storedFixture() {
  return {document:{structure:[
    {kind:'grid',id:'G',rows:2,columns:3,filledCells:[[0,0],[1,2]],placement:{x:10,y:20},cellBounds:{width:40,height:80},gap:{x:4,y:4}},
    {kind:'object',id:'I',placement:null},
    {kind:'connection',id:'S',links:[{source:'G.0.0',target:'G.1.2'}]},
    {kind:'hierarchy',id:'H',source:'I',target:'S'},
  ],appearance:{assets:{},definitions:{panel:{elements:[{id:'body',kind:'rect',fill:'#fff'},{id:'bar',kind:'rect',fill:'#123456',frame:{heightFraction:0}}]}},
    layoutView:{scene:[{ref:'G',definition:'panel'},{ref:'S',kind:'line', color:'#111', width:2}]},
    treeView:{direction:'left-to-right',defaultNode:{definition:'panel',size:{width:80,height:40}},roots:['I'],nodes:[{ref:'S'}]}}},
    initial:[{objectId:'G.0.0',elements:{update: [{id:'bar',frame:{heightFraction:1},visible:false}]}},{objectId:'G.1.2',elements:{update: [{id:'bar',frame:{heightFraction:1},visible:false}]}}]};
}

test('monitor workload replaces inline grid elements with its shared state definition',()=>{
  const fixture=storedFixture();
  const entry=fixture.document.appearance.layoutView.scene[0];
  entry.elements=structuredClone(fixture.document.appearance.definitions.panel.elements);
  delete entry.definition;
  const data=preparePanelStates(fixture,'states');
  assert.equal(entry.definition,'monitor-panel');
  assert.equal(Object.hasOwn(entry,'elements'),false);
  const core=createDocumentCore(fixture.document);
  try {core.objects.updateMany(data.initial);assert.ok(core.elementValues('G.0.0').value);}
  finally {core.dispose();}
});

test('monitor workload finds the canonical bar without changing paint order',()=>{
  const {document,initial}=convertKuchinashiV1([{
    id:'G',type:'grid',cells:[[1]],item:{size:{width:40,height:80},components:[
      {id:'surface',type:'background',attrs:{zIndex:2},source:{fill:'#ff0000'}},
      {id:'authored-bar',type:'bar',attrs:{zIndex:1},size:{width:20,height:30},source:{fill:'#00ff00'}},
    ]},
  }]);
  const data=preparePanelStates({document,initial},'states');
  const [bar,body,status]=document.appearance.definitions['monitor-panel'].elements;
  assert.deepEqual([bar.id,bar.fill,body.id,body.fill],['bar','#00ff00','body','#ff0000']);
  const {heightFraction, ...barFrame}=bar.frame;
  assert.equal(heightFraction,1);
  assert.deepEqual(status.frame,barFrame);
  const core=createDocumentCore(document);
  try {
    core.objects.updateMany(data.initial);
    assert.equal(core.elementValues('G.0.0').bar.frame.height,30);
  } finally {core.dispose();}
});

test('stored benchmark retains sparse row order, runtime updates, text definition sharing and original document',()=>{
  const fixture=storedFixture();
  fixture.document.structure.push({id:'guide', kind:'polyline', points:[[-500,0],[500,8]]});
  fixture.document.appearance.layoutView.scene.push({ref:'guide', kind:'line', width:1});
  const original=structuredClone(fixture);
  const doubled=duplicateScene(fixture);
  assert.deepEqual(fixture,original);
  const data=prepareBenchmarkScene(doubled,'mixed');
  assert.deepEqual(data.panelIds,['G.0.0','G.1.2','copy2/G.0.0','copy2/G.1.2']);
  assert.equal(doubled.document.appearance.definitions.panel.elements.filter(el=>el.id==='benchmark-text').length,1);
  assert.deepEqual(data.initial.map(x=>x.objectId),data.panelIds);
  const updates=decodeBenchmarkInputs(new Uint16Array([3,725,0,0]),data);
  assert.deepEqual(updates,[
    {objectId:'copy2/G.1.2',elements:{update: [{id:'bar',frame:{heightFraction:.725}},{id:'benchmark-text',text:'725 W'}]}},
    {objectId:'G.0.0',elements:{update: [{id:'bar',frame:{heightFraction:0}},{id:'benchmark-text',text:'0 W'}]}},
  ]);
  const core=createDocumentCore(doubled.document);
  assert.ok(core.object('copy2/G.1.2').x>core.object('G.1.2').x);
  assert.deepEqual(core.structure.get('copy2/S').links,[{source:'copy2/G.0.0',target:'copy2/G.1.2'}]);
  assert.deepEqual(core.structure.get('copy2/H'),{kind:'hierarchy',id:'copy2/H',source:'copy2/I',target:'copy2/S'});
  assert.deepEqual(core.structure.get('copy2/guide').points, [[900,0],[1900,8]]);
  assert.equal(core.objects.get('copy2/guide').appearance.style.width,1);
  assert.deepEqual(doubled.document.appearance.treeView.roots,['I','copy2/I']);
  assert.equal(doubled.document.appearance.treeView.nodes[1].ref,'copy2/S');
  core.objects.updateMany(data.initial);
  core.objects.updateMany(updates);
  assert.equal(core.elementValues('copy2/G.1.2').bar.frame.heightFraction,.725);
  core.dispose();
});

test('benchmark helpers reject the removed PoC fixture and fill external inputs for every occupied cell', () => {
  assert.throws(() => duplicateScene({structure:{grids:[]},appearance:{scene:[]},initial:[]}), /storage v1/);
  assert.throws(() => prepareBenchmarkScene({structure:{grids:[]},appearance:{scene:[]},initial:[]},'bar'), /storage v1/);
  const fixture=storedFixture();
  fixture.initial=[];
  const data=prepareBenchmarkScene(fixture,'text');
  assert.deepEqual(data.initial,[
    {objectId:'G.0.0',elements:{update: [{id:'bar',visible:false,frame:{heightFraction:.5}}]}},
    {objectId:'G.1.2',elements:{update: [{id:'bar',visible:false,frame:{heightFraction:.5}}]}},
  ]);
});

test('benchmark startup applies external patches once before normalizing workload fields', () => {
  for (const color of ['#ff0000','#00ff00']) for (const mode of ['bar','text']) {
    const fixture=storedFixture();
    fixture.initial=[{objectId:'G.0.0',elements:{
      add:[{id:'external',kind:'rect',fill:color}],
      update:[{id:'bar',fill:color,visible:false,frame:{heightFraction:.8}}],
    }}];
    const original=structuredClone(fixture.initial);
    const data=prepareBenchmarkScene(fixture,mode);
    const core=createDocumentCore(fixture.document);
    try {
      initializeBenchmarkScene(core,fixture,data);
      const {bar,external}=core.elementValues('G.0.0');
      assert.equal(external.fill,color);
      assert.equal(bar.fill,color);
      assert.equal(bar.visible,mode==='bar');
      assert.equal(bar.frame.heightFraction,.5);
      assert.deepEqual(fixture.initial,original);
      assert.equal(core.elementValues('G.1.2').bar.fill,'#123456');
    } finally {core.dispose();}
  }
  const fixture=storedFixture();
  fixture.initial=[{objectId:'missing',visible:false}];
  const data=prepareBenchmarkScene(fixture,'bar');
  const core=createDocumentCore(fixture.document);
  try {assert.throws(()=>initializeBenchmarkScene(core,fixture,data),/UNKNOWN_OBJECT/);}
  finally {core.dispose();}
});

test('published alpha comparison adapts the same v1 occupancy, style, IDs and doubled references', () => {
  for (const factor of [1,2]) {
    const fixture=factor===2 ? duplicateScene(storedFixture()) : storedFixture();
    const data=prepareBenchmarkScene(fixture,'mixed',{fitPanelLabels:true});
    const {records,heights}=adaptV1ToAlpha(fixture,data);
    const grid=records.find(row=>row.id==='G');
    assert.deepEqual(grid.cells,[[1,0,0],[0,0,1]]);
    assert.deepEqual([...heights.keys()],data.panelIds);
    assert.equal(grid.item.components.find(row=>row.type==='bar').source.fill,'#123456');
    assert.equal(grid.item.components.find(row=>row.type==='text').text,'500\nW');
    const label=fixture.document.appearance.definitions.panel.elements.find(row=>row.id==='benchmark-text');
    assert.deepEqual(label.font,{size:{min:6,max:48}});
    assert.equal(Object.hasOwn(label,'fit'),false);
    assert.deepEqual(records.find(row=>row.id==='S').style,{color:'#111',width:2,cap:undefined,join:undefined});
    if(factor===2) assert.deepEqual(records.find(row=>row.id==='copy2/S').links,
      [{source:'copy2/G.0.0',target:'copy2/G.1.2'}]);
  }
});

// Alpha sizes against item padding; margins position the named edge only.
function alphaRectangle(item, component, height) {
  const raw = item.padding ?? 0;
  const padding = typeof raw === 'number' ? {top:raw,right:raw,bottom:raw,left:raw} : raw;
  const reference = {x:padding.left ?? 0,y:padding.top ?? 0,
    width:Math.max(0,item.size.width-(padding.left ?? 0)-(padding.right ?? 0)),
    height:Math.max(0,item.size.height-(padding.top ?? 0)-(padding.bottom ?? 0))};
  const dimension = (value,total) => typeof value === 'string' ? parseFloat(value)*total/100 : value;
  const width = dimension(component.size.width,reference.width);
  height ??= dimension(component.size.height,reference.height);
  const margin = component.margin ?? {};
  const placement=component.placement;
  const x=placement==='none' ? 0 : placement.includes('left') ? reference.x+(margin.left ?? 0) :
    placement.includes('right') ? reference.x+reference.width-width-(margin.right ?? 0) : reference.x+(reference.width-width)/2;
  const y=placement==='none' ? 0 : reference.y+(placement.includes('top') ? (margin.top ?? 0) : placement.includes('bottom')
    ? reference.height-height-(margin.bottom ?? 0) : (reference.height-height)/2);
  return {x:x+(component.attrs?.x ?? 0),y:y+(component.attrs?.y ?? 0),width,height};
}

test('alpha comparison exactly projects canonical inset at every bar level',()=>{
  const source=[{id:'G',type:'grid',attrs:{x:0,y:0},cells:[[1]],gap:{x:0,y:0},
    item:{size:{width:40,height:80},padding:2,components:[
      {id:'body',type:'background',source:{fill:'#ffffff'}},
      {id:'bar',type:'bar',size:{width:{unit:'%',value:100},height:{unit:'%',value:90}},
        placement:'bottom',margin:{bottom:3},source:{fill:'#ffffff'}},
    ]}}];
  const converted=convertKuchinashiV1(source);
  const canonical={document:converted.document,initial:converted.initial};
  const different=structuredClone(canonical);
  different.document.appearance.assets.icon={source:'icon.svg'};
  different.document.appearance.definitions.G.elements.push({id:'icon',kind:'image',asset:'icon',
    orientation:'readable',frame:{inset:{x:-1,y:8,top:-2,right:5},width:'50%',height:12,anchor:'top',x:3,y:7}});
  const anchored=['top','center','bottom','left','right','left-top','left-bottom','right-top','right-bottom','none'].map(anchor=>{
    const fixture=structuredClone(different);
    fixture.document.appearance.definitions.G.elements[1].frame.anchor=anchor;
    fixture.document.appearance.definitions.G.elements[2].frame.anchor=anchor;
    return fixture;
  });
  for(const fixture of [canonical,...anchored]) {
    const original=JSON.stringify(fixture);
    const data=prepareBenchmarkScene(fixture,'bar');
    const {records,heights}=adaptV1ToAlpha(fixture,data);
    const item=records[0].item;
    const elements=fixture.document.appearance.definitions.G.elements;
    for(const component of item.components.filter(row=>row.type==='bar'||row.type==='icon')) {
      const frame=elements.find(element=>element.id===component.id).frame;
      for(const level of component.type==='bar' ? [0,.4,1] : [1]) {
        const actual=alphaRectangle(item,component,component.type==='bar' ? heights.get('G.0.0')*level : undefined);
        const resolvedFrame=component.type==='bar' ? {...frame,heightFraction:level}
          : {...frame,inset:{top:-2,right:5,bottom:8,left:-1}};
        const expected=layout(resolvedFrame,item.size);
        for(const key of ['x','y','width','height']) assert.ok(Math.abs(actual[key]-expected[key])<1e-10,`${component.id}.${key}: ${actual[key]} != ${expected[key]}`);
      }
    }
    assert.equal(JSON.stringify(fixture),original);
  }
  const {records,heights}=adaptV1ToAlpha(canonical,prepareBenchmarkScene(canonical,'bar'));
  assert.equal(heights.get('G.0.0'),68.4);
  const rectangle=alphaRectangle(records[0].item,records[0].item.components[1]);
  assert.deepEqual({x:rectangle.x,width:rectangle.width,height:rectangle.height},{x:2,width:36,height:68.4});
  assert.ok(Math.abs(rectangle.y-6.6)<1e-10);
});

test('alpha comparison uses glyph fit alignment independently of the text frame anchor',()=>{
  const alignments=[['left-top',0,0],['top',.5,0],['right-top',1,0],['left',0,.5],
    ['center',.5,.5],['right',1,.5],['left-bottom',0,1],['bottom',.5,1],['right-bottom',1,1],[undefined,.5,.5]];
  for(const [align,alignX,alignY] of alignments) {
    const fixture=storedFixture();
    fixture.document.structure[0].cellBounds={width:100,height:80};
    fixture.document.appearance.definitions.panel.elements.push({id:'text',kind:'text',text:'Name',font:{size:{min:6,max:48}},align,
      frame:{inset:{left:10,right:20,top:5,bottom:15},width:'60%',height:'50%',anchor:'bottom',x:4,y:-2}});
    const {records}=adaptV1ToAlpha(fixture,{usesBar:true,usesText:true,formatText:String});
    const item=records[0].item;
    const component=item.components.find(row=>row.id==='text');
    assert.equal(component.placement,align ?? 'center');
    // The native font may occupy less than its fit box. Anchor that measured
    // glyph rectangle inside the v1 box, rather than anchoring the box twice.
    const glyphs=alphaRectangle(item,{...component,size:{width:18,height:8}});
    assert.deepEqual(glyphs,{x:28+(42-18)*alignX,y:33+(30-8)*alignY,width:18,height:8});
    assert.equal(item.size.width-component.margin.left-component.margin.right,42);
    assert.equal(item.size.height-component.margin.top-component.margin.bottom,30);
  }
});

test('alpha reverse maps v1 default font and explicit text policies',()=>{
  for(const [font,wrap,overflow,expected] of [
    [undefined,undefined,undefined,{fontSize:14,wordWrap:false,overflow:'hidden'}],
    [{size:{min:6,max:48}},'none','clip',{autoFont:{min:6,max:48},wordWrap:false,overflow:'hidden'}],
    [{size:9},'word','ellipsis',{fontSize:9,wordWrap:true,breakWords:false,overflow:'ellipsis'}],
    [{size:{min:8.2,max:14.8}},'word','clip',{autoFont:{min:9,max:14},wordWrap:true,breakWords:false,overflow:'hidden'}],
    [{size:{min:8.2,max:8.8}},'none','ellipsis',{fontSize:8.8,wordWrap:false,overflow:'ellipsis'}],
  ]) {
    const fixture=storedFixture();
    fixture.document.appearance.definitions.panel.elements.push({id:'text',kind:'text',text:'Name',
      font,wrap,overflow});
    const {records}=adaptV1ToAlpha(fixture,{usesBar:true,usesText:true,formatText:String});
    const {style}=records[0].item.components.find(row=>row.id==='text');
    assert.deepEqual(style,{fontFamily:'FiraCode',fontWeight:600,align:'center',...expected});
  }
  const fixture=storedFixture();
  prepareBenchmarkScene(fixture,'mixed');
  const label=fixture.document.appearance.definitions.panel.elements.find(row=>row.id==='benchmark-text');
  assert.equal(label.font,undefined);
  assert.equal(label.fit,undefined);
});

test('alpha comparison retains partial static rectangle bounds and authored paint attributes',()=>{
  const fixture=storedFixture();
  const body=fixture.document.appearance.definitions.panel.elements[0];
  Object.assign(body,{radius:3,alpha:.5,border:{width:2,color:'#111'},frame:{inset:4,width:'50%',height:20,anchor:'bottom',x:2,y:-3}});
  fixture.document.appearance.layoutView.scene[1].alpha = .25;
  const {records}=adaptV1ToAlpha(fixture,{usesBar:true,usesText:false,formatText:String});
  const item=records[0].item;
  const component=item.components.find(row=>row.id==='body');
  assert.equal(component.type,'background');
  assert.equal(component.attrs.alpha,.5);
  assert.equal(records.find(row=>row.id==='S').style.alpha,.25);
  assert.deepEqual({x:component.attrs.x,y:component.attrs.y,width:item.size.width*component.attrs.scaleX,
    height:item.size.height*component.attrs.scaleY},{x:14,y:53,width:16,height:20});
  assert.deepEqual(component.source,{type:'rect',fill:'#fff',radius:3,borderWidth:2,borderColor:'#111'});
});

test('CLI rejects custom input without matching external inputs and rejects the PoC document before opening a browser', async () => {
  const run=promisify(execFile);
  const runner=fileURLToPath(new URL('../tools/benchmark-viewer.mjs',import.meta.url));
  await assert.rejects(run(process.execPath,[runner,'--input','custom.json']),/custom --input requires --initial/);
  const directory=await mkdtemp(path.join(tmpdir(),'patchmap-benchmark-'));
  try {
    const input=path.join(directory,'old.json'),initial=path.join(directory,'initial.json');
    await writeFile(input,JSON.stringify({structure:{grids:[]},appearance:{scene:[]},initial:[]}));
    await writeFile(initial,'[]');
    await assert.rejects(run(process.execPath,[runner,'--input',input,'--initial',initial]),/requires a storage v1 document/);
  } finally { await rm(directory,{recursive:true,force:true}); }
});

if (process.env.PATCHMAP_KUCHINASHI_SOURCE) {
  test('real v1 benchmark factors preserve operational panels, positions, styles, links and initial values',async()=>{
    const load=async name=>JSON.parse(await readFile(name,'utf8'));
    const [source,manifest]=await Promise.all([load(process.env.PATCHMAP_KUCHINASHI_SOURCE),load('artifacts/kuchinashi/manifest-v1.json')]);
    const result=convertKuchinashiV1(source,{colors:manifest.palette,images:Object.fromEntries(manifest.assets.map(x=>[x.url,x.file]))});
    const fixture={document:result.document,initial:result.initial};
    const expectedIds=source.filter(row=>row.type==='grid').flatMap(grid=>grid.cells.flatMap((row,r)=>row.flatMap((cell,c)=>cell===1 ? [`${grid.id}.${r}.${c}`]:[])));
    for(const factor of [1,2]) {
      const stored=factor===1 ? structuredClone(fixture):duplicateScene(fixture);
      const data=prepareBenchmarkScene(stored,'mixed');
      assert.deepEqual(data.panelIds,factor===1 ? expectedIds:[...expectedIds,...expectedIds.map(id=>'copy2/'+id)]);
      const core=createDocumentCore(stored.document);
      try {
        assert.deepEqual(data.initial.map(change => change.objectId),data.panelIds);
        core.objects.updateMany(data.initial);
        for (const id of data.panelIds) {
          const {bar} = core.elementValues(id);
          assert.equal(bar.kind,'rect',id);
          assert.equal(bar.visible,true,id);
          assert.equal(bar.frame.heightFraction,.5,id);
        }
        const {records,heights}=adaptV1ToAlpha(stored,data);
        assert.deepEqual([...heights.keys()],data.panelIds);
        for(const grid of source.filter(row=>row.type==='grid')) {
          for(let r=0;r<grid.cells.length;r++) for(let c=0;c<grid.cells[r].length;c++) if(grid.cells[r][c]===1) {
            const id=`${grid.id}.${r}.${c}`,object=core.object(id);
            assert.equal(object.x,grid.attrs.x+c*(grid.item.size.width+grid.gap.x));
            assert.equal(object.y,grid.attrs.y+r*(grid.item.size.height+grid.gap.y));
            assert.equal(object.width,grid.item.size.width);
            assert.equal(object.height,grid.item.size.height);
          }
        }
        for(const {id,links,style} of source.filter(row=>row.type==='relations')) {
          assert.deepEqual(core.structure.get(id).links,links);
          assert.deepEqual(records.find(row=>row.id===id).style,style);
        }
      } finally { core.dispose(); }
    }
  });
}
