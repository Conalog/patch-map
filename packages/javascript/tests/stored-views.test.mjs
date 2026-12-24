import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createDocumentCore} from '../src/core.mjs';
import {createReader} from '@conalog/patch-map/headless';
import {preserveUndefinedOverrides} from '../src/snapshot-overrides.mjs';

test('grid lock masks all placed cells and preserves their individual hit behavior on export and unlock', () => {
  const elements = [{id:'tile', kind:'rect', fill:'#123456', border:{width:1, color:'#000000'}}];
  const document = {
    structure: ['compact', 'explicit'].map((id, i) => ({id, kind:'grid', placement:{x:0,y:i * 20},
      rows:1, columns:3, cellBounds:{width:10,height:10}})),
    appearance: {
      definitions: {tile:{elements}, locked:{elements, interactive:false}},
      layoutView:{scene: [
        {ref:'compact', definition:'tile', interactive:false, cellOverrides:[
          {cell:[0,0], interactive:true}, {cell:[0,1], definition:'locked'},
          {cell:[0,2], overrides:{elements:[{id:'tile', border:undefined}]}},
        ]},
        {ref:'explicit.0.2', elements},
        {ref:'explicit', interactive:false, children:[
          {ref:'explicit.0.0', elements, interactive:true}, {ref:'explicit.0.1', definition:'locked'},
        ]},
      ]},
    },
  };
  const flags = input => {
    const core = createDocumentCore(input);
    try {
      return document.structure.map(({id}) => [0, 1, 2].map(i => {
        const cell = id + '.0.' + i;
        assert.equal(core.visible(cell), true);
        return core.binding(cell).interactive;
      }));
    } finally { core.dispose(); }
  };
  assert.deepEqual(flags(document), [[false,false,false], [false,false,false]]);
  const snapshot = structuredClone(document);
  preserveUndefinedOverrides(snapshot);
  const restored = JSON.parse(JSON.stringify(snapshot));
  assert.deepEqual(flags(restored), [[false,false,false], [false,false,false]]);
  restored.appearance.layoutView.scene[0].interactive = true;
  restored.appearance.layoutView.scene[2].interactive = true;
  assert.deepEqual(flags(restored), [[true,false,true], [true,false,true]]);
});

test('view palettes override individual nested colors and preserve the effective colors on reset', () => {
  const token = token => ({token});
  const doc = {
    structure:[
      {kind:'grid',id:'g',placement:{x:0,y:0},rows:1,columns:2,cellBounds:{width:10,height:10}},
      {kind:'connection',id:'wire',links:[{source:'g.0.0',target:'g.0.1'}]},
      {kind:'polyline',id:'guide',points:[[0,15],[20,15]]},
      {kind:'polyline',id:'bare',points:[[0,20],[20,20]]},
    ],
    appearance:{
      palette:{primary:{default:'#113355', accent:'#113355', dark:'#334455'}},
      definitions:{
        tile:{elements:[
          {id:'bar',kind:'rect',fill:token('primary.default'),border:{width:1,color:token('primary.dark')}},
          {id:'name',kind:'text',fill:'#123456',text:'PV'},
        ]},
        line:{kind:'line',color:token('primary.default')},
      },
      layoutView:{scene:[
        {ref:'g',definition:'tile',cellOverrides:[{cell:[0,1],overrides:{elements:[
          {id:'bar',fill:token('primary.accent'),border:{width:2}},
        ]}}]},
        {ref:'wire',definition:'line',overrides:{color:token('primary.dark')}},
        {ref:'guide',definition:'line'},
        {ref:'bare',kind:'line'},
      ]},
      treeView:{roots:['wire'],defaultNode:{definition:'tile',size:{width:10,height:10}},nodes:[
        {ref:'g.0.0',overrides:{elements:[{id:'name',fill:token('primary.accent')}]}},
      ]},
    },
  };
  const original = structuredClone(doc);
  const palette = {primary:{default:'#228833', accent:'#cc8800', unrelated:'unused'}};
  const layout = createDocumentCore(doc, 'layoutView', undefined, palette);
  const tree = createDocumentCore(doc, 'treeView', undefined, palette);
  const defaults = createDocumentCore(doc);
  try {
    const bar = (view, id) => view.objects.get(id).appearance.elements[0];
    assert.equal(defaults.objects.get('guide').appearance.style.color, '#113355');
    assert.equal(layout.objects.get('guide').appearance.style.color, '#228833');
    assert.equal(layout.objects.get('wire').appearance.style.color, '#334455');
    assert.equal(bar(layout,'g.0.0').fill, '#228833');
    assert.equal(bar(layout,'g.0.1').fill, '#cc8800');
    assert.equal(bar(defaults,'g.0.1').fill, '#113355');
    assert.equal(layout.objects.get('g.0.0').appearance.elements[1].fill, '#123456');
    assert.equal(tree.objects.get('g.0.0').appearance.elements[1].fill, '#cc8800');
    assert.deepEqual(bar(layout,'g.0.1').border, {width:2,color:'#334455'});
    palette.primary.accent = '#ffffff';
    layout.objects.update('g.0.1', {elements:{update: [
      {id:'bar',fill:token('primary.default'),border:{color:token('primary.accent')}},
      {id:'name',fill:token('primary.dark')},
    ]}});
    assert.equal(bar(layout,'g.0.1').fill, '#228833');
    assert.deepEqual(bar(layout,'g.0.1').border, {width:2,color:'#cc8800'});
    assert.equal(layout.objects.get('g.0.1').appearance.elements[1].fill, '#334455');
    layout.objects.update('g.0.1', {elements:{update: [{id:'bar',fill:null,border:{color:null}}]}});
    assert.equal(bar(layout,'g.0.1').fill, '#cc8800');
    assert.deepEqual(bar(layout,'g.0.1').border, {width:2,color:'#334455'});

    const color = id => layout.objects.get(id).appearance.style.color;
    const events = [];
    layout.onObjectsChange(change => events.push(change));
    layout.objects.updateMany(['wire','bare'], {style:{color:token('primary.accent')}});
    assert.deepEqual(events.at(-1).ids, ['wire','bare']);
    assert.equal(color('wire'), '#cc8800');
    assert.equal(color('bare'), '#cc8800');
    assert.equal(color('guide'), '#228833');
    assert.equal(defaults.objects.get('wire').appearance.style.color, '#334455');

    const revision = layout.revision;
    for (const [fill, expected] of [[token('primary.unrelated'), /UNKNOWN_COLOR_TOKEN/],
      [{token:'primary.accent',extra:true}, /INVALID_COLOR_TOKEN/]]) {
      assert.throws(() => layout.objects.updateMany([
        {objectId:'wire',style:{color:null}},
        {objectId:'g.0.1',elements:{update: [{id:'bar',fill}]}},
      ]), expected);
      assert.equal(color('wire'), '#cc8800');
      assert.equal(bar(layout,'g.0.1').fill, '#cc8800');
    }
    assert.throws(() => layout.objects.updateMany([
      {objectId:'g.0.1',elements:{update: [{id:'bar',fill:'#ff0000'}]}},
      {objectId:'guide',style:{color:token('primary.unknown')}},
    ]), /UNKNOWN_COLOR_TOKEN/);
    assert.equal(layout.revision, revision);
    assert.equal(events.length, 1);
    assert.equal(bar(layout,'g.0.1').fill, '#cc8800');
    layout.objects.updateMany([
      {objectId:'wire',style:{color:'#ff0000'}},
      {objectId:'wire',style:{color:null}},
      {objectId:'bare',style:{color:null}},
    ]);
    assert.deepEqual(events.at(-1).ids, ['wire','bare']);
    assert.equal(color('wire'), '#334455');
    assert.equal(color('bare'), undefined);
    assert.equal(Object.hasOwn(layout.objects.get('bare').appearance.style, 'color'), false);
    layout.objects.update('wire', {style:{color:token('primary.dark')}});
    assert.deepEqual(events.at(-1).ids, []);
    assert.throws(() => tree.objects.update('wire', {style:{color:token('primary.default')}}), /LINE_APPEARANCE_REQUIRED/);
    assert.deepEqual(doc, original);
  } finally {
    layout.dispose();
    tree.dispose();
    defaults.dispose();
  }
});

