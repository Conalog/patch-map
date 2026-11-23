import assert from 'node:assert/strict';
import test from 'node:test';
import {convertBlueprint} from '@conalog/patch-map/convert';
import {createDocumentCore} from '../src/core.mjs';
import {layout} from '../src/element-geometry.mjs';

function definitionOf(document, id) {
  const {definitions, layoutView} = document.appearance;
  return definitions[layoutView.scene.find(row => (row.ref ?? row.id) === id).definition];
}

function seed(core, initialInputs) {
  for (const {objectIds, inputs} of initialInputs) core.objects.updateMany(objectIds, {inputs});
}

test('standalone images, labels and rectangles own their placement exactly once', () => {
  const attrs = {x: -580, y: 344, angle: 135, scaleX: -1, alpha: 0.3};
  const size = {width: 100, height: 40};
  const children = [
    {id: 'roof', type: 'image', source: '/roof.png', attrs, size},
    {id: 'label', type: 'text', text: 'Roof', attrs, size,
      style: {fontSize: 12, fontFamily: 'FiraCode', wordWrap: true, fill: '#334455'}},
    {id: 'box', type: 'rect', fill: 'red', attrs, size},
    {id: 'item', type: 'item', attrs, size, components: [
      {id: 'icon', type: 'icon', source: '/roof.png', attrs: {x: 3, y: -7}},
    ]},
  ];
  const before = structuredClone(children);
  const {document, initialInputs, losses} = convertBlueprint({data: {children}});
  const core = createDocumentCore(document);
  try {
    seed(core, initialInputs);
    for (const id of ['roof', 'label', 'box']) {
      const {structure, appearance} = core.objects.get(id);
      assert.deepEqual([structure.placement.x, structure.placement.y], [-580, 344]);
      assert.deepEqual(structure.placement, {x: -580, y: 344, angle: 135});
      const [element] = appearance.elements;
      assert.deepEqual([element.frame.x, element.frame.y], [0, 0]);
      assert.notEqual(element.orientation, 'readable');
      const stored = definitionOf(document, id).elements[0];
      assert.equal(stored.alpha, 0.3);
    }
    const label = core.objects.get('label');
    assert.deepEqual(Object.keys(label.appearance.elements[0]).sort(),
      ['alpha', 'fill', 'fitAlign', 'font', 'frame', 'id', 'kind', 'overflow', 'text', 'visible', 'wrap']);
    assert.equal(label.appearance.elements[0].fitAlign, 'left-top');
    assert.deepEqual(label.appearance.elements[0].font,{size:12});
    assert.equal(label.appearance.elements[0].wrap,'word');
    assert.equal(label.inputs.textFill, '#334455');
    assert.equal(label.inputs.text, 'Roof');
    assert.ok(losses.some(entry => entry.id === 'label' && entry.field.endsWith('.fontFamily')));
    const icon = core.objects.get('item').appearance.elements[0];
    assert.deepEqual([icon.frame.x, icon.frame.y], [3, -7]);
    assert.deepEqual(losses.filter(entry => entry.reason === 'placement scale omitted'),
      ['roof', 'label', 'box', 'item'].map(id => ({id, field: 'attrs', reason: 'placement scale omitted'})));
    assert.deepEqual(children, before);
  } finally { core.dispose(); }
});

test('conversion emits canonical text policies and explicit host overrides without interpreting ignored legacy fields',()=>{
  const source=[{id:'inverter',type:'item',size:{width:40,height:40},components:[
    {id:'name',type:'text',text:'INV01',placement:'top',fontSize:99,style:{fontSize:9}},
    {id:'value',type:'text',fontSize:99,text:'317 W',style:{fontSize:'auto',autoFont:{min:8,max:14},
      wordWrap:true,breakWords:false,wordWrapWidth:'auto',overflow:'hidden'}},
    {id:'omitted',type:'text',fontSize:99,text:'Default'},
  ]}];
  const before=structuredClone(source);
  const {document}=convertBlueprint(source,{componentStyle:(_item,component)=>component.id==='name' ? {
    font:{size:10},wrap:'none',overflow:'ellipsis',fitAlign:'left-top',frame:{height:14},fontSize:72,
  } : {}});
  const [name,value,omitted]=definitionOf(document, 'inverter').elements;
  assert.deepEqual(name.font,{size:{input:'textFontSize',fallback:10}});
  assert.deepEqual(name.overflow,{input:'textOverflow',fallback:'ellipsis'});
  assert.equal(name.fitAlign,'left-top');
  assert.equal(name.frame.height,14);
  assert.deepEqual(value.font,{size:{input:'text2FontSize',fallback:{min:8,max:14}}});
  assert.deepEqual(value.wrap,{input:'text2Wrap',fallback:'word'});
  assert.equal(omitted.font.size.fallback,16);
  assert.ok([name,value,omitted].every(element=>!Object.hasOwn(element,'fontSize')&&!Object.hasOwn(element,'fit')));
  assert.deepEqual(source,before);
  createDocumentCore(document).dispose();
});

