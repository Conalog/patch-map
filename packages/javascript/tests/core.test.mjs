import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {createDocumentCore} from '../src/core.mjs';
import {layout} from '../src/element-geometry.mjs';
import {transformPoint} from '../src/structure.mjs';
const fixture=()=>JSON.parse(fs.readFileSync(new URL('./fixtures/small.json',import.meta.url),'utf8'));

test('editor changed rows project geometry and metadata without visiting document arrays', () => {
  const source = fixture();
  const core = createDocumentCore(source);
  const events = [];
  core.subscribe(event => events.push(event));
  const row = {...source.structure[0], label: 'updated', attributes: {nested: {value: 2}},
    placement: {x: 500, y: 70, angle: 15}};
  const unreadable = new Proxy([], {get() { throw new Error('unrelated rows visited'); }});
  core.applyEditorDocument({structure: unreadable}, {structure: unreadable}, new Map([[row.id, row]]));
  const fresh = createDocumentCore({...source, structure: [row, ...source.structure.slice(1)]});
  assert.deepEqual(core.structure.get(row.id), fresh.structure.get(row.id));
  assert.deepEqual(new Set(events.at(-1).ids), new Set(['I1', 'R1']));
  assert.deepEqual(events.at(-1).geometryIds, new Set(['I1', 'R1']));
  row.attributes.nested.value = 99;
  assert.equal(core.structure.get(row.id).attributes.nested.value, 2);
  core.applyEditorDocument(source, source, new Map([[row.id, source.structure[0]]]));
  const restored = createDocumentCore(source);
  assert.deepEqual(core.structure.get(row.id), restored.structure.get(row.id));
  restored.dispose();
  core.dispose();
  fresh.dispose();
});

test('editor label changes preserve geometry and grid cell projection', () => {
  const source = fixture();
  const core = createDocumentCore(source);
  const events = [];
  core.subscribe(event => events.push(event));
  const cellBefore = core.object('G1.0.0');
  const objectRow = {...source.structure[0], label: 'object label'};
  const gridRow = {...source.structure.find(row => row.id === 'G1'), label: 'grid label'};
  core.applyEditorDocument(source, source, new Map([[objectRow.id, objectRow], [gridRow.id, gridRow]]));
  assert.equal(core.structure.get('I1').label, 'object label');
  assert.equal(core.structure.get('G1').label, 'grid label');
  assert.deepEqual(core.object('G1.0.0'), cellBefore);
  assert.deepEqual(events[0].ids, ['I1', 'G1']);
  assert.equal(events[0].geometryIds, undefined);
  core.applyEditorDocument(source, source, new Map());
  assert.equal(events.length, 1);
  core.dispose();
});

test('editor changed grid geometry agrees with a fresh projection including incident connections', () => {
  const source = fixture();
  const core = createDocumentCore(source);
  const grid = source.structure.find(row => row.id === 'G1');
  const row = {...grid, label: 'moved grid', placement: {x: 60, y: 100, angle: 80},
    cellBounds: {width: 55, height: 90}, gap: {x: 10, y: 3}};
  const next = {...source, structure: source.structure.map(value => value === grid ? row : value)};
  const fresh = createDocumentCore(next);
  const events = [];
  core.subscribe(event => events.push(event));
  core.applyEditorDocument(source, next, new Map([[row.id, row]]));
  for (const id of ['G1', 'G1.0.0', 'G1.0.2', 'R1']) {
    assert.deepEqual(core.structure.get(id), fresh.structure.get(id));
  }
  assert.deepEqual(events[0].geometryIds, new Set(['G1.0.0', 'R1', 'G1.0.2']));
  core.dispose();
  fresh.dispose();
});

