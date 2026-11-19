import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {createCore} from '../src/core.mjs';
import {decodeBenchmarkInputs,duplicateScene,prepareBenchmarkScene} from '../tools/benchmark-scene.mjs';
import {convertKuchinashiV1} from '../tools/kuchinashi-v1.mjs';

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
  const core=createCore(doubled.document);
  assert.ok(core.object('copy2/G.1.2').x>core.object('G.1.2').x);
  assert.deepEqual(core.structure.relation('copy2/S').links,[{source:'copy2/G.0.0',target:'copy2/G.1.2'}]);
  assert.deepEqual(core.structure.hierarchy('copy2/H'),{id:'copy2/H',source:'copy2/I',target:'copy2/S'});
  assert.deepEqual(doubled.document.appearance.treeView.roots,['I','copy2/I']);
  assert.equal(doubled.document.appearance.treeView.nodes[1].ref,'copy2/S');
  core.setInputs(data.initial);
  core.setInputs(updates);
  assert.equal(core.values('copy2/G.1.2').level,.725);
  core.dispose();
});

if (process.env.PATCHMAP_KUCHINASHI_SOURCE) {
  test('real stored and PoC benchmark factors use identical panels, inputs, positions and links',async()=>{
    const load=async name=>JSON.parse(await readFile(name,'utf8'));
    const [source,legacy,manifest]=await Promise.all([load(process.env.PATCHMAP_KUCHINASHI_SOURCE),load('artifacts/kuchinashi/full.json'),load('artifacts/kuchinashi/manifest.json')]);
    const result=convertKuchinashiV1(source,{colors:manifest.palette,images:Object.fromEntries(manifest.assets.map(x=>[x.url,x.file]))});
    const fixture={document:result.document,initial:result.initial};
    for(const factor of [1,2]) {
      const oldScene=factor===1 ? structuredClone(legacy):duplicateScene(legacy);
      const stored=factor===1 ? structuredClone(fixture):duplicateScene(fixture);
      const oldData=prepareBenchmarkScene(oldScene,'mixed');
      const newData=prepareBenchmarkScene(stored,'mixed');
      assert.deepEqual(newData.panelIds,oldData.panelIds);
      assert.deepEqual(newData.initial,oldData.initial);
      const oldCore=createCore(oldScene.structure,oldScene.appearance);
      const newCore=createCore(stored.document);
      for(const id of newData.panelIds) {
        const oldObject=oldCore.object(id),newObject=newCore.object(id);
        for(const key of ['x','y','angle','width','height']) assert.equal(newObject[key],oldObject[key],id+'.'+key);
      }
      for(const {id,links} of oldScene.structure.relations) assert.deepEqual(newCore.relation(id).links,links);
      oldCore.dispose();newCore.dispose();
    }
  });
}