test('standalone overflow remains distinct from component style overflow and omitted fixed splits are reported',()=>{
  const {document,losses}=convertBlueprint([
    {id:'title',type:'text',text:'A long title',size:{width:40,height:20},overflow:'ellipsis',style:{fontSize:9}},
    {id:'item',type:'item',size:40,components:[{id:'label',type:'text',text:'ABCD',split:2,
      style:{fontSize:10,overflow:'hidden'}}]},
  ]);
  assert.equal(definitionOf(document, 'title').elements[0].overflow,'ellipsis');
  assert.equal(definitionOf(document, 'item').elements[0].overflow.fallback,'clip');
  assert.ok(losses.some(row=>row.id==='item'&&row.field==='components.label.split'));
  createDocumentCore(document).dispose();
});

test('Pixi text components use tint, default to white, and preserve numeric black',()=>{
  const {document,initialInputs}=convertBlueprint([{id:'item',type:'item',size:40,components:[
    {id:'tint',type:'text',text:'A',tint:'#00ff00',style:{fill:'#ff0000'}},
    {id:'black',type:'text',text:'B',tint:0,style:{fill:'#ff0000'}},
    {id:'fill',type:'text',text:'C',style:{fill:'#ff0000'}},
    {id:'default',type:'text',text:'D'},
  ]}]);
  const core=createDocumentCore(document);
  try {
    seed(core, initialInputs);
    const object=core.objects.get('item');
    assert.deepEqual(object.appearance.elements.map(element=>object.inputs[element.fill.input]),['#00ff00','#000000','#ffffff','#ffffff']);
  } finally { core.dispose(); }
});

test('unsupported standalone style overflow is not imported over the top-level setting',()=>{
  const cases=[
    ['omitted',undefined,'ellipsis','clip',true],
    ['visible','visible','hidden','clip',true],
    ['hidden','hidden','ellipsis','clip',false],
    ['ellipsis','ellipsis','hidden','ellipsis',false],
  ];
  const source=cases.map(([id,overflow,styleOverflow])=>({id,type:'text',text:'A long title',size:{width:40,height:20},
    ...(overflow===undefined ? {} : {overflow}),style:{fontSize:9,overflow:styleOverflow}}));
  const before=structuredClone(source);
  const {document,losses}=convertBlueprint(source);
  for(const [id,,,overflow,loss] of cases) {
    assert.equal(definitionOf(document, id).elements[0].overflow,overflow);
    assert.equal(losses.some(row=>row.id===id&&row.field==='components.content.style.overflow'),loss);
  }
  assert.deepEqual(source,before);
  createDocumentCore(document).dispose();
});

test('unsized standalone text becomes a positioned text decoration with a natural frame',()=>{
  const {document,initialInputs,losses,targets}=convertBlueprint([
    {id:'natural',type:'text',attrs:{x:20,y:16},text:'A title wider than the default frame',
      style:{fontSize:16,autoFont:{min:12,max:24}}},
    {id:'bounded',type:'text',text:'A title',size:{width:160,height:20},style:{fontSize:16}},
  ]);
  assert.deepEqual(document.structure.map(row=>row.id), ['bounded']);
  assert.deepEqual(document.structure[0].bounds,{width:160,height:20});
  assert.deepEqual(document.appearance.layoutView.scene[0],
    {id:'natural',placement:{x:20,y:16,angle:0},definition:'d1',visible:true});
  assert.equal(losses.some(row=>row.field==='size'),false);
  assert.equal(targets.get('natural').size, undefined);
  const core = createDocumentCore(document);
  try {
    seed(core, initialInputs);
    const {appearance,inputs} = core.objects.get('natural');
    const [label] = appearance.elements;
    assert.equal(label.frame.width, undefined);
    assert.equal(label.frame.height, undefined);
    assert.equal(label.font.size, 12);
    assert.equal(label.fitAlign, 'left-top');
    assert.equal(inputs[label.text.input], 'A title wider than the default frame');
    assert.equal(inputs[label.fill.input], '#000000');
  } finally { core.dispose(); }
});