test('rectangle, text and image alpha accept fixed numeric alpha', () => {
  const kinds = ['rect', 'text', 'image'];
  function read(fields) {
    const elements = kinds.map(kind => ({id: kind, kind, ...fields, ...(kind === 'image' ? {asset: 'icon'} : {})}));
    const source = {structure: [
{kind:'object', id:'labels', placement:{x: 0, y: 0}, bounds:{width: 20, height: 20}}
], appearance: {
      assets: {icon: {source: '/icon.svg'}},
      layoutView: {scene: [{ref:'labels', interactive:false, elements}]},
    }};
    const core = createDocumentCore(source);
    try {
      return core.objects.get('labels').appearance.elements.map(element => element.alpha);
    } finally { core.dispose(); }
  }
  for (const alpha of [0, .5, 1]) {
    assert.deepEqual(read({alpha}), [alpha, alpha, alpha]);
  }
  for (const alpha of [-.01, 1.01, Infinity, null, '0.5', {input: ''}]) {
    assert.throws(() => read({alpha}), /INVALID_ELEMENT_ALPHA/);
  }
  assert.throws(() => read({opacity: .5}), /INVALID_ELEMENT_FIELDS/);
});

test('connection and polyline styles round-trip numeric alpha', () => {
  const document = fixture();
  const connection = document.appearance.layoutView.scene.find(row => row.ref === 'R1');
  const polyline = document.appearance.layoutView.scene.find(row => row.ref === 'divider');
  const {ref, visible, ...style} = connection;
  document.appearance.definitions.connection = style;
  for (const key of Object.keys(connection)) delete connection[key];
  Object.assign(connection,{ref,visible,definition:'connection'});
  connection.overrides = {alpha: .25};
  polyline.alpha = 0;
  const core = createDocumentCore(document);
  try {
    assert.equal(core.objects.get('R1').appearance.style.alpha, .25);
    assert.equal(core.objects.get('divider').appearance.style.alpha, 0);
  } finally { core.dispose(); }

  polyline.alpha = {input: 'fade'};
  assert.throws(() => createDocumentCore(document), /INVALID_LINE_DEFINITION/);
  delete polyline.alpha;
  polyline.opacity = .5;
  assert.throws(() => createDocumentCore(document), /INVALID_SCENE_BINDING/);
  delete polyline.opacity;
  connection.overrides = {opacity: .5};
  assert.throws(() => createDocumentCore(document), /INVALID_LINE_DEFINITION/);
});
test('core imports in Node without DOM or Three; immutable admission, empty/hidden distinction',()=>{const f=fixture(),c=createDocumentCore(f);f.structure[0].placement.x=999;assert.equal(c.object('I1').x,180);assert.throws(()=>c.object('G1.0.1'),/UNKNOWN/);assert.ok(c.object('G1.0.2'));assert.equal(c.visible('G1.0.2'),false);assert.equal(c.structure.get('R1').links.length,3);const o=c.object('G1.0.2'),p=transformPoint(o,20,40);assert.notEqual(c.hit(p.x,p.y),'G1.0.2');c.objects.update('G1.0.2', {visible: true});assert.equal(c.hit(p.x,p.y),'G1.0.2');});
test("batch validation atomic; independent element state; explicit null restores authored values but zero persists", () => {

const c=createDocumentCore(fixture()), before=c.objects.get('I1');
assert.throws(()=>c.objects.updateMany([{objectId:'I1',elements:{update: [{id:'fill',frame:{heightFraction:.8}}]}},{objectId:'missing',elements:{update: []}}]));
assert.deepEqual(c.objects.get('I1'),before);
c.objects.update('I1',{elements:{update: [{id:'fill',frame:{heightFraction:0}},{id:'value',text:'0'}]}});
assert.equal(c.elementValues('I1').fill.frame.heightFraction,0);
assert.equal(c.elementValues('E1').value.text,'');
c.objects.update('I1',{elements:{update: [{id:'fill',frame:{heightFraction:null}}]}});
assert.equal(c.elementValues('I1').fill.frame.heightFraction,0);
assert.equal(c.elementValues('I1').value.text,'0');

});
test('value dirty excludes other objects; placement includes related relation; IDs stable',()=>{const f=fixture(),c=createDocumentCore(f),changes=[];c.subscribe(x=>changes.push(x));c.objects.updateMany([{objectId:'I1',elements:{update: [{id:"fill",frame:{heightFraction:.4}}]}}]);assert.deepEqual(changes.at(-1).ids,['I1']);c.objects.update('I1', {placement: {x:200}});assert.deepEqual(changes.at(-1).ids,['I1','R1']);assert.equal(c.object('G1.0.2').id,'G1.0.2');});
test('display-array order drives topmost object; hidden preserves slot; reversed inputs do not alter sequence',()=>{const f=fixture();f.structure[1].placement=f.structure[0].placement;const c=createDocumentCore(f);assert.equal(c.hit(190,30),'E1');c.objects.update('E1', {visible: false});assert.equal(c.hit(190,30),'I1');c.objects.update('E1', {visible: true});assert.equal(c.hit(190,30),'E1');assert.deepEqual(c.sequence().map(x=>x.id),['R1','G1.0.0','G1.0.2','I1','E1','divider']);});
test("rounded bar uses resolved size; 0 and missing are zero geometry, layout does not mutate structure", () => {

const o={width:40,height:70};
assert.equal(layout({inset:4,anchor:'bottom',heightFraction:.5},o).height,31);
assert.equal(layout({heightFraction:0},o).height,0);
assert.equal(layout({},o).height,70);
assert.equal(o.height,70);

});
test('bad endpoints, duplicate IDs, numeric order, grid mismatch fail admission; dispose idempotent',()=>{for(const mutate of [f=>f.structure.find(row=>row.kind==='connection').links[0].target='absent',f=>f.structure[1].id='I1',f=>f.appearance.layoutView.scene[2].order=1,f=>f.appearance.layoutView.scene[1].children[0].ref='I1']){const f=fixture();mutate(f);assert.throws(()=>createDocumentCore(f));}const f=fixture(),c=createDocumentCore(f);c.dispose();c.dispose();assert.throws(()=>c.elementValues('I1'),/DISPOSED/);});