test('palettes reject unknown tokens and invalid declared colors with their location', () => {
  const doc = {
    structure:[{kind:'object',id:'box',placement:{x:0,y:0},bounds:{width:10,height:10}}],
    appearance:{
      palette:{primary:{accent:'#112233'}},
      definitions:{box:{elements:[{id:'body',kind:'rect',fill:{token:'primary.accent'}}]}},
      layoutView:{scene:[{ref:'box',definition:'box',overrides:{elements:[{id:'body',fill:{}}]}}]},
    },
  };
  const override = doc.appearance.layoutView.scene[0].overrides.elements[0];
  assert.throws(() => createDocumentCore(doc), /INVALID_COLOR_TOKEN:appearance.layoutView.scene\[box\].elements\[body\].fill/);
  override.fill = {token:'primary.unknown'};
  assert.throws(() => createDocumentCore(doc, 'layoutView', undefined, {primary:{unknown:'#aabbcc'}}),
    /UNKNOWN_COLOR_TOKEN:appearance.layoutView.scene\[box\].elements\[body\].fill:primary.unknown/);
  override.fill = '#ffaa00';
  assert.throws(() => createDocumentCore(doc, 'layoutView', undefined, {primary:{accent:'red'}}),
    /INVALID_PALETTE_COLOR:options.palette.primary.accent/);
  assert.throws(() => createDocumentCore(doc, 'layoutView', undefined, {'primary.accent':'#aabbcc'}),
    /INVALID_PALETTE_KEY:options.palette.primary.accent/);
  doc.appearance.palette.primary.accent = '#1234';
  assert.throws(() => createDocumentCore(doc, 'layoutView', undefined, {primary:{accent:'#aabbcc'}}),
    /INVALID_PALETTE_COLOR:appearance.palette.primary.accent/);
  doc.appearance.palette = {'primary.accent':'#112233'};
  assert.throws(() => createDocumentCore(doc), /INVALID_PALETTE_KEY:appearance.palette.primary.accent/);
  const cyclic = {};
  cyclic.primary = cyclic;
  doc.appearance.palette = cyclic;
  assert.throws(() => createDocumentCore(doc), /INVALID_COLOR_PALETTE:appearance.palette.primary/);
});

test('cell overrides inherit grid scene visibility unless they specify visibility', () => {
  const document = {
    structure: [{kind:'grid',id:'grid',placement:{x:0,y:0},rows:1,columns:6,cellBounds:{width:10,height:10}}],
    appearance: {
      definitions: {
        hidden: {visible:false,elements:[{id:'body',kind:'rect',fill:'#fff'}]},
        plain: {elements:[{id:'body',kind:'rect',fill:'#aaa'}]},
      },
      layoutView: {scene: [{
        ref:'grid',definition:'hidden',visible:true,
        cellOverrides: [
          {cell:[0,1],overrides:{elements:[{id:'body',fill:'#000'}]}},
          {cell:[0,2],definition:'plain'},
          {cell:[0,3],definition:'hidden'},
          {cell:[0,4],overrides:{visible:false}},
          {cell:[0,5],visible:true,overrides:{visible:false}},
        ],
      }]},
    },
  };
  const visibility = () => {
    const core = createDocumentCore(document);
    try {return core.structure.cellsOf('grid').map(id => core.objects.get(id).appearance.visible);}
    finally {core.dispose();}
  };
  assert.deepEqual(visibility(), [true,true,true,false,false,true]);
  delete document.appearance.layoutView.scene[0].visible;
  assert.deepEqual(visibility(), [false,false,false,false,false,true]);
  document.appearance.layoutView.scene[0].visible = false;
  assert.deepEqual(visibility(), [false,false,false,false,false,false]);
});
const fixture = () => JSON.parse(readFileSync(new URL('./fixtures/storage-v1.json', import.meta.url)));
const grid = d => d.appearance.layoutView.scene[0];
const ids = core => core.sequence().filter(e=>e.type==='object').map(e=>e.id);