test('Pixi standalone and parent rotations accept radians while child-local rotations report a loss', () => {
  const {document, losses} = convertBlueprint([
    {id:'group', type:'group', attrs:{rotation:Math.PI/2}, children:[
      {id:'title',type:'text',size:{width:120,height:40},attrs:{x:15,y:0,rotation:Math.PI/2},text:'A'},
      {id:'unit',type:'item',size:20,components:[{id:'label',type:'text',text:'PV',attrs:{rotation:Math.PI/2}}]},
    ]},
  ]);
  const [title, unit] = document.structure;
  assert.equal(title.placement.angle, 180);
  assert.ok(Math.abs(title.placement.x) < 1e-10);
  assert.equal(title.placement.y, 15);
  assert.equal(unit.placement.angle, 90);
  assert.ok(!Object.hasOwn(title.attributes, 'rotation'));
  assert.deepEqual(losses.filter(row=>row.field.endsWith('.attrs')).map(row=>[row.id,row.field]),
    [['unit','components.label.attrs']]);
  createDocumentCore(document).dispose();
});

test('Pixi group, owner, component and text style alpha combine into v1 alpha',()=>{
  const {document,losses}=convertBlueprint([
    {id:'title',type:'text',text:'Title',size:{width:40,height:20},style:{fontSize:9,alpha:0}},
    {id:'group',type:'group',attrs:{alpha:.5},children:[
      {id:'item',type:'item',attrs:{alpha:.5},size:40,components:[
        {id:'partial',type:'text',text:'A',attrs:{alpha:.5},style:{alpha:.5}},
        {id:'icon',type:'icon',source:'/status.svg',attrs:{alpha:.5}},
      ]},
      {id:'link',type:'relations',attrs:{alpha:.5},style:{alpha:.5},links:[{source:'item',target:'title'}]},
      {id:'legacy-link',type:'relations',style:{opacity:.5},links:[{source:'title',target:'item'}]},
    ]},
    {id:'opaque',type:'text',text:'B',style:{alpha:1}},
  ]);
  assert.equal(definitionOf(document, 'title').elements[0].alpha,0);
  assert.deepEqual(definitionOf(document, 'item').elements.map(row=>row.alpha),[.0625,.125]);
  assert.equal(definitionOf(document, 'opaque').elements[0].alpha,undefined);
  assert.equal(document.appearance.layoutView.scene.find(row=>row.ref==='link').definition.alpha,.125);
  assert.equal(document.appearance.layoutView.scene.find(row=>row.ref==='legacy-link').definition.alpha,.25);
  assert.ok(!losses.some(row=>row.field.endsWith('.alpha') || row.field.endsWith('.opacity')));
  createDocumentCore(document).dispose();
});

test('converted grid shares input definitions and preserves connections and locally placed cells', () => {
  const source = [
    {id: 'group', type: 'group', attrs: {x: 30, y: -15}, children: [
      {id: 'grid', type: 'grid', attrs: {x: 10, y: 5}, cells: [[1, null, 2]], gap: 2,
        item: {size: 20, components: [
          {id: 'panel-shell', type: 'background', source: {fill: 'white'}},
          {id: 'power-bar', type: 'bar', tint: 'brand'},
          {id: 'reference-bar', type: 'bar', tint: '#003300'},
          {id: 'panel-label', type: 'text', tint: '#002244'},
        ]}},
    ]},
    {id: 'wire', type: 'relations', links: [{source: 'grid.0.0', target: 'grid.0.2', zIndex: 3}]},
  ];
  const {document, initialInputs, targets} = convertBlueprint(source, {
    resolveColor: token => token === 'brand' ? '#ff0000' : token,
  });
  const core = createDocumentCore(document);
  try {
    seed(core, initialInputs);
    assert.deepEqual(core.structure.cellsOf('grid'), ['grid.0.0', 'grid.0.2']);
    assert.deepEqual(core.structure.serialMembersOf('wire'), ['grid.0.0', 'grid.0.2']);
    assert.equal(core.structure.get('grid.0.2').placement.x, 84);
    const bindings = targets.get('grid.0.0').componentBindings;
    assert.equal(bindings, targets.get('grid.0.2').componentBindings);
    assert.deepEqual(bindings.map(({id, inputKeys}) => [id, inputKeys.fill, inputKeys.heightFraction]), [
      ['panel-shell', 'backgroundFill', undefined],
      ['power-bar', 'barFill', 'barHeight'],
      ['reference-bar', 'bar2Fill', 'bar2Height'],
      ['panel-label', 'textFill', undefined],
    ]);
    assert.deepEqual(initialInputs.map(group => group.objectIds), [['grid.0.0', 'grid.0.2']]);
    core.objects.update('grid.0.0', {inputs: {barVisible: false, barFill: '#0000ff', barHeight: 0.6}});
    const first = core.values('grid.0.0');
    assert.deepEqual([first.barVisible, first.barFill, first.barHeight], [false, '#0000ff', 0.6]);
    assert.deepEqual([first.backgroundVisible, first.backgroundFill, first.textFill], [true, '#ffffff', '#002244']);
    assert.deepEqual([first.bar2Visible, first.bar2Fill, first.bar2Height], [true, '#003300', 1]);
    const second = core.values('grid.0.2');
    assert.deepEqual([second.barVisible, second.barFill, second.barHeight], [true, '#ff0000', 1]);
    assert.throws(() => convertBlueprint(document), /legacy blueprint/);
  } finally { core.dispose(); }
});