test('placement cannot alter IDs or shape; interactive=false is respected',()=>{const f=fixture();f.appearance.layoutView.scene[2].interactive=false;const c=createDocumentCore(f);assert.throws(()=>c.objects.update('I1', {placement: {id:'renamed'}}),/PLACEMENT_FIELD/);assert.equal(c.object('I1').id,'I1');assert.equal(c.hit(190,30),null);});

test("valid element batches publish once while rejected batches leave values, revision and notifications intact", () => {

const core=createDocumentCore(fixture()),changes=[];
core.subscribe(change=>changes.push(change));
core.objects.updateMany([
 {objectId:'I1',elements:{update: [{id:'fill',frame:{heightFraction:.4}},{id:'status',visible:false}]}},
 {objectId:'I1',elements:{update: [{id:'value',text:'40 W'}]}},
 {objectId:'I1',elements:{update: [{id:'fill',frame:{heightFraction:0}}]}},
]);
assert.equal(core.elementValues('I1').fill.frame.heightFraction,0);
assert.equal(core.elementValues('I1').status.visible,false);
assert.equal(core.elementValues('I1').value.text,'40 W');
assert.deepEqual(changes.map(change=>change.ids),[['I1']]);
assert.equal(core.revision,1);
assert.throws(()=>core.objects.updateMany([
 {objectId:'I1',elements:{update: [{id:'fill',frame:{heightFraction:.7}}]}},
 {objectId:'missing',elements:{update: []}},
]),/UNKNOWN_OBJECT/);
assert.equal(core.revision,1);assert.equal(changes.length,1);
core.objects.update('I1',{elements:{update: [{id:'value',text:null}]}});
assert.equal(core.elementValues('I1').value.text,'');
assert.equal(core.elementValues('I1').status.visible,false);

});

test('appearance rejects duplicate scene identities and missing override targets', () => {
  for (const change of [
    appearance => appearance.layoutView.scene.push(appearance.layoutView.scene[0]),
    appearance => appearance.layoutView.scene.push(appearance.layoutView.scene[1]),
    appearance => { appearance.layoutView.scene[2].overrides = {elements: [{id: 'missing', fill: '#000000'}]}; },
    appearance => appearance.layoutView.scene.push(appearance.layoutView.scene.at(-1)),
  ]) {
    const f = fixture();
    change(f.appearance);
    assert.throws(() => createDocumentCore(f), /DUPLICATE_OR_INVALID_SCENE_ID|UNKNOWN_OVERRIDE_ELEMENT/);
  }
});

