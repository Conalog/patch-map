import test from 'node:test';
import assert from 'node:assert/strict';
import {applyAuthoredPatch} from '../src/editor-patch.mjs';

function stub({rows = [], layers = [], definitions = {}, cells = {}} = {}) {
  const maps = {row:new Map(rows.map(row => [row.id, row])), layer:new Map(layers.map(layer => [layer.ref, layer])),
    definition:new Map(Object.entries(definitions))};
  const calls = [];
  const draft = {get:(at, key) => maps[at].get(key), set:(at, key, value) => { calls.push([at,key]); maps[at].set(key,value); }, cell:id => cells[id]};
  return {draft, maps, calls};
}
const object = {id:'p', kind:'object', placement:{x:3,y:4}, bounds:{width:20,height:30}};
const body = {id:'body',kind:'rect',fill:{token:'primary'},frame:{inset:2}};
const text = {id:'text',kind:'text',text:'before',font:{size:12,weight:600}};

test('edits only stored local geometry and optional structure fields', () => {
  const {draft,maps} = stub({rows:[object]});
  applyAuthoredPatch(draft,'p',{label:'Tile',attributes:{model:'a'},placement:{angle:90},bounds:{width:null}});
  assert.deepEqual(maps.row.get('p'), {...object,label:'Tile',attributes:{model:'a'},placement:{x:3,y:4,angle:90},bounds:{height:30}});
  applyAuthoredPatch(draft,'p',{label:null,attributes:null,bounds:null});
  assert.equal(Object.hasOwn(maps.row.get('p'),'bounds'),false);
  assert.deepEqual(object.bounds,{width:20,height:30});
});

test('shared element updates preserve tokens, definitions and unrelated policies', () => {
  const layer = {ref:'p',definition:'tile',overrides:{elements:[{id:'text',font:{weight:700}}]}};
  const {draft,maps} = stub({rows:[object],layers:[layer],definitions:{tile:{elements:[body,text],visible:false,interactive:false}}});
  const input = {elements:{update:[{id:'body',fill:{token:'secondary'}},{id:'text',font:{weight:null,size:16}},{id:'text',text:'after'}]}};
  applyAuthoredPatch(draft,'p',input);
  assert.deepEqual(maps.layer.get('p'), {ref:'p',definition:'tile',overrides:{elements:[{id:'text',font:{size:16},text:'after'},{id:'body',fill:{token:'secondary'}}]}});
  input.elements.update[0].fill.token = 'mutated';
  assert.equal(maps.layer.get('p').overrides.elements[1].fill.token,'secondary');
  assert.equal(layer.overrides.elements[0].font.weight,700);
});

test('inline partial updates delete fields and expand inset axes before merging', () => {
  const {draft,maps} = stub({rows:[object],layers:[{ref:'p',elements:[body,text]}]});
  applyAuthoredPatch(draft,'p',{elements:{update:[{id:'body',frame:{inset:{x:null,top:7}},fill:null},{id:'text',font:{weight:null},text:''}]}});
  assert.deepEqual(maps.layer.get('p').elements,[{id:'body',kind:'rect',frame:{inset:{top:7,bottom:2}}},{id:'text',kind:'text',text:'',font:{size:12}}]);
});

test('membership changes inline only owner, retaining inherited flags and tokens', () => {
  const base = {elements:[body,text],visible:false,interactive:false};
  const {draft,maps} = stub({rows:[object],layers:[{ref:'p',definition:'tile'}],definitions:{tile:base}});
  applyAuthoredPatch(draft,'p',{elements:{add:[{id:'icon',kind:'image',asset:'registered'}],remove:['text'],move:[{id:'icon',before:'body'}]}});
  assert.deepEqual(maps.layer.get('p'),{ref:'p',elements:[{id:'icon',kind:'image',asset:'registered'},body],visible:false,interactive:false});
  assert.equal(maps.definition.get('tile'),base);
});

test('absent removal and a move preserving order do not inline a definition', () => {
  const {draft,maps} = stub({rows:[object],layers:[{ref:'p',definition:'tile'}],definitions:{tile:{elements:[body,text]}}});
  applyAuthoredPatch(draft,'p',{elements:{remove:['absent'],move:[{id:'body',before:'text'}]}});
  assert.deepEqual(maps.layer.get('p'),{ref:'p',definition:'tile'});
});

test('occupied cells edit common-grid exceptions and preserve the group lock', () => {
  const grid = {ref:'g',definition:'tile',interactive:false,visible:false};
  const {draft,maps} = stub({layers:[grid],definitions:{tile:{elements:[body,text]}},cells:{'g.0.2':{gridId:'g',row:0,column:2}}});
  applyAuthoredPatch(draft,'g.0.2',{elements:{update:[{id:'text',text:'cell'}]},interactive:true});
  assert.deepEqual(maps.layer.get('g'),{...grid,cellOverrides:[{cell:[0,2],interactive:true,overrides:{elements:[{id:'text',text:'cell'}]}}]});
  applyAuthoredPatch(draft,'g.0.2',{elements:{remove:['text']}});
  const exception = maps.layer.get('g').cellOverrides[0];
  assert.deepEqual(exception,{cell:[0,2],interactive:true,elements:[body]});
  assert.equal(Object.hasOwn(exception,'visible'),false);
});