test('conversion flattens metadata and filters panel-group metadata only', () => {
  const blueprint = [
    {id: 'inverter', type: 'item', attrs: {display: 'inverter', metadata: {
      size: 2, spec: {model: 'inverter-model', capacity: 250}, inverterType: 'string',
    }}},
    {id: 'roof', type: 'grid', cells: [[1, 1]], attrs: {
      x: 10, display: 'panelGroup', label: 'authored', metadata: {
        parent: 'inverter', label: 'nested', size: 2,
        spec: {model: 'panel-model', width: 40, height: 80},
      },
    }, item: {size: {width: 40, height: 80}}},
    {id: 'edge', type: 'item', attrs: {display: 'edge', metadata: {parent: 'inverter'}}},
    {id: 'empty', type: 'item', attrs: {display: 'edge', metadata: {}}},
  ];
  const original = structuredClone(blueprint);
  const {document, targets} = convertBlueprint(blueprint);
  const byId = new Map(document.structure.map(row => [row.id, row]));
  assert.deepEqual(byId.get('roof').attributes, {
    display: 'panelGroup', parent: 'inverter', label: 'authored', spec: {width: 40, height: 80},
  });
  assert.deepEqual(byId.get('roof').cellBounds, {width: 40, height: 80});
  assert.equal(byId.get('roof').placement.x, 10);
  assert.deepEqual(byId.get('inverter').attributes, {
    display: 'inverter', size: 2, spec: {capacity: 250}, inverterType: 'string',
  });
  assert.deepEqual(byId.get('edge').attributes, {display: 'edge', parent: 'inverter'});
  assert.deepEqual(byId.get('empty').attributes, {display: 'edge'});
  assert.deepEqual(blueprint, original);
  assert.equal(targets.get('roof').attrs.metadata.spec.model, 'panel-model');
  const core = createDocumentCore(document);
  try {
    assert.equal(core.structure.parentOf('edge'), 'inverter');
  } finally { core.dispose(); }
});

test('conversion resolves scoped string parents and gives colliding wiring nodes independent IDs', () => {
  const inverter = id => ({id, type: 'item', attrs: {display: 'inverter', metadata: {
    inverterType: 'string', spec: {model: 'legacy-model'}, strings: ['cached-only'],
    wiring: {dcSwitches: [{id: 'dc', name: 'DC1', mppts: [{id: 'mppt', name: 'MPPT1'}]}]},
  }}});
  const string = (id, parent) => ({id, type: 'relations', attrs: {display: 'string', metadata: {parent}},
    links: [{source: 'roof.0.0', target: 'roof.0.1'}]});
  const second = inverter('i2');
  second.attrs.metadata.wiring.dcSwitches[0].mppts.push({id: 'mppt~2'});
  const {document, targets, losses} = convertBlueprint([
    {id: 'roof', type: 'grid', cells: [[1, 1]], item: {size: 20}},
    {id: 'dc', type: 'item'},
    inverter('i1'), second,
    string('s1', 'i1:dc:mppt'), string('s2', 'i2:dc:mppt'), string('direct', 'i1'), string('bare', 'mppt'),
  ]);
  assert.equal(losses.filter(({reason}) => reason.includes('colliding wiring node ID remapped')).length, 3);
  assert.ok(losses.some(({id, field}) => id === 'bare' && field === 'attrs.metadata.parent'));
  assert.deepEqual(document.structure.find(({id}) => id === 'i1').attributes,
    {display: 'inverter', inverterType: 'string'});
  assert.deepEqual(targets.get('i1').attrs.metadata.strings, ['cached-only']);
  assert.equal(targets.get('i1').attrs.metadata.spec.model, 'legacy-model');
  assert.ok(document.appearance.layoutView.scene.every(({ref}) => !ref.includes(':')));
  const core = createDocumentCore(document);
  try {
    for (const [owner, stringId, dc, mppt] of [['i1', 's1', 'dc~2', 'mppt'], ['i2', 's2', 'dc~3', 'mppt~3']]) {
      assert.equal(core.structure.parentOf(dc), owner);
      assert.equal(core.structure.parentOf(mppt), dc);
      assert.equal(core.structure.parentOf(stringId), mppt);
      assert.equal(core.structure.get(mppt).placement, null);
      assert.deepEqual(core.structure.get(mppt).attributes, {display: 'mppt', label: 'MPPT1'});
      assert.deepEqual(core.structure.serialMembersOf(stringId), ['roof.0.0', 'roof.0.1']);
    }
    assert.equal(core.structure.parentOf('mppt~2'), 'dc~3');
    assert.equal(core.structure.parentOf('direct'), 'i1');
    assert.equal(core.structure.parentOf('bare'), undefined);
  } finally { core.dispose(); }
});