test('nested writes publish committed revisions to active subscribers in FIFO order', () => {
  const core = createDocumentCore(fixture());
  const received = [];
  core.subscribe(change => {
    received.push(['first', change.revision]);
    if (change.revision === 1) {
      core.objects.update('I1', {visible: false});
      core.objects.update('I1', {placement: {x: 200}});
    }
  });
  core.subscribe(change => received.push(['second', change.revision]));
  core.objects.updateMany([{objectId: 'I1', elements:{update: [{id:"fill",frame:{heightFraction:.5}}]}}]);
  assert.deepEqual(received, [
    ['first', 1], ['second', 1], ['first', 2], ['second', 2], ['first', 3], ['second', 3],
  ]);
});

test('subscription errors do not strand committed notifications or replay them on the next write', () => {
  const core = createDocumentCore(fixture());
  const received = [];
  const failure = new Error('listener failed');
  const stop = core.subscribe(change => {
    if (change.revision === 1) {
      core.objects.update('I1', {placement: {x: 200}});
      throw failure;
    }
  });
  core.subscribe(change => received.push(change.revision));
  assert.throws(() => core.objects.update('I1', {visible: false}), error => error === failure);
  assert.equal(core.structure.get('I1').placement.x, 200);
  assert.deepEqual(received, [1, 2]);
  stop();
  core.objects.update('I1', {visible: true});
  assert.deepEqual(received, [1, 2, 3]);
});

test('disposing from a subscription cancels remaining and queued notifications', () => {
  const core = createDocumentCore(fixture());
  const received = [];
  core.subscribe(change => {
    received.push(change.revision);
    core.objects.update('I1', {placement: {x: 200}});
    core.dispose();
  });
  core.subscribe(() => assert.fail('disposal must stop delivery'));
  core.objects.update('I1', {visible: false});
  assert.deepEqual(received, [1]);
  assert.throws(() => core.objects.update('I1', {visible: true}), /DISPOSED/);
});

test('a replaced subscription only receives changes committed after it subscribed', () => {
  const core = createDocumentCore(fixture());
  const received = [];
  const observer = change => received.push(change.revision);
  core.subscribe(change => {
    if (change.revision !== 1) return;
    core.objects.update('I1', {placement: {x: 200}});
    assert.equal(stop(), true);
    core.subscribe(observer);
    assert.equal(stop(), false);
    core.objects.update('I1', {placement: {x: 300}});
  });
  const stop = core.subscribe(observer);
  core.objects.update('I1', {visible: false});
  assert.deepEqual(received, [3]);
});

test('malformed override bounds and geometry fail admission instead of first render', () => {
  for (const frame of [null, {width: 'invalid'}, {height: 'Infinity%'}, {inset: {bottom: NaN}}, {inset: {x: '2'}}, {margin: 2}, {inset: 3, margin: {top: 2}}]) {
    const f = fixture();
    const entry = f.appearance.layoutView.scene[2];
    const id = f.appearance.definitions[entry.definition].elements[0].id;
    entry.overrides = {elements: [{id, frame}]};
    assert.throws(() => createDocumentCore(f), /INVALID_ELEMENT_FRAME|INVALID_ELEMENT_INSETS/);
  }
});

test("layout preserves relative bottom placement within asymmetric inset", () => {

const rect=layout({inset:{top:20,right:4,bottom:4,left:4},anchor:'bottom',heightFraction:.5},{width:60,height:80});
assert.deepEqual(rect,{x:4,y:48,width:52,height:28});

});

test("input dependencies share definitions and notify only keys with effective changes", () => {

const core=createDocumentCore(fixture()),plan=core.paintPlan();
assert.equal(plan.bindings.get('G1.0.0').elements,plan.bindings.get('G1.0.2').elements);
assert.equal(plan.bindings.get('G1.0.0').elementIndex,plan.bindings.get('G1.0.2').elementIndex);
const changes=[];core.subscribe(change=>changes.push(change));
core.objects.update('I1',{elements:{update: [{id:'fill',frame:{heightFraction:.3}},{id:'value',text:'3 W'}]}});
core.objects.update('I1',{elements:{update: [{id:'fill',frame:{heightFraction:.3}},{id:'value',text:'4 W'}]}});
assert.deepEqual(changes[1].keys.get('I1'),['value']);

});