test('equal authored overrides share resolved definitions without sharing later object updates', () => {
  const doc = {structure:[],appearance:{definitions:{block:{elements:[
    {id:'body',kind:'rect',fill:'#ffffff'}, {id:'icon',kind:'image',frame:{width:20,height:20}},
  ]}},layoutView:{scene:[]}}};
  for (let i=0;i<1000;i++) {
    const id='device'+i, asset=i%2 ? '/circle.svg' : '/square.svg';
    doc.structure.push({kind:'object',id,placement:{x:i*40,y:0},bounds:{width:40,height:40}});
    // Property order is not part of a partial override's meaning.
    doc.appearance.layoutView.scene.push({ref:id,definition:'block',overrides:{elements:[
      i%4<2 ? {id:'icon',asset} : {asset,id:'icon'},
    ]}});
  }
  const core=createDocumentCore(doc);
  try {
    const bindings=[...core.paintPlan().bindings.values()];
    assert.equal(new Set(bindings.map(b=>b.elements)).size,2);
    assert.equal(new Set(bindings.map(b=>b.elementIndex)).size,2);
    core.objects.update('device0',{elements:{update: [{id:'icon',asset:'/changed.svg'}]}});
    assert.equal(core.elementValues('device2').icon.asset,'/square.svg');
    core.objects.update('device0',{elements:{update: [{id:'icon',asset:null}]}});
    assert.equal(core.elementValues('device0').icon.asset,'/square.svg');
    assert.equal(core.elementValues('device1').icon.asset,'/circle.svg');
  } finally {core.dispose();}
});

test('image assets are resolved for applied bindings in both stored views', () => {
  const document = {structure:['a','b'].map((id,index) => ({
    kind:'object',id,placement:{x:index*20,y:0},bounds:{width:20,height:20},
  })),appearance:{
    definitions:{block:{elements:[{id:'icon',kind:'image'}]}},
    assets:{site:{source:'/site.svg'}},
    layoutView:{scene:[]},
    treeView:{roots:['wire'],defaultNode:{definition:'block',size:{width:20,height:20}},nodes:[]},
  }};
  document.structure.push({kind:'connection',id:'wire',links:[{source:'a',target:'b'}]});
  const override = asset => ({elements:[{id:'icon',asset}]});
  const {layoutView,treeView} = document.appearance;
  layoutView.scene.push({ref:'a',definition:'block',overrides:override('site')});
  treeView.nodes.push(...['wire','a','b'].map(ref => ({ref,overrides:override('site')})));
  for (const view of ['layoutView','treeView']) createDocumentCore(document,view).dispose();

  document.appearance.definitions.unused = {elements:[{id:'icon',kind:'image',asset:'unregistered'}]};
  for (const view of ['layoutView','treeView']) {
    assert.throws(() => createDocumentCore(document,view), /UNKNOWN_ASSET/);
  }
  delete document.appearance.definitions.unused;

  delete layoutView.scene[0].overrides;
  assert.throws(() => createDocumentCore(document,'treeView'),/IMAGE_ASSET_REQUIRED/);
  layoutView.scene[0].overrides = override('site');
  const member = treeView.nodes.pop();
  assert.throws(() => createDocumentCore(document,'layoutView'),/IMAGE_ASSET_REQUIRED/);
  treeView.nodes.push({...member,overrides:override('unregistered')});
  assert.throws(() => createDocumentCore(document,'layoutView'),/UNKNOWN_ASSET/);
});

test('inline grid images require an asset before cell overrides are applied', () => {
  const document = {structure:[{
    kind:'grid',id:'grid',placement:{x:0,y:0},rows:1,columns:1,cellBounds:{width:20,height:20},
  }],appearance:{layoutView:{scene:[{
    ref:'grid',elements:[{id:'icon',kind:'image'}],
    cellOverrides:[{cell:[0,0],overrides:{elements:[{id:'icon',asset:'/cell.svg'}]}}],
  }]}}};
  assert.throws(() => createDocumentCore(document),/IMAGE_ASSET_REQUIRED/);
  document.appearance.layoutView.scene[0].elements[0].asset = '/common.svg';
  const core = createDocumentCore(document);
  try { assert.equal(core.elementValues('grid.0.0').icon.asset,'/cell.svg'); }
  finally { core.dispose(); }
});