test('hierarchy Nano IDs are stable across reconversion and moving a DC switch and an MPPT', () => {
  function makeBlueprint(moved) {
    const dc1 = {id: 'dc1', mppts: moved ? [] : [{id: 'tracker'}]};
    const dc2 = {id: 'dc2', mppts: moved ? [{id: 'tracker'}] : []};
    const inverter = (id, dcSwitches) => ({id, type: 'item', attrs: {display: 'inverter',
      metadata: {inverterType: 'string', wiring: {dcSwitches}}}});
    return [
      {id: 'roof', type: 'grid', cells: [[1, 1]], item: {size: 20}},
      inverter('i1', moved ? [] : [dc1]), inverter('i2', moved ? [dc2, dc1] : [dc2]),
      {id: 'string', type: 'relations', attrs: {display: 'string',
        metadata: {parent: moved ? 'i2:dc2:tracker' : 'i1:dc1:tracker'}},
      links: [{source: 'roof.0.0', target: 'roof.0.1'}]},
    ];
  }
  const original = convertBlueprint(makeBlueprint(false));
  const reparented = convertBlueprint(makeBlueprint(true));
  assert.deepEqual(convertBlueprint(makeBlueprint(false)).document, original.document);
  const hierarchies = original.document.structure.filter(row => row.kind === 'hierarchy');
  assert.equal(hierarchies.length, 4);
  for (const {id, target} of hierarchies) {
    assert.match(id, /^[A-Za-z0-9_-]{21}$/);
    assert.equal(reparented.document.structure.find(row => row.kind === 'hierarchy' && row.target === target)?.id, id);
  }
  for (const [{document, losses}, moved] of [[original, false], [reparented, true]]) {
    assert.deepEqual(losses, []);
    const core = createDocumentCore(document);
    try {
      assert.equal(core.structure.get('dc1').attributes.display, 'dcSwitch');
      assert.equal(core.structure.get('tracker').attributes.display, 'mppt');
      assert.equal(core.structure.parentOf('dc1'), moved ? 'i2' : 'i1');
      assert.equal(core.structure.parentOf('tracker'), moved ? 'dc2' : 'dc1');
      assert.equal(core.structure.parentOf('string'), 'tracker');
    } finally { core.dispose(); }
  }
});

test('conversion reserves authored IDs when allocating hierarchy IDs', () => {
  const source = [
    {id: 'parent', type: 'item'},
    {id: 'child', type: 'item', attrs: {metadata: {parent: 'parent'}}},
  ];
  const baseline = convertBlueprint(source).document.structure.find(row => row.kind === 'hierarchy');
  // Preserve generated IDs across dependency upgrades as well as repeated imports.
  assert.equal(baseline.id, 'iNwP50u0_uzNL6NUI-VVH');
  const blocked = [...source, {id: baseline.id, type: 'item'}];
  const {document, losses} = convertBlueprint(blocked);
  const edge = document.structure.find(row => row.kind === 'hierarchy');
  assert.notEqual(edge.id, baseline.id);
  assert.deepEqual(losses, []);
  assert.deepEqual(convertBlueprint(blocked).document, document);
  const core = createDocumentCore(document);
  try {
    assert.equal(core.structure.get(baseline.id).kind, 'object');
    assert.deepEqual(core.structure.get(edge.id), edge);
  } finally { core.dispose(); }
});

