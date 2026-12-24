import assert from 'node:assert/strict';
import test from 'node:test';
import {createDocumentCore} from '../src/core.mjs';
import {liveStyleFields as fields} from '../src/element-patch.mjs';
import {canInterpolateHeightOnGpu, gpuHeightProgress} from '../src/height-motion.mjs';

function fixture() {
  return {structure: [
    {kind: 'grid', id: 'matrix', placement: {x: 0, y: 0}, rows: 1, columns: 2,
      cellBounds: {width: 40, height: 80}},
  ], appearance: {
    definitions: {tile: {elements: [
      {id: 'background', kind: 'rect', fill: '#ffffff'},
      {id: 'bar', kind: 'rect', fill: '#008800', frame: {heightFraction: .4, inset: 4, anchor: 'bottom'}},
      {id: 'value', kind: 'text', text: '40%', font: {size: 12}},
    ]}},
    layoutView: {scene: [{ref: 'matrix', definition: 'tile'}]},
  }};
}

test('explicit style presence is atomic, sparse and cleared on reset or removal', () => {
  const doc = fixture();
  doc.appearance.definitions.tile.elements[0].border = {width: 1, color: '#000000'};
  doc.structure.push({kind:'polyline', id:'line', points:[[0, 0], [10, 10]]});
  doc.appearance.layoutView.scene.push({ref:'line', kind:'line', color:'#112233'});
  const core = createDocumentCore(doc), changes = [], publicChanges = [];
  core.subscribe(change => changes.push(change));
  core.onObjectsChange(change => publicChanges.push(change));
  const id = 'matrix.0.0';
  core.objects.update(id, {elements:{update:[{id:'background', fill:'#ffffff', border:{color:'#000000'}}]}});
  assert.equal(core.styleOverrides(id, 'background'), fields.fill | fields.borderColor);
  assert.deepEqual(changes.at(-1).styleOverrides, new Map([[id, new Set(['background'])]]));
  assert.deepEqual(publicChanges.at(-1).ids, []);
  assert.equal('styleOverrides' in publicChanges.at(-1), false);
  core.objects.update('line', {style:{color:'#112233'}});
  assert.equal(core.styleOverrides('line'), fields.color);
  assert.deepEqual(changes.at(-1).styleOverrides, new Map([['line', new Set([undefined])]]));
  const revision = core.revision;
  assert.throws(() => core.objects.updateMany([
    {objectId:id, elements:{update:[{id:'background', fill:null}]}},
    {objectId:'line', style:{color:42}},
  ]));
  assert.equal(core.revision, revision);
  assert.equal(core.styleOverrides(id, 'background'), fields.fill | fields.borderColor);
  core.objects.updateMany([
    {objectId:id, elements:{update:[{id:'background', fill:null, border:null, alpha:1}]}},
    {objectId:id, elements:{update:[{id:'background', fill:'#ffffff', alpha:null}]}},
    {objectId:'line', style:{color:null}},
  ]);
  assert.equal(core.styleOverrides(id, 'background'), fields.fill);
  assert.equal(core.styleOverrides('line'), 0);
  core.objects.updateMany([
    {objectId:id, elements:{remove:['background']}},
    {objectId:id, elements:{add:[{id:'background', kind:'rect', fill:'#ffffff'}]}},
  ]);
  assert.equal(core.styleOverrides(id, 'background'), 0);
  core.dispose();
});