test('temporary visibility changes affect picking and paint snapshots while preserving authored data', () => {
  const source = fixture();
  source.structure.push({...source.structure.find(row => row.kind === 'grid'), id: 'empty', filledCells: []});
  delete source.structure.at(-1).emptyCells;
  source.appearance.layoutView.scene.push({ref: 'empty', children: []});
  source.appearance.definitions.unused = {elements: []};
  const authored = structuredClone(source);
  const core = createDocumentCore(source);
  const initial = core.paintPlan();
  const cell = 'G1.0.2';
  const point = transformPoint(core.object(cell), 20, 40);

  core.objects.update(cell, {visible: true});
  core.objects.update('I1', {visible: false});
  core.objects.updateMany([{objectId: cell, elements:{update: [{id:"fill",frame:{heightFraction:.6}}]}}]);
  core.objects.update('I1', {placement: {x: 500}});
  const snapshot = core.paintPlan();
  assert.equal(initial.bindings.get(cell).visible, false);
  assert.equal(snapshot.bindings.get(cell).visible, true);
  assert.equal(snapshot.bindings.get('I1').visible, false);
  assert.equal(core.binding('I1').visible, false);
  assert.equal(core.visible(cell), true);
  assert.equal(core.hit(point.x, point.y), cell);
  snapshot.bindings.get(cell).visible = false;
  snapshot.bindings.get(cell).elements.length = 0;
  snapshot.sequence.reverse();
  assert.equal(core.binding(cell).visible, true);
  assert.ok(core.binding(cell).elements.length > 0);

  core.objects.update(cell, {visible: false});
  core.objects.update('I1', {visible: true});
  core.objects.update(cell,{elements:{update: [{id:'fill',frame:{heightFraction:null}}]}});
  core.objects.update('I1',{placement:{x:180}});
  assert.deepEqual(core.paintPlan(), initial);
  assert.notEqual(core.hit(point.x, point.y), cell);
  assert.deepEqual(source, authored);
});

test('service object changes retain revision FIFO across reentry and isolate immutable logical IDs', () => {
  const core=createDocumentCore(fixture()), observed=[], diagnostic=[];
  core.subscribe(change=>{
    diagnostic.push(change);
    change.ids.length=0;
    change.keys?.clear();
  });
  const stop=core.onObjectsChange(change=>{
    assert.deepEqual(Object.keys(change),['revision','ids']);
    assert.ok(Object.isFrozen(change) && Object.isFrozen(change.ids));
    observed.push(change);
    if (change.revision===1) {
      core.objects.update('I1',{elements:{update: [{id:"fill",frame:{heightFraction:.8}}]}});
      assert.equal(core.elementValues('I1').fill.frame.heightFraction,.8);
    }
  });
  core.objects.update('I1',{elements:{update: [{id:"fill",frame:{heightFraction:.2}}]}});
  assert.deepEqual(observed,[{revision:1,ids:['I1']},{revision:2,ids:['I1']}]);
  assert.equal(diagnostic.length,2);
  assert.equal(stop(),true);
  assert.equal(stop(),false);
  core.objects.update('I1',{elements:{update: [{id:"fill",frame:{heightFraction:0}}]}});
  assert.equal(observed.length,2);
  core.dispose();
  assert.throws(()=>core.onObjectsChange(()=>{}),/DISPOSED/);
});

test('service changes never clone input keys or details and preserve accepted writes after listener errors', () => {
  const core=createDocumentCore(fixture()), received=[], failure=new Error('service failure');
  // Adding service subscriptions must not force the sole renderer to clone its
  // full bulk-input keys map either.
  core.subscribe(()=>{});
  core.onObjectsChange(change=>{
    if(change.revision===1) {
      core.objects.update('I1',{elements:{update: [{id:"fill",frame:{heightFraction:.6}}]}});
      throw failure;
    }
  });
  core.onObjectsChange(change=>received.push(change));
  const clone=globalThis.structuredClone;
  globalThis.structuredClone=()=>assert.fail('input writes or service events cloned details or diagnostic maps');
  try {
    assert.throws(()=>core.objects.updateMany(['I1','E1'],{elements:{update: [{id:"fill",frame:{heightFraction:.4}}]}}),error=>error===failure);
    core.objects.update('I1',{elements:{update: [{id:"fill",frame:{heightFraction:.7}}]}});
  } finally { globalThis.structuredClone=clone; }
  assert.deepEqual(received,[{revision:1,ids:['I1','E1']},{revision:2,ids:['I1']},{revision:3,ids:['I1']}]);
  assert.equal(core.elementValues('I1').fill.frame.heightFraction,.7);
  core.dispose();
});