test('duplicate MPPT IDs leave the string connection available and report unresolved hierarchy', () => {
  const {document, losses} = convertBlueprint([
    {id: 'roof', type: 'grid', cells: [[1, 1]], item: {size: 20}},
    {id: 'inv', type: 'item', attrs: {display: 'inverter', metadata: {
      inverterType: 'string',
      wiring: {dcSwitches: [{id: 'dc', mppts: [{id: 'mppt'}, {id: 'mppt'}]}]},
    }}},
    {id: 'str', type: 'relations', attrs: {display: 'string', metadata: {parent: 'inv:dc:mppt'}},
      links: [{source: 'roof.0.0', target: 'roof.0.1'}]},
  ]);
  assert.deepEqual(losses.map(({id, field}) => [id, field]), [
    ['inv', 'attrs.metadata.wiring'], ['str', 'attrs.metadata.parent'],
  ]);
  const core = createDocumentCore(document);
  try {
    assert.equal(core.structure.parentOf('str'), undefined);
    assert.deepEqual(core.structure.serialMembersOf('str'), ['roof.0.0', 'roof.0.1']);
  } finally { core.dispose(); }
});

test('equal definitions share without coupling legacy bindings or per-object inputs', () => {
  const device = (id, text, fontSize = 12, iconId = 'status', textId = 'status:asset:1') => ({
    id, type: 'item', size: 40, components: [
      {id: iconId, type: 'icon', source: '/icon.svg'},
      {id: textId, type: 'text', text, style: {fontSize}},
    ],
  });
  const {document, initialInputs, targets, resolveAsset} = convertBlueprint([
    device('a', 'PV'), device('b', 'PV', 12, 'other-icon', 'other-label'),
    device('c', 'ESS'), device('different', 'PV', 18),
    {id: 'empty', type: 'item', components: []},
  ], {componentStyle: (_owner, component) => component.id === 'other-label'
    ? {frame: {inset: {left: 0, bottom: 0, right: 0, top: 0}, anchor: 'center'}}
    : undefined});
  assert.equal(definitionOf(document, 'a'), definitionOf(document, 'b'));
  assert.equal(definitionOf(document, 'a'), definitionOf(document, 'c'));
  assert.notEqual(definitionOf(document, 'a'), definitionOf(document, 'different'));
  assert.deepEqual(definitionOf(document, 'a').elements.map(({id}) => id), ['e1', 'e2']);
  assert.deepEqual(targets.get('a').componentBindings.map(({id}) => id), ['status', 'status:asset:1']);
  assert.deepEqual(targets.get('b').componentBindings.map(({id}) => id), ['other-icon', 'other-label']);
  assert.deepEqual(initialInputs.map(({objectIds}) => objectIds), [['a', 'b', 'different'], ['c']]);
  for (const [objectId, iconId] of [['a', 'status'], ['b', 'other-icon'], ['c', 'status']]) {
    const binding = targets.get(objectId).componentBindings.find(({id}) => id === iconId);
    assert.equal(binding.variants['/icon.svg'].asset, resolveAsset('/icon.svg'));
  }
  const core = createDocumentCore(document);
  try {
    seed(core, initialInputs);
    core.objects.update('a', {inputs: {text: 'New'}});
    assert.deepEqual(['a', 'b', 'c', 'different'].map(id => core.values(id).text), ['New', 'PV', 'ESS', 'PV']);
  } finally { core.dispose(); }
});

test('host frame and image variants emit v1 fields and bindings only', () => {
  const input = [{id: 'p', type: 'item', components: [{type: 'icon', source: '/icon.svg'}]}];
  const {document, initialInputs, resolveAsset, resolveImageSource, targets} = convertBlueprint(input, {componentStyle: () => ({
    frame: {inset: {left: 2}},
    imageVariants: [{source: '/warning.svg', frame: {inset: {left: 2, right: 3}}}],
  })});
  const elements = definitionOf(document, 'p').elements;
  assert.deepEqual(elements[0].asset, {input:'iconAsset',fallback:'/icon.svg'});
  assert.equal(elements[1].asset, '/warning.svg');
  assert.deepEqual(document.appearance.assets, {});
  assert.equal(resolveAsset('/icon.svg'), '/icon.svg');
  assert.deepEqual(elements[1].tint, {input:'iconTint',fallback:'#ffffff'});
  const [binding] = targets.get('p').componentBindings;
  assert.deepEqual(binding.inputKeys, {visible:'iconVisible',asset:'iconAsset',tint:'iconTint'});
  assert.equal(binding.variants['/warning.svg'].visibleKey, 'iconImage2Visible');
  assert.equal(binding.variants['/warning.svg'].asset, '/warning.svg');
  assert.equal(resolveAsset('/new.svg'), null);
  assert.equal(resolveImageSource({src:'/new.svg'}), '/new.svg');
  assert.deepEqual(elements.map(element => element.frame.inset), [
    {left: 2}, {left: 2, right: 3},
  ]);
  for (const {frame} of elements) {
    assert.deepEqual(Object.keys(frame).sort(), ['anchor', 'height', 'inset', 'width', 'x', 'y']);
  }
  assert.deepEqual(Object.keys(initialInputs[0].inputs), elements.map(element => element.visible.input));
  createDocumentCore(document).dispose();
});

