import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {createCore,layout,transformPoint} from '../src/core.mjs';
const fixture=()=>JSON.parse(fs.readFileSync(new URL('../examples/small.json',import.meta.url),'utf8'));
test('core imports in Node without DOM or Three; immutable admission, empty/hidden distinction',()=>{const f=fixture(),c=createCore(f.structure,f.appearance);f.structure.objects[0].placement.x=999;assert.equal(c.object('I1').x,180);assert.throws(()=>c.object('G1.0.1'),/UNKNOWN/);assert.ok(c.object('G1.0.2'));assert.equal(c.visible('G1.0.2'),false);assert.equal(c.relation('R1').links.length,3);const o=c.object('G1.0.2'),p=transformPoint(o,20,40);assert.notEqual(c.hit(p.x,p.y),'G1.0.2');c.setVisible('G1.0.2',true);assert.equal(c.hit(p.x,p.y),'G1.0.2');});
test('batch validation atomic; independent input state; explicit null clears but zero persists',()=>{const f=fixture(),c=createCore(f.structure,f.appearance);assert.throws(()=>c.setInputs([{objectId:'I1',inputs:{level:.8}},{objectId:'missing',inputs:{}}]));assert.deepEqual(c.values('I1'),{});c.setInputs([{objectId:'I1',inputs:{level:0,valueText:'0'}}]);assert.equal(c.values('I1').level,0);assert.deepEqual(c.values('E1'),{});c.setInputs([{objectId:'I1',inputs:{level:null}}]);assert.equal(c.values('I1').level,undefined);assert.equal(c.values('I1').valueText,'0');});
test('value dirty excludes other objects; placement includes related relation; IDs stable',()=>{const f=fixture(),c=createCore(f.structure,f.appearance),changes=[];c.subscribe(x=>changes.push(x));c.setInputs([{objectId:'I1',inputs:{level:.4}}]);assert.deepEqual(changes.at(-1).ids,['I1']);c.setPlacement('I1',{x:200});assert.deepEqual(changes.at(-1).ids,['I1','R1']);assert.equal(c.object('G1.0.2').id,'G1.0.2');});
test('display-array order drives topmost object; hidden preserves slot; reversed inputs do not alter sequence',()=>{const f=fixture();f.structure.objects[1].placement=f.structure.objects[0].placement;const c=createCore(f.structure,f.appearance);assert.equal(c.hit(190,30),'E1');c.setVisible('E1',false);assert.equal(c.hit(190,30),'I1');c.setVisible('E1',true);assert.equal(c.hit(190,30),'E1');assert.deepEqual(c.sequence().map(x=>x.id),['R1','G1.0.0','G1.0.2','I1','E1','divider']);});
test('rounded bar uses resolved size; 0 and missing are zero geometry, layout does not mutate structure',()=>{const o={width:40,height:70};assert.equal(layout({inset:4,anchor:'bottom',heightFraction:{input:'level'}},o,{level:.5}).height,31);assert.equal(layout({heightFraction:{input:'level'}},o,{level:0}).height,0);assert.equal(layout({heightFraction:{input:'level'}},o,{}).height,0);assert.equal(o.height,70);});
test('bad endpoints, duplicate IDs, numeric order, grid mismatch fail admission; dispose idempotent',()=>{for(const mutate of [f=>f.structure.relations[0].links[0].target='absent',f=>f.structure.objects[1].id='I1',f=>f.appearance.scene[2].order=1,f=>f.appearance.scene[1].children[0].objectId='I1']){const f=fixture();mutate(f);assert.throws(()=>createCore(f.structure,f.appearance));}const f=fixture(),c=createCore(f.structure,f.appearance);c.dispose();c.dispose();assert.throws(()=>c.values('I1'),/DISPOSED/);});

test('placement cannot alter IDs or shape; selectable=false is respected',()=>{const f=fixture();f.appearance.scene[2].selectable=false;const c=createCore(f.structure,f.appearance);assert.throws(()=>c.setPlacement('I1',{id:'renamed'}),/PLACEMENT_FIELD/);assert.equal(c.object('I1').id,'I1');assert.equal(c.hit(190,30),null);});

