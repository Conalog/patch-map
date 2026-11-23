import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createDocumentCore} from '../src/core.mjs';
const fixture = () => JSON.parse(readFileSync(new URL('../examples/storage-v1.json', import.meta.url)));
const grid = d => d.appearance.layoutView.scene[0];
const ids = core => core.sequence().filter(e=>e.type==='object').map(e=>e.id);

test('document version and retired fields fail at the storage boundary', () => {
  for (const mutate of [
    d=>delete d.schemaVersion, d=>d.schemaVersion='1', d=>d.schemaVersion=2, d=>d.initial=[],
    d=>d.structure={}, d=>d.appearance.views={}, d=>d.appearance.scene=[],
    d=>d.appearance.treeView.connectionMembers=[], d=>grid(d).gridId='roof', d=>grid(d).elementOverrides={},
    d=>d.appearance.treeView.nodes[0].label='old', d=>d.appearance.treeView.nodes[0].size={width:0},
    d=>d.appearance.layoutView.scene[1].definition='unknown', d=>d.appearance.treeView.roots.push('mppt'),
    d=>grid(d).cellOverrides.push({cell:[0,1],definition:'panel'}),
    d=>grid(d).cellOverrides.push({cell:[0,2],definition:'node'}),
    d=>grid(d).children=[], d=>d.appearance.definitions.panel.elements[0].orientation='follow-readable'
  ]) {
    const d=fixture(); mutate(d);
    assert.throws(()=>createDocumentCore(d),String(mutate));
  }
});