test('override caching keeps base definitions and invalid fields distinct', () => {
  const make = () => ({structure:['a','b','c'].map((id,i)=>({kind:'object',id,
    placement:{x:i*40,y:0},bounds:{width:40,height:40}})),appearance:{definitions:{
    red:{elements:[{id:'body',kind:'rect',fill:'#ff0000'}]},
    green:{elements:[{id:'body',kind:'rect',fill:'#00ff00'}]},
  },layoutView:{scene:['a','b','c'].map((ref,i)=>({ref,definition:i===2?'green':'red',
    overrides:{elements:[{id:'body',alpha:.5}]}}))}}});
  const core=createDocumentCore(make());
  try {assert.equal(core.elementValues('a').body.fill,'#ff0000');assert.equal(core.elementValues('c').body.fill,'#00ff00');}
  finally {core.dispose();}
  for (const patch of [{id:'body',alpha:.5,unknown:undefined},{id:'body',alpha:NaN},{id:'body',alpha:Infinity}]) {
    const doc=make();doc.appearance.layoutView.scene[1].overrides.elements=[patch];
    assert.throws(()=>createDocumentCore(doc),/INVALID_ELEMENT_FIELDS|INVALID_ELEMENT_ALPHA/);
  }
});

test('stored overrides cannot specify definition or element kinds, even unchanged kinds', () => {
  for (const patch of [{kind:'object'},{elements:[{id:'body',kind:'rect'}]}]) {
    const doc=fixture();grid(doc).overrides=patch;
    assert.throws(()=>createDocumentCore(doc),/OVERRIDE_KIND_CHANGE/);
  }
  const doc=fixture();doc.appearance.layoutView.scene[1].overrides={kind:'line'};
  assert.throws(()=>createDocumentCore(doc),/OVERRIDE_KIND_CHANGE/);
});

test('inline elements exclude wrapper references, redundant overrides and implicit decoration IDs', () => {
  for (const presentation of [
    {definition:{elements:[]}},
    {definition:'tile',elements:[]},
    {elements:[],overrides:{elements:[]}},
  ]) {
    const d=fixture();d.appearance.layoutView.scene[0]={ref:'matrix',...presentation};
    assert.throws(()=>createDocumentCore(d),/INVALID_DEFINITION_REFERENCE|MIXED_INLINE_APPEARANCE/);
  }
  const d=fixture();
  d.appearance.layoutView.scene.push({id:'implicit',placement:{x:0,y:0},kind:'text',text:'Area'});
  assert.throws(()=>createDocumentCore(d),/SCENE_OBJECT_REF_REQUIRED/);
  const line=fixture();
  line.appearance.layoutView.scene[1]={ref:'route',definition:'wire',width:3};
  assert.throws(()=>createDocumentCore(line),/MIXED_INLINE_APPEARANCE/);
});

test('inline grid inheritance preserves element IDs and resets to the authored cell override', () => {
  const d=fixture();
  const common=d.appearance.definitions.tile;
  const row=grid(d);delete row.definition;row.elements=common.elements;
  row.cellOverrides=[{cell:[0,2],overrides:{elements:[{id:'body',fill:'#aabbcc'}]}}];
  d.appearance.treeView.defaultNode.elements=d.appearance.definitions.node.elements;
  delete d.appearance.treeView.defaultNode.definition;
  const core=createDocumentCore(d),tree=createDocumentCore(d,'treeView');
  try {
    assert.deepEqual(core.binding('matrix.0.2').elements.map(e=>e.id),common.elements.map(e=>e.id));
    core.objects.update('matrix.0.2',{elements:{update: [{id:'body',fill:'#ff0000'}]}});
    core.objects.update('matrix.0.2',{elements:{update: [{id:'body',fill:null}]}});
    assert.equal(core.elementValues('matrix.0.2').body.fill,'#aabbcc');
    assert.equal(core.elementValues('matrix.0.0').body.fill,common.elements[0].fill);
    assert.ok(tree.objects.get('hub').appearance.elements.length);
  } finally {core.dispose();tree.dispose();}
});

test('stored axis insets expand before merging scene, cell and tree overrides', () => {
  const d = fixture();
  const {tile, node} = d.appearance.definitions;
  const override = (id, inset) => ({elements: [{id, frame: {inset}}]});
  tile.elements[1].frame.inset = {x: 2, top: 1};
  grid(d).overrides = override('bar', {y: 4, bottom: 6});
  grid(d).cellOverrides[0].overrides = override('bar', {x: 3, left: 0});
  node.elements.find(element => element.id === 'name').frame = {inset: 4};
  d.appearance.treeView.nodes.find(entry => entry.ref === 'meter').overrides = override('name', {x: 2});
  const note = d.appearance.layoutView.scene.find(entry => entry.ref === 'note');
  note.elements[0].frame = {inset: {y: 3, bottom: 0}};
  const layout = createDocumentCore(d);
  const tree = createDocumentCore(d, 'treeView');
  try {
    assert.deepEqual(layout.elementValues('matrix.0.0').bar.frame.inset, {top: 4, right: 2, bottom: 6, left: 2});
    assert.deepEqual(layout.elementValues('matrix.0.2').bar.frame.inset, {top: 4, right: 3, bottom: 6, left: 0});
    assert.deepEqual(layout.elementValues('note').content.frame.inset, {top: 3, bottom: 0});
    assert.deepEqual(tree.elementValues('meter').name.frame.inset, {top: 4, right: 2, bottom: 4, left: 2});
    assert.deepEqual(tile.elements[1].frame.inset, {x: 2, top: 1});
  } finally {layout.dispose();tree.dispose();}

  for (const invalid of [{x: '3', left: 2, right: 2}, {y: null}, {x: 3, z: 4}]) {
    grid(d).overrides = override('bar', invalid);
    assert.throws(() => createDocumentCore(d), /INVALID_ELEMENT_INSETS/);
  }
});