test('equivalent rectangle alpha shares a definition regardless of its source', () => {
  const {document} = convertBlueprint([
    {id: 'fill', type: 'rect', fill: 'rgba(255, 255, 255, 0.5)'},
    {id: 'attrs', type: 'rect', fill: 'white', attrs: {alpha: 0.5}},
  ]);
  assert.equal(definitionOf(document, 'fill'), definitionOf(document, 'attrs'));
  assert.equal(definitionOf(document, 'fill').elements[0].alpha, 0.5);
});

test('conversion registers only shared image sources, including authored fallback references', () => {
  const input = [
    {id: 'plan', type: 'image', source: 'https://example.test/plan.png'},
    {id: 'panel', type: 'grid', cells: [[1, 1]], item: {components: [
      {type: 'background', source: '/panel.png'},
      {type: 'icon', source: 'primary'},
    ]}},
    {id: 'second-panel', type: 'grid', cells: [[1, 1]], item: {components: [
      {id: 'another-bg', type: 'background', source: '/panel.png'},
      {id: 'another-icon', type: 'icon', source: 'primary'},
    ]}},
    {id: 'inverter', type: 'item', components: [{type: 'background', source: 'secondary'}]},
  ];
  const sharedUrl = '/shared.svg';
  const {document, resolveAsset, targets} = convertBlueprint(input, {
    resolveImage: key => ['primary', 'secondary'].includes(key) ? sharedUrl : undefined,
  });
  const [name] = Object.keys(document.appearance.assets);
  assert.deepEqual(document.appearance.assets, {[name]: {source: sharedUrl}});
  const elements = id => definitionOf(document, id).elements;
  assert.equal(elements('plan')[0].asset.fallback, 'https://example.test/plan.png');
  assert.equal(elements('panel')[0].asset, '/panel.png');
  assert.equal(elements('panel'), elements('second-panel'));
  assert.equal(elements('panel')[1].asset.fallback, name);
  assert.equal(elements('inverter')[0].asset, name);
  assert.equal(targets.get('panel.0.0').componentBindings[1].variants.primary.asset, name);
  assert.equal(targets.get('second-panel.0.0').componentBindings[0].variants['/panel.png'].asset, '/panel.png');
  assert.equal(resolveAsset(sharedUrl), name);
  assert.equal(resolveAsset('/panel.png'), '/panel.png');
  createDocumentCore(document).dispose();
});

test('background fills the owner unless the host explicitly supplies an inset', () => {
  const bounds = {width: 60, height: 70};
  const input = [{id: 'inv', type: 'item', size: bounds, padding: 10,
    components: [{type: 'background', source: {fill: 'white'}, margin: 5}]}];
  for (const [style, expected] of [[{}, {x: 0, y: 0, width: 60, height: 70}],
    [{inset: {left: 4, bottom: 2}}, {x: 4, y: 0, width: 56, height: 68}]]) {
    const {document} = convertBlueprint(input, {componentStyle: () => style});
    const [background] = definitionOf(document, 'inv').elements;
    assert.deepEqual(layout(background.frame, bounds), expected);
  }
});