test('direct updates preserve shared definitions, original document, and unaffected objects', () => {
  const source = fixture(), original = structuredClone(source);
  const core = createDocumentCore(source);
  const before = core.elementValues('matrix.0.1');
  core.objects.update('matrix.0.0', {elements: {update: [
    {id: 'bar', fill: '#ff0000', frame: {heightFraction: 0, inset: {top: 8}}},
    {id: 'value', text: '', visible: false},
  ]}});
  const changed = core.elementValues('matrix.0.0');
  assert.deepEqual(changed.bar.frame, {heightFraction: 0, inset: {top: 8, right: 4, bottom: 4, left: 4}, anchor: 'bottom'});
  assert.equal(changed.value.text, '');
  assert.equal(changed.value.visible, false);
  assert.deepEqual(core.elementValues('matrix.0.1'), before);
  assert.deepEqual(source, original);
  const read = core.objects.get('matrix.0.0');
  read.appearance.elements[1].frame.inset.top = 999;
  assert.equal(core.elementValues('matrix.0.0').bar.frame.inset.top, 8);
});

test('nested null restores authored values and omission retains accepted state', () => {
  const core = createDocumentCore(fixture());
  core.objects.update('matrix.0.0', {elements: {update: [{id: 'bar', fill: 'red', frame: {inset: {top: 12, left: 2}}}]}});
  core.objects.update('matrix.0.0', {elements: {update: [{id: 'bar', fill: null, frame: {inset: {top: null}}}]}});
  let bar = core.elementValues('matrix.0.0').bar;
  assert.equal(bar.fill, '#008800');
  assert.deepEqual(bar.frame.inset, {top: 4, right: 4, bottom: 4, left: 2});
  core.objects.update('matrix.0.0', {elements: {update: [{id: 'bar', frame: null}]}});
  bar = core.elementValues('matrix.0.0').bar;
  assert.deepEqual(bar.frame, {heightFraction: .4, inset: 4, anchor: 'bottom'});
});

test('rectangle radius replaces all corners and resets to the authored radius', () => {
  const source = fixture();
  source.appearance.definitions.tile.elements[0].radius = 6;
  const core = createDocumentCore(source);
  const read = () => core.elementValues('matrix.0.0').background.radius;
  const update = radius => core.objects.update('matrix.0.0', {elements:{update:[{id:'background',radius}]}});
  const corners = {topLeft: 12, topRight: 4, bottomRight: 0, bottomLeft: 8};
  update(corners);
  assert.deepEqual(read(), corners);
  corners.topLeft = 100;
  assert.equal(read().topLeft, 12);
  assert.throws(() => update({topLeft: 4}), /INVALID_RECT_STYLE/);
  assert.throws(() => update({...corners, bottomRight: -1}), /INVALID_RECT_STYLE/);
  assert.equal(read().topLeft, 12);
  update(3);
  assert.equal(read(), 3);
  update(null);
  assert.equal(read(), 6);
  assert.equal(core.elementValues('matrix.0.1').background.radius, 6);
  core.dispose();
});

test('axis inset patches merge and restore individual sides', () => {
  const source = fixture();
  source.appearance.definitions.tile.elements[1].frame.inset = {x: 2, y: 4, right: 7};
  const core = createDocumentCore(source);
  const id = 'matrix.0.0';
  const update = inset => core.objects.update(id, {elements: {update: [{id: 'bar', frame: {inset}}]}});
  const inset = () => core.elementValues(id).bar.frame.inset;
  try {
    update({x: -3, right: 5, top: 8});
    assert.deepEqual(inset(), {top: 8, right: 5, bottom: 4, left: -3});
    update({x: null, y: 0, bottom: 6});
    assert.deepEqual(inset(), {top: 0, right: 7, bottom: 6, left: 2});
    update({y: null, top: 1});
    assert.deepEqual(inset(), {top: 1, right: 7, bottom: 4, left: 2});
    update(null);
    assert.deepEqual(inset(), {top: 4, right: 7, bottom: 4, left: 2});
    assert.deepEqual(core.elementValues('matrix.0.1').bar.frame.inset, inset());
    assert.deepEqual(source.appearance.definitions.tile.elements[1].frame.inset, {x: 2, y: 4, right: 7});
  } finally {core.dispose();}
});