test('invalid structure and retired fields fail at the storage boundary', () => {
  for (const mutate of [
    d=>d.initial=[],
    d=>d.structure={}, d=>d.appearance.views={}, d=>d.appearance.scene=[],
    d=>d.appearance.treeView.connectionMembers=[], d=>grid(d).gridId='matrix', d=>grid(d).elementOverrides={},
    d=>d.appearance.treeView.nodes[0].label='old', d=>d.appearance.treeView.nodes[0].size={width:0},
    d=>d.appearance.layoutView.scene[1].definition='unknown', d=>d.appearance.treeView.roots.push('branch'),
    d=>grid(d).cellOverrides.push({cell:[0,1],definition:'tile'}),
    d=>grid(d).cellOverrides.push({cell:[0,2],definition:'node'}),
    d=>grid(d).children=[], d=>d.appearance.definitions.tile.elements[0].orientation='follow-readable'
  ]) {
    const d=fixture(); mutate(d);
    assert.throws(()=>createDocumentCore(d),String(mutate));
  }
});

test('shared definitions, stable element order, nested partial overrides and independent input slots', () => {
  const d=fixture(), scene=d.appearance.layoutView.scene;
  scene[0].cellOverrides[0].overrides={elements:[
    {id:'name',frame:{width:19}},{id:'bar',frame:{inset:4}}]};
  d.structure.push({kind:'object',id:'tile',placement:{x:300,y:300},bounds:{width:12,height:12}}, {kind:'object',id:'image',placement:{x:320,y:300},bounds:{width:8,height:8}});
  scene.push({ref:'tile', interactive:false, elements:[{id:'content', kind:'rect', fill:'#888888'}]});
  scene.push({ref:'image', interactive:false, elements:[{id:'content', kind:'image', asset:'icon'}]});
  d.appearance.assets.icon={source:'./warning.svg'};
  d.structure.push({id:'guide',kind:'polyline',points:[[20,20],[20,30],[45,30]]});
  scene.push({ref:'guide',definition:'wire'});
  d.appearance.layoutView.scene[1].visible=false;
  const c=createDocumentCore(d);
  const plan=c.paintPlan(), a=plan.bindings.get('matrix.0.0'), b=plan.bindings.get('matrix.1.0'), varied=plan.bindings.get('matrix.0.2');
  assert.equal(a.elements,b.elements);
  assert.equal(a.elementIndex,b.elementIndex);
  assert.deepEqual(varied.elements.map(e=>e.id),['body','bar','name']);
  assert.deepEqual(varied.elements[1].frame,{inset:4,anchor:'bottom',heightFraction:0});
  assert.deepEqual(varied.elements[2].frame,{height:16,anchor:'top',width:19});
  assert.equal(a.elements[1].frame.inset,3);
  assert.equal(c.hit(304,304),null);
  assert.equal(c.structure.get('tile').kind,'object');
  assert.equal(c.sequence().find(n=>n.id==='route').style.visible,false);
  c.objects.updateMany([{objectId:'matrix.0.2',elements:{update: [{id:"bar",frame:{heightFraction:0}},{id:"name",text:'A'}]}}]);
  c.objects.updateMany([{objectId:'matrix.0.2',elements:{update: [{id:"name",text:'B'}]}}]);
  assert.equal(c.elementValues('matrix.0.2').bar.frame.heightFraction,0);
  assert.equal(c.elementValues('matrix.0.2').name.text,'B');
  c.objects.updateMany([{objectId:'matrix.0.2',elements:{update: [{id:"bar",frame:{heightFraction:null}}]}}]);
  assert.equal(c.elementValues('matrix.0.2').bar.frame.heightFraction,0);
  assert.equal(c.elementValues('matrix.0.2').name.text,'B');
  assert.equal(c.elementValues('matrix.0.0').name.text,'PV');
  d.appearance.definitions.tile.elements[1].frame.inset=100;
  assert.equal(c.binding('matrix.0.0').elements[1].frame.inset,3);
  c.dispose();
});

test('overrides cannot create, duplicate, remove, or replace element kinds', () => {
  for(const changes of [[{id:'absent',text:'x'}],[{id:'body',kind:'image'}],[{id:'body'},{id:'body'}],[null]]) {
    const d=fixture(); grid(d).cellOverrides[0].overrides={elements:changes};
    assert.throws(()=>createDocumentCore(d),/OVERRIDE/);
  }
});

test('independent decorations reuse named definitions and compile inline element lists in order', () => {
  const placement = {x:20,y:16}, bounds = {width:100,height:24};
  const title = {elements:[
    {id:'bg',kind:'rect',fill:'#ccc'},
    {id:'label',kind:'text',text:'A 구역',frame:{width:80,height:16}},
  ]};
  const doc = {structure:[
{kind:'object', id:'zone-title', placement:placement, bounds:bounds},
{kind:'object', id:'inline-title', placement:placement, bounds:bounds},
{kind:'object', id:'legend', placement:placement, bounds:bounds}
],appearance:{
    definitions:{zoneTitle:title},
    layoutView:{scene:[
      {ref:'zone-title', interactive:false, definition:'zoneTitle'},
      {ref:'inline-title', interactive:false, elements:title.elements},
      {ref:'legend', interactive:false, definition:'zoneTitle', overrides:{
        elements:[{id:'label',text:'범례',frame:{width:70}}],
      }},
    ]},
  }};
  const core = createDocumentCore(doc);
  try {
    assert.deepEqual(ids(core), ['zone-title','inline-title','legend']);
    const named = core.binding('zone-title');
    assert.equal(named.definition, 'zoneTitle');
    assert.deepEqual(named.elements, title.elements);
    assert.deepEqual(core.binding('inline-title').elements, named.elements);
    assert.deepEqual(core.binding('legend').elements, [
      title.elements[0], {...title.elements[1],text:'범례',frame:{width:70,height:16}},
    ]);
    for (const id of ids(core)) {
      assert.equal(core.binding(id).interactive, false);
      assert.equal(core.structure.get(id).kind, 'object');
    }
    assert.equal(core.hit(30,22), null);
  } finally {
    core.dispose();
  }
});