test('Pixi bar and icon placement uses only anchored margins, also after resize', () => {
  const size = {width: 40, height: 80};
  const placements = ['center', 'top', 'bottom', 'left', 'right', 'left-top', 'left-bottom', 'right-top', 'right-bottom', 'none'];
  for (const type of ['bar', 'icon']) {
    const raw = [{id: 'p', type: 'item', size, padding: 3, components: placements.map(placement => ({
      id: placement, type, placement, size: {width: '50%', height: '25%'}, attrs: {x: 1, y: -2},
      margin: {left: 8, right: -2, top: -4, bottom: 5}, source: type === 'bar' ? {fill: 'white'} : '/icon.png',
    }))}];
    const {document, initialInputs} = convertBlueprint(raw);
    const core = createDocumentCore(document);
    try {
      seed(core, initialInputs);
      for (const bounds of [size, {width: 60, height: 70}]) {
        core.objects.update('p', {bounds});
        const object = core.objects.get('p');
        const w = (bounds.width - 6) / 2, h = (bounds.height - 6) / 4;
        for (const [i, element] of object.appearance.elements.entries()) {
          const p = placements[i];
          assert.equal(Object.hasOwn(element.frame, 'margin'), false);
          const x = p === 'none' ? 0 : p.startsWith('left') ? 11 : p.startsWith('right') ? bounds.width - 1 - w : (bounds.width - w)/2;
          const y = p === 'none' ? 0 : p.endsWith('top') ? -1 : p.endsWith('bottom') ? bounds.height - 8 - h : (bounds.height - h)/2;
          assert.deepEqual(layout(element.frame, bounds, object.inputs), {x: x+1, y: y-2, width: w, height: h}, type + '/' + p);
        }
      }
    } finally { core.dispose(); }
  }
});

test('text fits the margin-reduced box and keeps the Pixi center on unanchored axes', () => {
  const size = {width: 40, height: 80};
  const elements = [
    {id: 'body', type: 'background', margin: 13, source: {fill: 'white'}},
    {id: 'value', type: 'text', text: '317 W', size: 1, margin: 4},
    {id: 'asymmetric', type: 'text', text: 'A', margin: {left: 8, top: 2}},
    {id: 'title', type: 'text', text: 'INV', placement: 'top', margin: {top: -18}},
  ];
  const {document} = convertBlueprint([{id: 'p', type: 'item', size, padding: 3, components: elements}]);
  const boxes = definitionOf(document, 'p').elements.map(e => layout(e.frame, size));
  assert.deepEqual(boxes, [
    {x: 0, y: 0, width: 40, height: 80},
    {x: 7, y: 7, width: 26, height: 66},
    {x: 7, y: 4, width: 26, height: 72},
    {x: 3, y: -15, width: 34, height: 92},
  ]);
});

test('conversion omits owner and group scale once per source record while preserving rotation and translation', () => {
  const source = [{id:'group',type:'group',attrs:{x:10,y:20,angle:90,scaleX:2,scaleY:-1},children:[
    {id:'scaled',type:'item',attrs:{x:5,y:0,angle:45,scaleX:-1,scaleY:3},size:20,
      components:[{id:'label',type:'text',text:'A',attrs:{scaleX:2}}]},
    {id:'unit',type:'item',attrs:{scaleX:1,scaleY:1},size:20,components:[]},
    {id:'omitted',type:'item',size:20,components:[]},
  ]}];
  const {document,losses}=convertBlueprint(source);
  const scaled=document.structure.find(row=>row.id==='scaled');
  assert.ok(Math.abs(scaled.placement.x-10)<1e-10);
  assert.equal(scaled.placement.y,25);
  assert.equal(scaled.placement.angle,135);
  assert.deepEqual(losses.filter(row=>row.reason==='placement scale omitted'),[
    {id:'group',field:'attrs',reason:'placement scale omitted'},
    {id:'scaled',field:'attrs',reason:'placement scale omitted'},
  ]);
  assert.ok(losses.some(row=>row.id==='scaled'&&row.field==='components.label.attrs'));
  createDocumentCore(document).dispose();
});

test('legacy built-in icon names resolve to canonical references without registering assets', () => {
  const names = ['device', 'loading', 'object', 'warning', 'wifi'];
  const input = names.map(name => ({id: name, type: 'item', size: 40,
    components: [{id: 'icon', type: 'icon', source: name}]}));
  const result = convertBlueprint(input);
  for (const name of names) {
    const ref = `builtin:${name}`;
    assert.equal(result.resolveAsset(name), ref);
    assert.equal(result.resolveImageSource(name), ref);
    assert.equal(definitionOf(result.document, name).elements[0].asset.fallback, ref);
  }
  assert.equal(Object.keys(result.document.appearance.assets ?? {}).length, 0);
  createDocumentCore(result.document).dispose();

  const override = convertBlueprint(input, {resolveImage: name => `/custom/${name}.svg`});
  assert.equal(override.resolveImageSource('device'), '/custom/device.svg');
  assert.notEqual(definitionOf(override.document, 'device').elements[0].asset.fallback, 'builtin:device');
});