test('batch validation is atomic across objects, nested fields and geometry', () => {
  for (const invalid of [
    {id: 'missing', fill: '#000000'},
    {id: 'bar', kind: 'text'},
    {id: 'bar', frame: {width: Infinity}},
    {id: 'bar', alpha: 2},
    {id: 'bar', frame: {inset: {top: '8'}}},
    {id: 'bar', frame: {inset: {x: NaN, left: 1, right: 2}}},
    {id: 'bar', frame: {inset: {y: undefined}}},
    {id: 'bar', frame: {inset: {x: 3, z: 4}}},
    {id: 'bar', fill: {input: 'color'}},
    {id: 'value', wrap: 'char'},
  ]) {
    const core = createDocumentCore(fixture()), before = core.objects.get('matrix.0.0');
    assert.throws(() => core.objects.updateMany([
      {objectId: 'matrix.0.0', visible: false, elements: {update: [{id: 'bar', fill: '#123456'}]}},
      {objectId: 'matrix.0.1', elements: {update: [invalid]}},
    ]));
    assert.equal(core.revision, 0);
    assert.deepEqual(core.objects.get('matrix.0.0'), before);
  }
});

test('repeated rows merge partial fields and immediate control follows the final height write', () => {
  const core = createDocumentCore(fixture()), events = [];
  core.subscribe(event => events.push(event));
  core.objects.updateMany([
    {objectId: 'matrix.0.0', animate: false, elements: {update: [{id: 'bar', frame: {inset: 3}}]}},
    {objectId: 'matrix.0.0', elements: {update: [{id: 'bar', frame: {heightFraction: .8}}]}},
  ]);
  assert.deepEqual(core.elementValues('matrix.0.0').bar.frame, {heightFraction: .8, inset: 3, anchor: 'bottom'});
  assert.equal(events.length, 1);
  assert.equal(events[0].heightActions.get('matrix.0.0'), 'bar');
  core.objects.updateMany([
    {objectId:'matrix.0.0',animate:false,elements:{update: [{id:'bar',frame:{heightFraction:.5}}]}},
    {objectId:'matrix.0.0',elements:{update: [{id:'bar',fill:'#ff0000'}]}},
  ]);
  assert.equal(events[1].heightActions.get('matrix.0.0').get('bar'), false);
  core.objects.update('matrix.0.0',{animate:false,elements:{update: [{id:'bar',fill:'#0000ff'}]}});
  assert.equal(events[2].heightActions, undefined);

});

test('height rows override only the affected elements’ authored animation policies', () => {
  const source = fixture();
  const {elements} = source.appearance.definitions.tile;
  elements.find(element => element.id === 'bar').animate = false;
  source.appearance.layoutView.scene[0].cellOverrides = [
    {cell: [0, 1], overrides: {elements: [{id: 'bar', animate: true}]}},
  ];
  const core = createDocumentCore(source), events = [];
  core.subscribe(event => events.push(event));
  const [left, right] = ['matrix.0.0', 'matrix.0.1'];
  const bar = {id: 'bar', frame: {heightFraction: .6}};
  const background = {id: 'background', frame: {heightFraction: .6}};
  core.objects.updateMany([left, right], {elements: {update: [bar]}});
  assert.deepEqual(events[0].heightActions, new Map([[left, new Map([['bar', false]])], [right, 'bar']]));
  core.objects.updateMany([
    {objectId: left, animate: false, elements: {update: [bar, background]}},
    {objectId: left, animate: true, elements: {update: [{id: 'bar', frame: null}]}},
  ]);
  assert.deepEqual(events[1].heightActions.get(left), new Map([['bar', true], ['background', false]]));
  core.objects.update(left, {elements: {update: [bar, {id: 'background', frame: {heightFraction: .8}}]}});
  assert.deepEqual(events[2].heightActions.get(left), new Map([['bar', false], ['background', true]]));
  assert.throws(() => core.objects.update(left, {elements: {update: [{id: 'bar', animate: true}]}}), /INVALID_ELEMENT_PATCH/);
  assert.equal(core.revision, 3);
});