test('layout and tree have independent visibility, placement, membership and sizing', () => {
  const d=fixture(), scene=d.appearance.layoutView.scene;
  scene[0]={ref:'matrix',children:[{ref:'matrix.0.2',definition:'tile',visible:false},{ref:'matrix.0.0',definition:'tile'}]};
  d.structure.push({kind:'object',id:'unlisted',placement:null});
  d.appearance.treeView.nodes.push({ref:'unlisted',visible:true});
  const c=createDocumentCore(d), t=createDocumentCore(d,'treeView');
  assert.deepEqual(ids(c).slice(0,2),['matrix.0.2','matrix.0.0']);
  assert.equal(c.visible('matrix.0.2'),false);
  assert.equal(t.visible('matrix.0.2'),true);
  assert.equal(c.structure.get('route').links.length,2);
  assert.equal(t.structure.get('branch').placement,null);
  assert.equal(t.structure.get('route').kind,'connection');
  assert.deepEqual(t.structure.serialMembersOf('route'),['matrix.0.0','matrix.0.2','matrix.1.2']);
  assert.ok(!ids(t).includes('unlisted') && ids(t).includes('meter') && ids(t).includes('route'));
  assert.ok(t.object('branch').x > t.object('hub').x);
  assert.ok(t.object('route').x > t.object('branch').x);
  assert.ok(t.object('matrix.0.2').x > t.object('route').x);
  assert.equal(t.object('meter').width,68);
  assert.equal(t.object('meter').height,28);
  assert.equal(t.binding('meter').elements.find(e=>e.id==='name').text,'Meter');
  assert.equal(t.hit(t.object('matrix.0.2').x+2,t.object('matrix.0.2').y+2),'matrix.0.2');
  assert.equal(t.structure.get('matrix.0.2').bounds.width,40);
  d.appearance.treeView.direction='top-to-bottom';
  const vertical=createDocumentCore(d,'treeView');
  assert.ok(vertical.object('matrix.0.2').y>vertical.object('route').y);
  c.dispose(); t.dispose(); vertical.dispose();
});

test('branch connections remain nodes, directed members preserve original IDs across occurrences', () => {
  const d=fixture();
  d.structure.push({kind:'connection',id:'fork',links:[
    {source:'matrix.1.0',target:'matrix.0.0'},{source:'matrix.1.0',target:'matrix.1.1'}]},
  {kind:'connection',id:'second',links:[{source:'matrix.0.2',target:'matrix.1.2'}]});
  d.appearance.treeView.roots.push('fork','second');
  const c=createDocumentCore(d,'treeView'), displayed=ids(c);
  assert.ok(displayed.includes('fork') && !displayed.includes('matrix.1.1'));
  const copies=displayed.filter(id=>c.selectionId(id)==='matrix.0.2');
  assert.equal(copies.length,2);
  c.objects.updateMany([{objectId:'matrix.0.2',elements:{update: [{id:'name',text:'7'}]}}]);
  for(const id of copies) {
    assert.equal(c.elementValues(id).name.text,'7');
    const o=c.object(id); assert.equal(c.hit(o.x+1,o.y+1),'matrix.0.2');
  }
  const anchor = c.binding('matrix.0.2').elements.find(({id}) => id !== 'name').id;
  c.objects.update('matrix.0.2', {elements: {
    remove: ['name'], add: [{id: 'status', kind: 'text', text: 'online'}], move: [{id: 'status', before: anchor}],
  }});
  for (const id of copies) {
    assert.equal(c.elementValues(id).name, undefined);
    assert.deepEqual(c.elementValues(id).status, {id: 'status', kind: 'text', text: 'online'});
    const order = c.binding(id).elements.map(element => element.id);
    assert.equal(order.indexOf('status') + 1, order.indexOf(anchor));
  }
  assert.equal(c.elementValues('matrix.1.2').status, undefined);
  c.dispose();
});

test('tree node flags follow its chosen definition and node-specific overrides', () => {
  const d = fixture(), tree = d.appearance.treeView;
  d.appearance.definitions.hidden = {...d.appearance.definitions.node, visible:false, interactive:false};
  tree.nodes = [{ref:'branch', definition:'hidden'}, {ref:'hub', overrides:{visible:false}},
    {ref:'meter', definition:'hidden', visible:true}];
  const c = createDocumentCore(d, 'treeView');
  assert.equal(c.visible('branch'),false);
  assert.equal(c.visible('hub'),false);
  assert.equal(c.visible('meter'),true);
  assert.equal(c.binding('meter').interactive,false);
  c.dispose();
});

test('object appearance requires a boolean interactive flag', () => {
  const document = fixture();
  const entry = document.appearance.layoutView.scene.find(({ref}) => ref === 'hub');
  entry.selectable = false;
  assert.throws(() => createDocumentCore(document), /INVALID_SCENE_BINDING/);
  delete entry.selectable;
  entry.interactive = 'false';
  assert.throws(() => createDocumentCore(document), /INVALID_VIEW_INTERACTIVITY/);
});

test('an accepted layout move updates flat and stored coordinate queries', () => {
  const c = createDocumentCore(fixture());
  c.objects.update('hub', {placement: {x:450,angle:45}});
  assert.equal(c.structure.get('hub').placement.x,450);
  assert.equal(c.object('hub').placement.angle,45);
  c.dispose();
});