test('children and independent cell bindings edit their original owner', () => {
  const cell = {gridId:'g',row:0,column:0};
  const children = [{ref:'g.0.0',elements:[text]}];
  const a = stub({layers:[{ref:'g',children}],cells:{'g.0.0':cell}});
  applyAuthoredPatch(a.draft,'g.0.0',{elements:{update:[{id:'text',text:'child'}]}});
  assert.equal(a.maps.layer.get('g').children[0].elements[0].text,'child');
  const b = stub({layers:[{ref:'g.0.0',elements:[text]}],cells:{'g.0.0':cell}});
  applyAuthoredPatch(b.draft,'g.0.0',{visible:false});
  assert.equal(b.maps.layer.get('g.0.0').visible,false);
});

test('grid edits preserve cells and only change group policies', () => {
  const grid = {id:'g',kind:'grid',placement:{x:0,y:0},cellBounds:{width:10,height:20},gap:{x:3,y:4},rows:1,columns:1};
  const {draft,maps} = stub({rows:[grid],layers:[{ref:'g',elements:[body],interactive:false,cellOverrides:[{cell:[0,0],interactive:false}]}]});
  applyAuthoredPatch(draft,'g',{cellBounds:{height:30},gap:{x:null},interactive:null});
  assert.deepEqual(maps.row.get('g').gap,{y:4});
  assert.deepEqual(maps.row.get('g').cellBounds,{width:10,height:30});
  assert.deepEqual(maps.layer.get('g').cellOverrides,[{cell:[0,0],interactive:false}]);
  assert.equal(Object.hasOwn(maps.layer.get('g'),'interactive'),false);
});

test('line styles stay in binding overrides and null restores inheritance', () => {
  const {draft,maps} = stub({rows:[{id:'w',kind:'polyline',points:[[0,0],[1,1]]}],layers:[{ref:'w',definition:'wire',overrides:{width:5}}],definitions:{wire:{kind:'line',color:{token:'wire'},width:2}}});
  applyAuthoredPatch(draft,'w',{style:{width:null,color:'#123456',cap:'round',join:'bevel',alpha:0.4},visible:false});
  assert.deepEqual(maps.layer.get('w'),{ref:'w',definition:'wire',overrides:{color:'#123456',cap:'round',join:'bevel',alpha:0.4},visible:false});
});

test('rejects unsupported kinds, runtime animation, conflicts and invalid moves', () => {
  const {draft} = stub({rows:[object,{id:'h',kind:'hierarchy',source:'p',target:'p'},{id:'u',kind:'object',placement:null}],layers:[{ref:'p',elements:[body,text]}]});
  for (const patch of [{animate:false},{placement:{x:null}},{elements:{update:[{id:'body',text:'bad'}]}},{elements:{update:[{id:'body',kind:'text'}]}},{elements:{update:[{id:'missing',alpha:0}]}},{elements:{add:[body],remove:['body']}},{elements:{move:[{id:'body',before:'text',after:'text'}]}},{elements:{move:[{id:'body',before:'body'}]}}])
    assert.throws(() => applyAuthoredPatch(draft,'p',patch));
  assert.throws(() => applyAuthoredPatch(draft,'h',{attributes:{}}));
  assert.throws(() => applyAuthoredPatch(draft,'u',{placement:{x:0}}));
  assert.throws(() => applyAuthoredPatch(draft,'missing',{}));
  assert.throws(() => applyAuthoredPatch(draft,'p',{attributes:{invalid:undefined}}));
});

test('null on an absent local cell override does not create a stored exception', () => {
  const {draft,calls,maps} = stub({layers:[{ref:'g',elements:[text]}],cells:{'g.0.0':{gridId:'g',row:0,column:0}}});
  applyAuthoredPatch(draft,'g.0.0',{visible:null,interactive:null,elements:{update:[{id:'text',fill:null}]}});
  assert.deepEqual(calls,[]);
  assert.equal(Object.hasOwn(maps.layer.get('g'),'cellOverrides'),false);
});

test('inlining a cell preserves common visibility, including replacement definitions', () => {
  const {draft,maps} = stub({layers:[{ref:'g',definition:'common',cellOverrides:[{cell:[0,0],definition:'replacement'}]}],definitions:{common:{elements:[text],visible:false},replacement:{elements:[body,text]}},cells:{'g.0.0':{gridId:'g',row:0,column:0}}});
  applyAuthoredPatch(draft,'g.0.0',{elements:{remove:['text']}});
  assert.deepEqual(maps.layer.get('g').cellOverrides[0],{cell:[0,0],elements:[body],visible:false});
});

test('empty element operations preserve explicit stored empty overrides', () => {
  for (const overrides of [{}, {elements:[]}]) {
    const {draft,maps,calls} = stub({rows:[object],layers:[{ref:'p',definition:'tile',overrides}],definitions:{tile:{elements:[text]}}});
    applyAuthoredPatch(draft,'p',{elements:{update:[{id:'text',fill:null}],remove:['absent']}});
    assert.deepEqual(maps.layer.get('p'),{ref:'p',definition:'tile',overrides});
    assert.deepEqual(calls,[]);
  }
});

test('rectangle border alignment can be authored and reset independently', () => {
  const {draft,maps} = stub({rows:[object],layers:[{ref:'p',elements:[{...body,border:{width:2}}]}]});
  const set = align => applyAuthoredPatch(draft,'p',{elements:{update:[{id:'body',border:{align}}]}});
  set('inside');
  assert.deepEqual(maps.layer.get('p').elements[0].border,{width:2,align:'inside'});
  set(null);
  assert.deepEqual(maps.layer.get('p').elements[0].border,{width:2});
});
