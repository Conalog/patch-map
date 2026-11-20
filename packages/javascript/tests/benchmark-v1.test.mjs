import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {createDocumentCore} from '../src/core.mjs';
import {decodeBenchmarkInputs,duplicateScene,prepareBenchmarkScene} from '../tools/benchmark-scene.mjs';
import {convertKuchinashiV1} from '../tools/kuchinashi-v1.mjs';
import {adaptV1ToAlpha} from '../examples/benchmark-alpha.mjs';

function storedFixture() {
  return {document:{schemaVersion:1,structure:[
    {kind:'grid',id:'G',rows:2,columns:3,filledCells:[[0,0],[1,2]],placement:{x:10,y:20},cellBounds:{width:40,height:80},gap:{x:4,y:4}},
    {kind:'object',id:'I',placement:null},
    {kind:'connection',id:'S',links:[{source:'G.0.0',target:'G.1.2'}]},
    {kind:'hierarchy',id:'H',source:'I',target:'S'},
  ],appearance:{assets:{},definitions:{panel:{elements:[{id:'body',kind:'rect',fill:'#fff'},{id:'bar',kind:'rect',tint:'#123456',frame:{heightFraction:{input:'level'}}}]}},
    layoutView:{scene:[{ref:'G',definition:'panel'},{ref:'S',definition:{kind:'line',color:'#111',width:2}}]},
    treeView:{direction:'left-to-right',defaultNode:{definition:'panel',size:{width:80,height:40}},roots:['I'],nodes:[{ref:'S'}]}}},
    initial:[{objectId:'G.0.0',inputs:{level:1,barVisible:false}},{objectId:'G.1.2',inputs:{level:1,barVisible:false}}]};
}

test('stored benchmark retains sparse row order, runtime updates, text definition sharing and original document',()=>{
  const fixture=storedFixture();
  const original=structuredClone(fixture);
  const doubled=duplicateScene(fixture);
  assert.deepEqual(fixture,original);
  const data=prepareBenchmarkScene(doubled,'mixed');
  assert.deepEqual(data.panelIds,['G.0.0','G.1.2','copy2/G.0.0','copy2/G.1.2']);
  assert.equal(doubled.document.appearance.definitions.panel.elements.filter(el=>el.id==='benchmark-text').length,1);
  assert.deepEqual(data.initial.map(x=>x.objectId),data.panelIds);
  const updates=decodeBenchmarkInputs(new Uint16Array([3,725,0,0]),data);
  assert.deepEqual(updates,[{objectId:'copy2/G.1.2',inputs:{level:.725,valueText:'725 W'}},{objectId:'G.0.0',inputs:{level:0,valueText:'0 W'}}]);
  const core=createDocumentCore(doubled.document);
  assert.ok(core.object('copy2/G.1.2').x>core.object('G.1.2').x);
  assert.deepEqual(core.structure.connection('copy2/S').links,[{source:'copy2/G.0.0',target:'copy2/G.1.2'}]);
  assert.deepEqual(core.structure.hierarchy('copy2/H'),{id:'copy2/H',source:'copy2/I',target:'copy2/S'});
  assert.deepEqual(doubled.document.appearance.treeView.roots,['I','copy2/I']);
  assert.equal(doubled.document.appearance.treeView.nodes[1].ref,'copy2/S');
  core.objects.updateMany(data.initial);
  core.objects.updateMany(updates);
  assert.equal(core.values('copy2/G.1.2').level,.725);
  core.dispose();
});

test('benchmark helpers reject the removed PoC fixture and fill external inputs for every occupied cell', () => {
  assert.throws(() => duplicateScene({structure:{grids:[]},appearance:{scene:[]},initial:[]}), /storage v1/);
  assert.throws(() => prepareBenchmarkScene({structure:{grids:[]},appearance:{scene:[]},initial:[]},'bar'), /storage v1/);
  const fixture=storedFixture();
  fixture.initial=[];
  const data=prepareBenchmarkScene(fixture,'text');
  assert.deepEqual(data.initial,[
    {objectId:'G.0.0',inputs:{level:.5,barVisible:false,valueText:'500 W'}},
    {objectId:'G.1.2',inputs:{level:.5,barVisible:false,valueText:'500 W'}},
  ]);
});

test('published alpha comparison adapts the same v1 occupancy, style, IDs and doubled references', () => {
  for (const factor of [1,2]) {
    const fixture=factor===2 ? duplicateScene(storedFixture()) : storedFixture();
    const data=prepareBenchmarkScene(fixture,'mixed',{fitPanelLabels:true});
    const {records,heights}=adaptV1ToAlpha(fixture,data,200);
    const grid=records.find(row=>row.id==='G');
    assert.deepEqual(grid.cells,[[1,0,0],[0,0,1]]);
    assert.deepEqual([...heights.keys()],data.panelIds);
    assert.equal(grid.item.components.find(row=>row.type==='bar').tint,'#123456');
    assert.equal(grid.item.components.find(row=>row.type==='text').text,'500\nW');
    assert.deepEqual(records.find(row=>row.id==='S').style,{color:'#111',width:2,cap:undefined,join:undefined});
    if(factor===2) assert.deepEqual(records.find(row=>row.id==='copy2/S').links,
      [{source:'copy2/G.0.0',target:'copy2/G.1.2'}]);
  }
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
      const {records,heights}=adaptV1ToAlpha(stored,data,200);
      assert.deepEqual([...heights.keys()],data.panelIds);
      for(const grid of source.filter(row=>row.type==='grid')) {
        for(let r=0;r<grid.cells.length;r++) for(let c=0;c<grid.cells[r].length;c++) if(grid.cells[r][c]===1) {
          const id=`${grid.id}.${r}.${c}`,object=core.object(id);
          assert.equal(object.x,grid.attrs.x+c*(grid.item.size.width+grid.gap.x));
          assert.equal(object.y,grid.attrs.y+r*(grid.item.size.height+grid.gap.y));
          assert.equal(object.width,grid.item.size.width);
          assert.equal(object.height,grid.item.size.height);
          assert.deepEqual(data.initial.find(row=>row.objectId===id).inputs,{level:.5,barVisible:true,valueText:'500 W'});
        }
      }
      for(const {id,links,style} of source.filter(row=>row.type==='relations')) {
        assert.deepEqual(core.structure.connection(id).links,links);
        assert.deepEqual(records.find(row=>row.id===id).style,style);
      }
      core.dispose();
    }
  });
}