test('geometry commits position and bounds together, updating only the object and attached connections', () => {
  const doc = fixture();
  doc.structure.push({id: 'wire', kind: 'connection', links: [{source: 'hub', target: 'matrix.0.0'}]});
  const authored = structuredClone(doc);
  const core = createDocumentCore(doc);
  const changes = [];
  core.subscribe(change => changes.push(change));
  const patch = {placement: {x: 300}, bounds: {width: 60, height: 70}};
  core.objects.update('hub', patch);
  assert.deepEqual(changes, [{ids: ['hub', 'wire'], reason: 'geometry', revision: 1}]);
  core.objects.update('hub', patch);
  patch.bounds.width = 1;
  patch.placement.x = -1;
  const hub = core.object('hub');
  assert.equal(hub.width, 60);
  assert.deepEqual(hub.bounds, {width: 60, height: 70});
  assert.deepEqual(hub.placement, {x: 300, y: 40, angle: 0});
  assert.deepEqual(core.structure.get('hub'), {kind:'object',id:'hub',placement:hub.placement,bounds:hub.bounds});
  assert.equal(core.hit(359, 109), 'hub');
  assert.deepEqual(core.viewBounds({targets: 'hub'}), {left: 300, top: 40, right: 360, bottom: 110});
  assert.equal(core.revision, 1);

  for (const bounds of [null, {}, {width: 60}, {width: 0, height: 70}, {width: 60, height: Infinity},
    {width: 60, height: 70, x: 10}]) {
    assert.throws(() => core.objects.update('hub', {placement: {y: 200}, bounds}));
  }
  for (const placement of [null, {x: NaN}, {width: 20}]) {
    assert.throws(() => core.objects.update('hub', {placement, bounds: {width: 5, height: 5}}));
  }
  assert.throws(() => core.objects.update('hub', {id: 'replacement'}));
  for (const id of ['matrix', 'matrix.0.0', 'branch', 'wire', 'missing']) {
    assert.throws(() => core.objects.update(id, {bounds: hub.bounds}));
  }
  const tree = createDocumentCore(doc, 'treeView');
  assert.throws(() => tree.objects.update('hub', {bounds: hub.bounds}), /VIEW_PLACEMENT_UNSUPPORTED/);
  assert.equal(changes.length, 1);
  assert.equal(core.revision, 1);
  assert.deepEqual(core.object('hub'), hub);
  assert.deepEqual(doc, authored);
  tree.dispose();
  core.dispose();
  assert.throws(() => core.objects.update('hub', {}), /DISPOSED/);
});

test("connection input slots can be shared across hosts rendering different views", () => {

const layout=createDocumentCore(fixture(),'layoutView'), tree=createDocumentCore(fixture(),'treeView');
assert.throws(()=>layout.objects.update('route',{elements:{update: [{id:'name',text:'18 A'}]}}),/OBJECT_APPEARANCE_REQUIRED/);
tree.objects.update('route',{elements:{update: [{id:'name',text:'18 A'}]}});
assert.equal(tree.elementValues('route').name.text,'18 A');
assert.equal(layout.objects.get('route').appearance.kind,'line');
layout.dispose();tree.dispose();

});

test('sparse grid view binds just its occupied cells and exceptions', () => {
  const source = fixture(), lastRow = 999_999_999_999;
  source.structure = [{...source.structure[0],id:'G',emptyCells:undefined,rows:lastRow+1,
    filledCells:[[0,0],[lastRow,2]]}];
  delete source.structure[0].emptyCells;
  source.appearance = {
    definitions: {
      tile: {elements: [{id: 'body', kind: 'rect', fill: '#123456'}]},
      special: {elements: [{id: 'body', kind: 'rect', fill: '#abcdef'}]},
    },
    layoutView: {scene: [{ref: 'G', definition: 'tile',
      cellOverrides: [{cell: [lastRow, 2], definition: 'special'}]}]},
  };
  const core = createDocumentCore(source);
  assert.deepEqual(core.sequence().map(item => item.id), ['G.0.0', `G.${lastRow}.2`]);
  assert.equal(core.binding(`G.${lastRow}.2`).elements[0].fill, '#abcdef');
  assert.equal(core.binding('G.0.0').elements[0].fill, '#123456');
  core.dispose();
});

test('polyline geometry is structural and its scene reference supplies the line style', () => {
  const d = fixture();
  const guide = {id:'guide', kind:'polyline', label:'Guide', points:[[0,0],[10,10],[15,10]]};
  d.structure.push(guide);
  const entry = {ref:'guide', definition:'wire', overrides:{width:4}};
  const scene = d.appearance.layoutView.scene;
  scene.push(entry);
  const {structure: headless} = createReader(d);
  const layout = createDocumentCore(d);
  const tree = createDocumentCore(d, 'treeView');
  try {
    assert.deepEqual(headless.get('guide'), guide);
    const detail = layout.objects.get('guide');
    assert.deepEqual(detail.structure, guide);
    assert.deepEqual(detail.appearance, {kind:'polyline', visible:true, style:{...layout.objects.get('route').appearance.style, width:4}});
    assert.deepEqual(tree.objects.get('guide'), {structure:guide, appearance:undefined});
    detail.structure.points[0][0] = -1;
    assert.deepEqual(layout.structure.get('guide'), guide);
  } finally {
    layout.dispose();
    tree.dispose();
  }

  entry.overrides.width = 'bad';
  assert.throws(() => createDocumentCore(d), /INVALID_LINE_DEFINITION/);
  scene[scene.length - 1] = {ref:'guide', kind:'line', points:guide.points};
  assert.throws(() => createDocumentCore(d), /INVALID_SCENE_BINDING/);
  scene[scene.length - 1] = {id:'guide', kind:'polyline', points:guide.points};
  assert.throws(() => createDocumentCore(d), /SCENE_OBJECT_REF_REQUIRED/);
  d.structure.push({...guide, id:'matrix.0.0'});
  assert.throws(() => createReader(d).structure, /DUPLICATE_OR_INVALID_ID/);
  d.structure.pop();
  for (const points of [undefined, [[0,0]], [[0,0],[10,Infinity]], [[0,0],[10]], [[0,0],, [10,10]]]) {
    guide.points = points;
    assert.throws(() => createReader(d).structure, /INVALID_POLYLINE_POINTS/);
  }
});