test('stored height animation policy accepts only booleans on rectangles', () => {
  const source = fixture();
  const [background, bar, value] = source.appearance.definitions.tile.elements;
  bar.animate = null;
  assert.throws(() => createDocumentCore(source), /INVALID_ELEMENT_ANIMATE/);
  bar.animate = true;
  Object.assign(background, {kind: 'image', asset: '/tile.svg', animate: false});
  delete background.fill;
  assert.throws(() => createDocumentCore(source), /INVALID_ELEMENT_FIELDS/);
  delete background.animate;
  value.animate = false;
  assert.throws(() => createDocumentCore(source), /INVALID_ELEMENT_FIELDS/);
  delete value.animate;
  const core = createDocumentCore(source);
  try {assert.equal(core.elementValues('matrix.0.0').bar.animate, true);}
  finally {core.dispose();}
});

test('only rectangles accept height fractions in definitions, overrides and runtime updates', () => {
  const source = fixture();
  const {definitions, layoutView} = source.appearance;
  const image = {id: 'icon', kind: 'image', asset: '/tile.svg'};
  const text = definitions.tile.elements[2];
  definitions.tile.elements.push(image);
  for (const element of [image, text]) {
    element.frame = {heightFraction: .5};
    assert.throws(() => createDocumentCore(source), /INVALID_ELEMENT_HEIGHT_FRACTION/);
    delete element.frame;
    layoutView.scene[0].overrides = {elements: [{id: element.id, frame: {heightFraction: .5}}]};
    assert.throws(() => createDocumentCore(source), /INVALID_ELEMENT_HEIGHT_FRACTION/);
    delete layoutView.scene[0].overrides;
  }

  const core = createDocumentCore(source);
  const [first, second] = ['matrix.0.0', 'matrix.0.1'];
  try {
    for (const {id} of [image, text]) {
      for (const heightFraction of [.5, null]) {
        assert.throws(() => core.objects.updateMany([
          {objectId: first, elements: {update: [{id: 'bar', frame: {heightFraction: .8}}]}},
          {objectId: second, elements: {update: [{id, frame: {heightFraction}}]}},
        ]), /INVALID_ELEMENT_PATCH/);
      }
    }
    assert.equal(core.revision, 0);
    assert.equal(core.elementValues(first).bar.frame.heightFraction, .4);
    core.objects.update(first, {elements: {update: [{id: 'bar', frame: {heightFraction: .6}},
      ...[image, text].map(({id}) => ({id, frame: {height: 20}}))]}});
    assert.equal(core.elementValues(first).bar.frame.heightFraction, .6);
    assert.equal(core.elementValues(first).icon.frame.height, 20);
    assert.equal(core.elementValues(first).value.frame.height, 20);
  } finally {core.dispose();}
});

test('GPU timer rejects intervals that Float32 shader timestamps cannot represent', () => {
  assert.equal(canInterpolateHeightOnGpu(0, .0005), false);
  assert.equal(canInterpolateHeightOnGpu(2 ** 27, 5), false);
  assert.equal(canInterpolateHeightOnGpu(2 ** 27, 200), true);
  assert.equal(canInterpolateHeightOnGpu(500, 5), true);
  assert.equal(canInterpolateHeightOnGpu(500, Number.MAX_VALUE), false);
});

test('submitted GPU height progress uses quantized start, time and end', () => {
  const start = 2 ** 27;
  assert.equal(canInterpolateHeightOnGpu(start, 24), true);
  assert.equal(gpuHeightProgress(start + 7, start, 24), 0);
  assert.equal(gpuHeightProgress(start + 8, start, 24), 0);
  assert.equal(gpuHeightProgress(start + 17, start + 8, 24), .75);
  assert.equal(gpuHeightProgress(start + 32, start + 8, 24), 1);
});