test('shared definitions, stable element order, nested partial overrides and independent input slots', () => {
  const d=fixture(), scene=d.appearance.layoutView.scene;
  scene[0].cellOverrides[0].overrides={elements:[
    {id:'name',frame:{width:19}},{id:'bar',frame:{inset:4}}]};
  scene.push({id:'tile',kind:'rect',placement:{x:300,y:300},bounds:{width:12,height:12},fill:'#888888'});
  scene.push({id:'image',kind:'image',asset:'icon',placement:{x:320,y:300},bounds:{width:8,height:8}});
  d.appearance.assets.icon={source:'./warning.svg'};
  scene.push({id:'guide',kind:'polyline',definition:'wire',points:[[20,20],[20,30],[45,30]]});
  d.appearance.layoutView.scene[1].visible=false;
  const c=createDocumentCore(d);
  const plan=c.paintPlan(), a=plan.bindings.get('roof.0.0'), b=plan.bindings.get('roof.1.0'), varied=plan.bindings.get('roof.0.2');
  assert.equal(a.elements,b.elements);
  assert.equal(a.dependencies,b.dependencies);
  assert.deepEqual(varied.elements.map(e=>e.id),['body','bar','name']);
  assert.deepEqual(varied.elements[1].frame,{inset:4,anchor:'bottom',heightFraction:{input:'output'}});
  assert.deepEqual(varied.elements[2].frame,{height:16,anchor:'top',width:19});
  assert.equal(a.elements[1].frame.inset,3);
  assert.equal(c.hit(304,304),null);
  assert.equal(c.structure.get('tile'),undefined);
  assert.equal(c.sequence().find(n=>n.id==='string').style.visible,false);
  c.objects.updateMany([{objectId:'roof.0.2',inputs:{output:0,caption:'A'}}]);
  c.objects.updateMany([{objectId:'roof.0.2',inputs:{caption:'B'}}]);
  assert.deepEqual(c.values('roof.0.2'),{output:0,caption:'B'});
  c.objects.updateMany([{objectId:'roof.0.2',inputs:{output:null}}]);
  assert.deepEqual(c.values('roof.0.2'),{caption:'B'});
  assert.deepEqual(c.values('roof.0.0'),{});
  d.appearance.definitions.panel.elements[1].frame.inset=100;
  assert.equal(c.binding('roof.0.0').elements[1].frame.inset,3);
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
  const doc = {schemaVersion:1,structure:[],appearance:{
    definitions:{zoneTitle:title},
    layoutView:{scene:[
      {id:'zone-title',placement,bounds,definition:'zoneTitle'},
      {id:'inline-title',placement,bounds,definition:{elements:title.elements}},
      {id:'legend',placement,bounds,definition:'zoneTitle',overrides:{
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
      assert.equal(core.binding(id).selectable, false);
      assert.equal(core.structure.get(id), undefined);
    }
    assert.equal(core.hit(30,22), null);
  } finally {
    core.dispose();
  }
});

test('layout and tree have independent visibility, placement, membership and sizing', () => {
  const d=fixture(), scene=d.appearance.layoutView.scene;
  scene[0]={ref:'roof',children:[{ref:'roof.0.2',definition:'panel',visible:false},{ref:'roof.0.0',definition:'panel'}]};
  d.structure.push({kind:'object',id:'unlisted',placement:null});
  d.appearance.treeView.nodes.push({ref:'unlisted',visible:true});
  const c=createDocumentCore(d), t=createDocumentCore(d,'treeView');
  assert.deepEqual(ids(c).slice(0,2),['roof.0.2','roof.0.0']);
  assert.equal(c.visible('roof.0.2'),false);
  assert.equal(t.visible('roof.0.2'),true);
  assert.equal(c.structure.get('string').links.length,2);
  assert.equal(t.structure.get('mppt').placement,null);
  assert.equal(t.structure.get('string').kind,'connection');
  assert.deepEqual(t.structure.serialMembersOf('string'),['roof.0.0','roof.0.2','roof.1.2']);
  assert.ok(!ids(t).includes('unlisted') && ids(t).includes('meter') && ids(t).includes('string'));
  assert.ok(t.object('mppt').x > t.object('inv').x);
  assert.ok(t.object('string').x > t.object('mppt').x);
  assert.ok(t.object('roof.0.2').x > t.object('string').x);
  assert.equal(t.object('meter').width,68);
  assert.equal(t.object('meter').height,28);
  assert.equal(t.binding('meter').elements.find(e=>e.id==='name').text,'Meter');
  assert.equal(t.hit(t.object('roof.0.2').x+2,t.object('roof.0.2').y+2),'roof.0.2');
  assert.equal(t.structure.get('roof.0.2').bounds.width,40);
  d.appearance.treeView.direction='top-to-bottom';
  const vertical=createDocumentCore(d,'treeView');
  assert.ok(vertical.object('roof.0.2').y>vertical.object('string').y);
  c.dispose(); t.dispose(); vertical.dispose();
});

test('branch connections remain nodes, directed members preserve original IDs across occurrences', () => {
  const d=fixture();
  d.structure.push({kind:'connection',id:'branch',links:[
    {source:'roof.1.0',target:'roof.0.0'},{source:'roof.1.0',target:'roof.1.1'}]},
  {kind:'connection',id:'second',links:[{source:'roof.0.2',target:'roof.1.2'}]});
  d.appearance.treeView.roots.push('branch','second');
  const c=createDocumentCore(d,'treeView'), displayed=ids(c);
  assert.ok(displayed.includes('branch') && !displayed.includes('roof.1.1'));
  const copies=displayed.filter(id=>c.selectionId(id)==='roof.0.2');
  assert.equal(copies.length,2);
  c.objects.updateMany([{objectId:'roof.0.2',inputs:{power:7}}]);
  for(const id of copies) {
    assert.deepEqual(c.values(id),{power:7});
    const o=c.object(id); assert.equal(c.hit(o.x+1,o.y+1),'roof.0.2');
  }
  c.dispose();
});

test('tree node flags follow its chosen definition and node-specific overrides', () => {
  const d = fixture(), tree = d.appearance.treeView;
  d.appearance.definitions.hidden = {...d.appearance.definitions.node, visible:false, selectable:false};
  tree.nodes = [{ref:'mppt', definition:'hidden'}, {ref:'inv', overrides:{visible:false}},
    {ref:'meter', definition:'hidden', visible:true}];
  const c = createDocumentCore(d, 'treeView');
  assert.equal(c.visible('mppt'),false);
  assert.equal(c.visible('inv'),false);
  assert.equal(c.visible('meter'),true);
  assert.equal(c.binding('meter').selectable,false);
  c.dispose();
});

test('an accepted layout move updates flat and stored coordinate queries', () => {
  const c = createDocumentCore(fixture());
  c.objects.update('inv', {placement: {x:450,angle:45}});
  assert.equal(c.structure.get('inv').placement.x,450);
  assert.equal(c.object('inv').placement.angle,45);
  c.dispose();
});

test('geometry commits position and bounds together, updating only the object and attached connections', () => {
  const doc = fixture();
  doc.structure.push({id: 'wire', kind: 'connection', links: [{source: 'inv', target: 'roof.0.0'}]});
  const authored = structuredClone(doc);
  const core = createDocumentCore(doc);
  const changes = [];
  core.subscribe(change => changes.push(change));
  const patch = {placement: {x: 300}, bounds: {width: 60, height: 70}};
  core.objects.update('inv', patch);
  assert.deepEqual(changes, [{ids: ['inv', 'wire'], reason: 'geometry', revision: 1}]);
  core.objects.update('inv', patch);
  patch.bounds.width = 1;
  patch.placement.x = -1;
  const inv = core.object('inv');
  assert.equal(inv.width, 60);
  assert.deepEqual(inv.bounds, {width: 60, height: 70});
  assert.deepEqual(inv.placement, {x: 300, y: 40, angle: 0});
  assert.deepEqual(core.structure.get('inv'), {kind:'object',id:'inv',placement:inv.placement,bounds:inv.bounds});
  assert.equal(core.hit(359, 109), 'inv');
  assert.deepEqual(core.viewBounds({targets: 'inv'}), {left: 300, top: 40, right: 360, bottom: 110});
  assert.equal(core.revision, 1);

  for (const bounds of [null, {}, {width: 60}, {width: 0, height: 70}, {width: 60, height: Infinity},
    {width: 60, height: 70, x: 10}]) {
    assert.throws(() => core.objects.update('inv', {placement: {y: 200}, bounds}));
  }
  for (const placement of [null, {x: NaN}, {width: 20}]) {
    assert.throws(() => core.objects.update('inv', {placement, bounds: {width: 5, height: 5}}));
  }
  assert.throws(() => core.objects.update('inv', {id: 'replacement'}));
  for (const id of ['roof', 'roof.0.0', 'mppt', 'wire', 'note', 'missing']) {
    assert.throws(() => core.objects.update(id, {bounds: inv.bounds}));
  }
  const tree = createDocumentCore(doc, 'treeView');
  assert.throws(() => tree.objects.update('inv', {bounds: inv.bounds}), /VIEW_PLACEMENT_UNSUPPORTED/);
  assert.equal(changes.length, 1);
  assert.equal(core.revision, 1);
  assert.deepEqual(core.object('inv'), inv);
  assert.deepEqual(doc, authored);
  tree.dispose();
  core.dispose();
  assert.throws(() => core.objects.update('inv', {}), /DISPOSED/);
});

test('connection input slots can be shared across hosts rendering different views', () => {
  for (const view of ['layoutView','treeView']) {
    const c=createDocumentCore(fixture(),view);
    c.objects.updateMany([{objectId:'string', inputs:{caption:'18A'}}]);
    assert.deepEqual(c.values('string'),{caption:'18A'});
    c.dispose();
  }
});

test('sparse grid view binds just its occupied cells and exceptions', () => {
  const source = fixture(), lastRow = 999_999_999_999;
  source.structure = [{...source.structure[0],id:'G',emptyCells:undefined,rows:lastRow+1,
    filledCells:[[0,0],[lastRow,2]]}];
  delete source.structure[0].emptyCells;
  source.appearance = {
    definitions: {
      panel: {elements: [{id: 'body', kind: 'rect', fill: '#123456'}]},
      special: {elements: [{id: 'body', kind: 'rect', fill: '#abcdef'}]},
    },
    layoutView: {scene: [{ref: 'G', definition: 'panel',
      cellOverrides: [{cell: [lastRow, 2], definition: 'special'}]}]},
  };
  const core = createDocumentCore(source);
  assert.deepEqual(core.sequence().map(item => item.id), ['G.0.0', `G.${lastRow}.2`]);
  assert.equal(core.binding(`G.${lastRow}.2`).elements[0].fill, '#abcdef');
  assert.equal(core.binding('G.0.0').elements[0].fill, '#123456');
  core.dispose();
});

test('polyline validates the final style including direct fields over a named line', () => {
  const d=fixture();
  d.appearance.layoutView.scene.push({id:'guide',kind:'polyline',points:[[0,0],[10,10]],definition:'wire',width:'bad'});
  assert.throws(()=>createDocumentCore(d),/INVALID_LINE_DEFINITION/);
});

test('object details separate structural placement, current appearance and accepted inputs in both views', () => {
  const source = fixture();
  source.appearance.layoutView.scene.push({id:'guide',kind:'polyline',definition:'wire',
    points:[[0,0],[10,20]],visible:false,width:2});
  const layout = createDocumentCore(source), tree = createDocumentCore(source,'treeView');
  try {
    for (const core of [layout,tree]) {
      core.objects.update('roof.0.2',{inputs:{output:0,caption:'old',cleared:true},visible:false});
      core.objects.update('roof.0.2',{inputs:{caption:'new',cleared:null}});
      const detail = core.objects.get('roof.0.2');
      assert.deepEqual(detail.structure, {kind:'cell',id:'roof.0.2',gridId:'roof',row:0,column:2,
        placement:{x:114,y:18,angle:0},bounds:{width:40,height:56}});
      assert.deepEqual(detail.structure, core.structure.get('roof.0.2'));
      assert.deepEqual(detail.inputs,{output:0,caption:'new'});
      assert.equal(detail.appearance.kind,'elements');
      assert.equal(detail.appearance.visible,false);
      assert.equal(core.objects.get('roof.0.1'),undefined);
      assert.equal(core.objects.get('missing'),undefined);
      assert.deepEqual(core.objects.get('mppt').structure,{kind:'object',id:'mppt',placement:null});
      assert.deepEqual(core.objects.get('mppt').inputs,{});
      assert.equal(core.objects.get('inv-mppt').inputs,undefined);
      assert.equal(core.objects.get('inv-mppt').appearance,undefined);
      assert.equal(Object.hasOwn(detail.appearance,'placement'),false);
      detail.structure.placement.x=999;
      detail.inputs.output=1;
      detail.appearance.elements[0].fill='changed';
      assert.equal(core.objects.get('roof.0.2').structure.placement.x,114);
      assert.equal(core.objects.get('roof.0.2').inputs.output,0);
      assert.notEqual(core.objects.get('roof.0.2').appearance.elements[0].fill,'changed');
    }
    const panel=layout.objects.get('roof.0.2');
    assert.equal(panel.appearance.elements.find(e=>e.id==='body').fill,'#e6bd67');
    assert.deepEqual(panel.appearance.elements.find(e=>e.id==='bar').frame.heightFraction,{input:'output'});
    assert.equal(tree.objects.get('string').appearance.kind,'elements');
    assert.deepEqual(layout.objects.get('string').appearance,{kind:'line',visible:true,
      style:{width:3,color:'#276fa1',cap:'round',join:'round'}});
    assert.equal(layout.objects.get('mppt').appearance,undefined);
    assert.equal(layout.objects.get('note').structure,undefined);
    assert.deepEqual(layout.objects.get('note').inputs,{});
    assert.equal(tree.objects.get('note'),undefined);
    for (const edge of tree.sequence().filter(item=>item.type==='decoration')) {
      assert.equal(tree.objects.get(edge.id),undefined);
    }
    const guide=layout.objects.get('guide');
    assert.deepEqual(guide,{structure:undefined,inputs:undefined,appearance:{kind:'polyline',visible:false,
      points:[[0,0],[10,20]],style:{width:2,color:'#276fa1',cap:'round',join:'round'}}});
    guide.appearance.points[0][0]=999;
    guide.appearance.style.width=100;
    assert.equal(layout.objects.get('guide').appearance.points[0][0],0);
    assert.equal(layout.objects.get('guide').appearance.style.width,2);
    layout.objects.update('inv',{placement:{x:300},bounds:{width:60,height:70}});
    assert.deepEqual(layout.objects.get('inv').structure,layout.structure.get('inv'));
  } finally { layout.dispose(); tree.dispose(); }
  assert.throws(()=>layout.objects.get('inv'),/DISPOSED/);
});

test('repeated tree nodes expose their common appearance only through the original logical ID', () => {
  const source=fixture();
  source.structure.push({kind:'connection',id:'second',links:[{source:'roof.0.2',target:'roof.1.2'}]});
  source.appearance.treeView.roots.push('second');
  const core=createDocumentCore(source,'treeView');
  try {
    const copies=ids(core).filter(id=>core.selectionId(id)==='roof.0.2');
    assert.equal(copies.length,2);
    const changes=[];
    core.onObjectsChange(change=>changes.push(change));
    core.objects.update('roof.0.2',{inputs:{output:0},visible:false});
    assert.deepEqual(changes,[{revision:1,ids:['roof.0.2']}]);
    for (const id of copies) {
      if (id !== 'roof.0.2') {
        assert.equal(core.objects.get(id),undefined);
        continue;
      }
      const detail=core.objects.get(id);
      assert.equal(detail.structure.id,'roof.0.2');
      assert.deepEqual(detail,core.objects.get('roof.0.2'));
      assert.equal(detail.structure.placement.x,114);
      assert.equal(detail.appearance.visible,false);
    }
  } finally { core.dispose(); }
});

test('authored logical IDs with the private display prefix remain publicly readable', () => {
  const source=fixture();
  source.structure.push({kind:'object',id:'@view/0',placement:null},
    {kind:'connection',id:'second',links:[{source:'roof.0.2',target:'roof.1.2'}]});
  source.appearance.treeView.roots.push('@view/0','second');
  const core=createDocumentCore(source,'treeView');
  try {
    const detail=core.objects.get('@view/0');
    assert.deepEqual(detail.structure,{kind:'object',id:'@view/0',placement:null});
    assert.equal(detail.appearance.kind,'elements');
    assert.deepEqual(detail.inputs,{});
    const copies=ids(core).filter(id=>core.selectionId(id)==='roof.0.2');
    assert.equal(copies.length,2);
    const alias=copies.find(id=>id!=='roof.0.2');
    assert.notEqual(alias,'@view/0');
    assert.equal(core.objects.get(alias),undefined);
    assert.equal(core.objects.get('roof.0.2').structure.id,'roof.0.2');
  } finally { core.dispose(); }
});

test('stored decoration placement rejects unsupported fields', () => {
  for (const field of ['scaleX', 'scaleY', 'other']) {
    for (const value of [1, -1, 0]) {
      const document = {schemaVersion: 1, structure: [], appearance: {
        definitions: {body: {elements: [{id:'body',kind:'rect',fill:'#123456'}]}},
        layoutView: {scene: [{id:'decoration',placement:{x:0,y:0,[field]:value},
          bounds:{width:10,height:10},definition:'body'}]},
      }};
      assert.throws(() => createDocumentCore(document), /INVALID_DECORATION_GEOMETRY/);
    }
  }
});