test("object details separate structural placement, current appearance and accepted element values in both views", () => {

const document=fixture();
const layout=createDocumentCore(document),tree=createDocumentCore(document,'treeView');
try {
 for(const core of [layout,tree]){
  core.objects.update('matrix.0.2',{elements:{update: [{id:'name',text:'new'}]},visible:false});
  const detail=core.objects.get('matrix.0.2');
  assert.deepEqual(detail.structure,core.structure.get('matrix.0.2'));
  assert.deepEqual(detail.structure,{kind:'cell',id:'matrix.0.2',gridId:'matrix',row:0,column:2,
   placement:{x:114,y:18,angle:0},bounds:{width:40,height:56}});
  assert.equal(detail.appearance.visible,false);
  assert.equal(detail.appearance.elements.find(element=>element.id==='name').text,'new');
  assert.equal(Object.hasOwn(detail,'inputs'),false);
  assert.equal(core.objects.get('matrix.0.1'),undefined);
  assert.equal(core.objects.get('missing'),undefined);
  assert.equal(core.objects.get('hub-branch').appearance,undefined);
  detail.structure.placement.x=999;
  detail.appearance.elements[0].fill='changed';
  assert.equal(core.structure.get('matrix.0.2').placement.x,114);
  assert.notEqual(core.objects.get('matrix.0.2').appearance.elements[0].fill,'changed');
 }
 assert.equal(tree.objects.get('route').appearance.kind,'elements');
 assert.equal(layout.objects.get('route').appearance.kind,'line');
 assert.equal(layout.objects.get('branch').appearance,undefined);
 assert.equal(layout.objects.get('note').structure.kind,'object');
 assert.equal(tree.objects.get('note').structure.kind,'object');
 layout.objects.update('hub',{placement:{x:300},bounds:{width:60,height:70}});
 assert.deepEqual(layout.objects.get('hub').structure,layout.structure.get('hub'));
}finally{layout.dispose();tree.dispose()}
assert.throws(()=>layout.objects.get('hub'),/DISPOSED/);

});

test('repeated tree nodes expose their common appearance only through the original logical ID', () => {
  const source=fixture();
  source.structure.push({kind:'connection',id:'second',links:[{source:'matrix.0.2',target:'matrix.1.2'}]});
  source.appearance.treeView.roots.push('second');
  const core=createDocumentCore(source,'treeView');
  try {
    const copies=ids(core).filter(id=>core.selectionId(id)==='matrix.0.2');
    assert.equal(copies.length,2);
    const changes=[];
    core.onObjectsChange(change=>changes.push(change));
    core.objects.update('matrix.0.2',{elements:{update: [{id:'name',text:'0'}]},visible:false});
    assert.deepEqual(changes,[{revision:1,ids:['matrix.0.2']}]);
    for (const id of copies) {
      if (id !== 'matrix.0.2') {
        assert.equal(core.objects.get(id),undefined);
        continue;
      }
      const detail=core.objects.get(id);
      assert.equal(detail.structure.id,'matrix.0.2');
      assert.deepEqual(detail,core.objects.get('matrix.0.2'));
      assert.equal(detail.structure.placement.x,114);
      assert.equal(detail.appearance.visible,false);
    }
  } finally { core.dispose(); }
});

test('authored logical IDs with the private display prefix remain publicly readable', () => {
  const source=fixture();
  source.structure.push({kind:'object',id:'@view/0',placement:null},
    {kind:'connection',id:'second',links:[{source:'matrix.0.2',target:'matrix.1.2'}]});
  source.appearance.treeView.roots.push('@view/0','second');
  const core=createDocumentCore(source,'treeView');
  try {
    const detail=core.objects.get('@view/0');
    assert.deepEqual(detail.structure,{kind:'object',id:'@view/0',placement:null});
    assert.equal(detail.appearance.kind,'elements');
    assert.equal(Object.hasOwn(detail,'inputs'),false);
    const copies=ids(core).filter(id=>core.selectionId(id)==='matrix.0.2');
    assert.equal(copies.length,2);
    const alias=copies.find(id=>id!=='matrix.0.2');
    assert.notEqual(alias,'@view/0');
    assert.equal(core.objects.get(alias),undefined);
    assert.equal(core.objects.get('matrix.0.2').structure.id,'matrix.0.2');
  } finally { core.dispose(); }
});

test('stored decoration placement rejects unsupported fields', () => {
  for (const field of ['scaleX', 'scaleY', 'other']) {
    for (const value of [1, -1, 0]) {
      const document = {structure: [
{kind:'object', id:'decoration', placement:{x:0,y:0,[field]:value}, bounds:{width:10,height:10}}
], appearance: {
        definitions: {body: {elements: [{id:'body',kind:'rect',fill:'#123456'}]}},
        layoutView: {scene: [{ref:'decoration', interactive:false, definition:'body'}]},
      }};
      assert.throws(() => createDocumentCore(document), /INVALID_PLACEMENT_FIELDS/);
    }
  }
});

test('object presentations require structural IDs instead of appearance-owned placement', () => {
  for(const kind of ['rect','image','text']) {
    const element={id:'element',kind,...(kind==='image'?{asset:'/icons/warning.svg'}:{})};
    const source={structure:[],appearance:{layoutView:{scene:[
      {id:'old-object',placement:{x:0,y:0},bounds:{width:40,height:60},elements:[element]},
    ]}}};
    assert.throws(()=>createDocumentCore(source),/SCENE_OBJECT_REF_REQUIRED/);
  }
});