test('diagnostic element values cannot edit shared authored or accepted values', () => {
  const core = createDocumentCore(fixture());
  try {
    core.elementValues('matrix.0.0').bar.frame.heightFraction = .7;
    core.paintPlan().bindings.get('matrix.0.0').authored[1].frame.heightFraction = .6;
    for (const id of ['matrix.0.0', 'matrix.0.1']) {
      assert.equal(core.elementValues(id).bar.frame.heightFraction, .4);
    }
    assert.equal(core.revision, 0);
    core.objects.update('matrix.0.0', {elements: {update: [{id: 'bar', frame: {heightFraction: .3}}]}});
    core.elementValues('matrix.0.0').bar.frame.heightFraction = .8;
    assert.equal(core.elementValues('matrix.0.0').bar.frame.heightFraction, .3);
    core.objects.update('matrix.0.0', {elements: {update: [{id: 'bar', frame: null}]}});
    assert.equal(core.elementValues('matrix.0.0').bar.frame.heightFraction, .4);
  } finally { core.dispose(); }
});

test('retired input bindings fail both at admission and the public update boundary', () => {
  const source = fixture();
  source.appearance.definitions.tile.elements[1].fill = {input: 'fill'};
  assert.throws(() => createDocumentCore(source), /INVALID_COLOR_TOKEN/);
  const core = createDocumentCore(fixture());
  assert.throws(() => core.objects.update('matrix.0.0', {inputs: {fill: 'red'}}), /INVALID_OBJECT_PATCH/);
  assert.equal(core.revision, 0);
});

test('rectangles reject tint in stored definitions, overrides and runtime updates', () => {
  const source = fixture();
  const bar = source.appearance.definitions.tile.elements[1];
  bar.tint = 0;
  assert.throws(() => createDocumentCore(source), /INVALID_ELEMENT_FIELDS/);
  delete bar.tint;
  const scene = source.appearance.layoutView.scene[0];
  scene.overrides = {elements: [{id: 'bar', tint: '#224466'}]};
  assert.throws(() => createDocumentCore(source), /INVALID_ELEMENT_FIELDS/);
  delete scene.overrides;

  const core = createDocumentCore(source);
  try {
    for (const tint of [0, null]) {
      assert.throws(() => core.objects.updateMany([
        {objectId: 'matrix.0.0', elements: {update: [{id: 'bar', fill: '#000000'}]}},
        {objectId: 'matrix.0.1', elements: {update: [{id: 'bar', tint}]}},
      ]), /INVALID_ELEMENT_PATCH/);
    }
    assert.equal(core.revision, 0);
    assert.equal(core.elementValues('matrix.0.0').bar.fill, '#008800');
  } finally { core.dispose(); }
});


test('clearing an unauthored nested style restores its field default', () => {
  const source=fixture();
  delete source.appearance.definitions.tile.elements[2].font;
  const core=createDocumentCore(source);
  core.objects.update('matrix.0.0',{elements:{update: [{id:'value',font:{size:18}},{id:'bar',border:{width:2,color:'#123456'}}]}});
  core.objects.update('matrix.0.0',{elements:{update: [{id:'value',font:{size:null}},{id:'bar',border:{width:null}}]}});
  const values=core.elementValues('matrix.0.0');
  assert.deepEqual(values.value.font,{});
  assert.deepEqual(values.bar.border,{color:'#123456'});
  core.objects.update('matrix.0.0',{elements:{update: [{id:'bar',border:{color:null}}]}});
  assert.deepEqual(core.elementValues('matrix.0.0').bar.border,{});
});