test('a renderer plus service observer accepts 9336 element patches once without cloning the bulk key map', () => {
  const source=fixture(), grid=source.structure.find(row=>row.kind==='grid');
  Object.assign(grid,{rows:24,columns:389,emptyCells:[]});
  source.appearance.layoutView.scene[1]={ref:'G1',definition:'panel'};
  const core=createDocumentCore(source), ids=core.structure.cellsOf(grid.id), service=[];
  assert.equal(ids.length,9336);
  let raw;
  core.subscribe(change=>{ raw=change; });
  core.onObjectsChange(change=>service.push(change));
  const clone=globalThis.structuredClone;
  let clones=0;
  globalThis.structuredClone=(...args)=>{ clones++; return clone(...args); };
  try { core.objects.updateMany(ids,{elements:{update: [{id:"fill",frame:{heightFraction:.5}},{id:"value",text:'500 W'}]}}); }
  finally { globalThis.structuredClone=clone; }
  assert.equal(clones,0);
  assert.equal(core.revision,1);
  assert.equal(raw.keys.size,9336);
  assert.deepEqual(service,[{revision:1,ids}]);
  assert.equal(core.elementValues(ids.at(-1)).fill.frame.heightFraction,.5);
  core.dispose();
});

test('inset sides merge across named, scene, cell and tree overrides', () => {
  const doc = {structure: [
    {kind: 'grid', id: 'g', placement: {x: 0, y: 0}, cellBounds: {width: 40, height: 80},
      rows: 1, columns: 3, gap: {x: 0, y: 0}},
  ], appearance: {
    definitions: {panel: {elements: [{id: 'mark', kind: 'rect',
      frame: {inset: 3}}]}},
    layoutView: {scene: [{ref: 'g', definition: 'panel',
      overrides: {elements: [{id: 'mark', frame: {inset: {top: 6}}}]},
      cellOverrides: [{cell: [0, 1], overrides: {elements: [{id: 'mark', frame: {inset: {right: 9}}}]}}]}]},
    treeView: {defaultNode: {definition: 'panel', size: {width: 20, height: 30}},
      roots: ['g.0.0'], nodes: [{ref: 'g.0.0', overrides: {elements: [{id: 'mark', frame: {inset: {top: 1}}}]}}]},
  }};
  const original = structuredClone(doc);
  for (const view of ['layoutView', 'treeView']) {
    const core = createDocumentCore(doc, view);
    try {
      const frame = id => core.objects.get(id).appearance.elements[0].frame;
      assert.deepEqual(frame('g.0.0'), {inset: {top: view === 'treeView' ? 1 : 6, right: 3, bottom: 3, left: 3}});
      if (view === 'layoutView') {
        assert.deepEqual(frame('g.0.1').inset, {top: 6, right: 9, bottom: 3, left: 3});
        const {bindings} = core.paintPlan();
        assert.equal(bindings.get('g.0.0').elements, bindings.get('g.0.2').elements);
      }
    } finally { core.dispose(); }
  }
  assert.deepEqual(doc, original);
});

test('direct image URLs are admitted and retired image references are rejected', () => {
  const source = asset => ({structure: [
{kind:'object', id:'icons', placement:{x: 0, y: 0}, bounds:{width: 20, height: 20}}
], appearance: {
    layoutView: {scene: [{ref:'icons', interactive:false, elements: [{id: 'icon', kind: 'image', asset}]}]},
  }});
  const ref = 'https://example.test/icons/warning.svg';
  const core = createDocumentCore(source('/icons/object.svg'));
  try {
    core.objects.update('icons', {elements:{update: [{id:'icon',asset:ref}]}});
    assert.equal(core.elementValues('icons').icon.asset, ref);
    assert.throws(() => core.objects.update('icons', {elements:{update: [{id:'icon',asset:'builtin:warning'}]}}), /UNKNOWN_ASSET/);
  } finally { core.dispose(); }
  assert.throws(() => createDocumentCore(source('builtin:warning')), /UNKNOWN_ASSET/);
  const named = source('warning');
  named.appearance.assets = {warning:{source:'builtin:warning'}};
  assert.throws(() => createDocumentCore(named), /INVALID_ASSET/);
});