test('valid input batches publish once while rejected batches leave values, revision and notifications intact', () => {
  const f = fixture();
  const core = createCore(f.structure, f.appearance);
  const changes = [];
  core.subscribe(change => changes.push(change));
  core.setInputs([
    {objectId: 'I1', inputs: {level: .4, warningVisible: false}},
    {objectId: 'I1', inputs: {valueText: '40 W'}},
    {objectId: 'I1', inputs: {level: 0}},
  ]);
  assert.deepEqual(core.values('I1'), {level: 0, warningVisible: false, valueText: '40 W'});
  assert.deepEqual(changes.map(change => change.ids), [['I1']]);
  assert.equal(core.revision, 1);
  assert.throws(() => core.setInputs([
    {objectId: 'I1', inputs: {level: .7}},
    {objectId: 'missing', inputs: {level: 0}},
  ]), /UNKNOWN_OBJECT/);
  assert.equal(core.revision, 1);
  assert.equal(changes.length, 1);
  assert.equal(core.values('I1').level, 0);
  core.setInputs([{objectId: 'I1', inputs: {level: null}}]);
  assert.deepEqual(core.values('I1'), {warningVisible: false, valueText: '40 W'});
});

test('appearance rejects duplicate scene identities and missing override targets', () => {
  for (const change of [
    appearance => appearance.scene.push(appearance.scene[0]),
    appearance => appearance.scene.push(appearance.scene[1]),
    appearance => { appearance.scene[2].elementOverrides = {missing: {fill: '#000000'}}; },
    appearance => { appearance.scene.at(-1).id = 'I1'; },
  ]) {
    const f = fixture();
    change(f.appearance);
    assert.throws(() => createCore(f.structure, f.appearance), /DUPLICATE_SCENE_ID|INVALID_ELEMENT_OVERRIDE|DECORATION_ID_CONFLICT/);
  }
});

test('malformed override bounds and geometry fail admission instead of first render', () => {
  for (const frame of [null, {width: 'invalid'}, {height: 'Infinity%'}, {margin: {bottom: NaN}}]) {
    const f = fixture();
    const entry = f.appearance.scene[2];
    const id = f.appearance.definitions[entry.definition].elements[0].id;
    entry.elementOverrides = {[id]: {frame}};
    assert.throws(() => createCore(f.structure, f.appearance), /INVALID_ELEMENT_FRAME|INVALID_ELEMENT_INSETS/);
  }
});

test('layout preserves absolute sizes and relative bottom placement within padding and margins', () => {
  const box = layout(
    {width: '50%', height: '50%', heightFraction: {input: 'level'}, inset: 3, margin: {bottom: 2}, anchor: 'bottom'},
    {width: 40, height: 80}, {level: .5},
  );
  assert.deepEqual(box, {x: 11.5, y: 57, width: 17, height: 18});
});

test('input dependencies share definitions and notify only keys with effective changes', () => {
  const f = fixture();
  const core = createCore(f.structure, f.appearance);
  const {bindings} = core.paintPlan();
  assert.equal(bindings.get('G1.0.0').elements, bindings.get('G1.0.2').elements);
  assert.equal(bindings.get('G1.0.0').dependencies, bindings.get('G1.0.2').dependencies);
  const indices = bindings.get('I1').dependencies.get('level');
  assert.deepEqual([...indices].map(index => bindings.get('I1').elements[index].id), ['fill']);
  const notifications = [];
  core.subscribe(change => notifications.push(change));
  core.setInputs([{objectId: 'I1', inputs: {level: .3, valueText: '3 W'}}]);
  core.setInputs([{objectId: 'I1', inputs: {level: .3, valueText: '4 W'}}]);
  assert.deepEqual(notifications[1].keys.get('I1'), ['valueText']);
});