test('runtime decoration style patches preserve the authored frame context constraints', () => {
  const core=createDocumentCore({structure:[
{kind:'object', id:'note', placement:{x:0,y:0}}
],appearance:{layoutView:{scene:[
    {ref:'note', interactive:false, elements:[{id:'content', kind:'text', text:'Area'}]},
  ]}}});
  assert.throws(() => core.objects.update('note', {elements:{update: [{id:'content',font:{size:'contain'}}]}}), /INVALID_TEXT_FONT_SIZE/);
  for(const patch of [{font:{size:{min:8,max:14}}},{frame:{width:'100%'}},{frame:{width:80},font:{size:{min:8,max:14}}}]) {
    assert.throws(()=>core.objects.update('note',{elements:{update: [{id:'content',...patch}]}}),/TEXT_FONT_FIT_REQUIRES_FRAME_SIZE|FRAME_PERCENT_REQUIRES_BOUNDS/);
    assert.equal(core.revision,0);
  }
  core.objects.update('note',{elements:{update: [{id:'content',frame:{width:80,height:40},font:{size:{min:8,max:14}}}]}});
  assert.deepEqual(core.objects.get('note').appearance.elements[0].font.size,{min:8,max:14});
});

test('partial validation rechecks fit constraints when only a frame changes', () => {
  const core=createDocumentCore(fixture());
  core.objects.update('matrix.0.0',{elements:{update: [{id:'value',font:{size:{min:8,max:14}}}]}});
  const before=core.objects.get('matrix.0.0'),revision=core.revision;
  assert.throws(()=>core.objects.updateMany([
    {objectId:'matrix.0.1',elements:{update: [{id:'bar',fill:'#123456'}]}},
    {objectId:'matrix.0.0',elements:{update: [{id:'value',frame:{width:'auto'}}]}},
    {objectId:'matrix.0.0',elements:{update: [{id:'value',font:{size:12}}]}},
  ]),/TEXT_FONT_FIT_REQUIRES_FRAME_SIZE/);
  assert.equal(core.revision,revision);
  assert.deepEqual(core.objects.get('matrix.0.0'),before);
  assert.equal(core.elementValues('matrix.0.1').bar.fill,'#008800');
  core.objects.update('matrix.0.0',{elements:{update: [{id:'value',font:{size:12},frame:{width:'auto'}}]}});
  assert.equal(core.elementValues('matrix.0.0').value.frame.width,'auto');
});

test('repeated writes that return to accepted state preserve no-op notifications', () => {
  const core=createDocumentCore(fixture()),events=[];
  core.subscribe(e=>events.push(e));
  core.objects.updateMany([
    {objectId:'matrix.0.0',elements:{update: [{id:'bar',frame:{heightFraction:.8,inset:{top:12}}}]}},
    {objectId:'matrix.0.0',elements:{update: [{id:'bar',frame:null}]}},
    {objectId:'matrix.0.1',elements:{update: [{id:'bar',frame:{heightFraction:.7}}]}},
  ]);
  assert.deepEqual(events[0].ids,['matrix.0.1']);
  assert.equal(events[0].keys.has('matrix.0.0'),false);
  assert.deepEqual(core.elementValues('matrix.0.0').bar.frame,{heightFraction:.4,inset:4,anchor:'bottom'});
});

test('image tint resolves authored palette colors and resets independently of the asset', () => {
  const source = fixture();
  source.appearance.palette = {primary:{base:'#0c73bf',light:'#5588cc'}};
  source.appearance.definitions.tile.elements.push({id:'icon',kind:'image',asset:'/icons/warning.svg',tint:{token:'primary.base'}});
  source.appearance.layoutView.scene[0].cellOverrides = [{cell:[0,1],overrides:{elements:[{id:'icon',tint:'#008000'}]}}];
  const invalid = structuredClone(source);
  invalid.appearance.definitions.tile.elements.at(-1).tint = 'not-a-color';
  assert.throws(() => createDocumentCore(invalid), /INVALID_IMAGE_TINT/);
  invalid.appearance.definitions.tile.elements.at(-1).tint = {token:'primary.missing'};
  assert.throws(() => createDocumentCore(invalid), /UNKNOWN_COLOR_TOKEN/);
  const core = createDocumentCore(source);
  let publications = 0;
  core.subscribe(() => publications++);
  try {
    const before = core.objects.get('matrix.0.0');
    for (const tint of ['not-a-color', -1, 'rgba(255, 0, 0, .5)']) {
      assert.throws(() => core.objects.updateMany([
        {objectId:'matrix.0.0',elements:{update: [{id:'bar',fill:'red'}]}},
        {objectId:'matrix.0.1',elements:{update: [{id:'icon',tint}]}},
      ]), /INVALID_IMAGE_TINT/);
      assert.deepEqual(core.objects.get('matrix.0.0'), before);
    }
    assert.equal(publications, 0);
    assert.equal(core.elementValues('matrix.0.0').icon.tint, '#0c73bf');
    core.objects.updateMany(['matrix.0.0','matrix.0.1'], {elements:{update: [{id:'icon',tint:0,asset:'/icons/other.svg'}]}});
    assert.equal(core.elementValues('matrix.0.0').icon.tint, 0);
    core.objects.updateMany(['matrix.0.0','matrix.0.1'], {elements:{update: [{id:'icon',tint:{token:'primary.light'}}]}});
    assert.equal(core.elementValues('matrix.0.0').icon.tint, '#5588cc');
    assert.equal(core.elementValues('matrix.0.1').icon.tint, '#5588cc');
    core.objects.updateMany(['matrix.0.0','matrix.0.1'], {elements:{update: [{id:'icon',tint:null}]}});
    assert.equal(core.elementValues('matrix.0.0').icon.tint, '#0c73bf');
    assert.equal(core.elementValues('matrix.0.1').icon.tint, '#008000');
    assert.equal(core.elementValues('matrix.0.0').icon.asset, '/icons/other.svg');
  } finally { core.dispose(); }
});

test('a natural-size structural text accepts bounds and dependent font updates atomically', () => {
  const core=createDocumentCore({structure:[{kind:'object',id:'title',placement:{x:0,y:0}}],appearance:{layoutView:{scene:[
    {ref:'title',elements:[{id:'text',kind:'text',text:'Area'}]},
  ]}}});
  try {
    core.objects.update('title',{bounds:{width:100,height:30},elements:{update: [{id:'text',font:{size:{min:8,max:14}}}]}});
    assert.deepEqual(core.structure.get('title').bounds,{width:100,height:30});
    assert.deepEqual(core.elementValues('title').text.font.size,{min:8,max:14});
  }finally{core.dispose();}
});

test('asset-less shared image layouts require a source on every bound image and retain per-object null resets', () => {
  const doc={structure:[{kind:'object',id:'a',placement:{x:0,y:0},bounds:{width:20,height:20}}],appearance:{
    definitions:{block:{elements:[{id:'icon',kind:'image'}]}},layoutView:{scene:[
      {ref:'a',definition:'block',overrides:{elements:[{id:'icon',asset:'/authored.svg'}]}},
    ]},
  }};
  const core=createDocumentCore(doc);
  try{
    core.objects.update('a',{elements:{update: [{id:'icon',asset:'/changed.svg'}]}});
    core.objects.update('a',{elements:{update: [{id:'icon',asset:null}]}});
    assert.equal(core.elementValues('a').icon.asset,'/authored.svg');
  }finally{core.dispose();}
  const missing=structuredClone(doc);delete missing.appearance.layoutView.scene[0].overrides;
  assert.throws(()=>createDocumentCore(missing),/IMAGE_ASSET_REQUIRED/);
  const inline=structuredClone(doc);inline.appearance.layoutView.scene=[{ref:'a',elements:[{id:'icon',kind:'image'}]}];
  assert.throws(()=>createDocumentCore(inline),/IMAGE_ASSET_REQUIRED/);
  const invalid=structuredClone(doc);invalid.appearance.definitions.block.elements[0].asset='not-a-source';
  assert.throws(()=>createDocumentCore(invalid),/UNKNOWN_ASSET/);
});
