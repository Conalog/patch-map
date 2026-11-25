import assert from 'node:assert/strict';
import test from 'node:test';
import {convertBlueprint} from '@conalog/patch-map/convert';
import {createDocumentCore} from '../src/core.mjs';
import {layout} from '../src/element-geometry.mjs';

function definitionOf(document, id) {
  const {definitions, layoutView} = document.appearance;
  const entry = layoutView.scene.find(row => (row.ref ?? row.id) === id);
  return typeof entry.definition === 'string' ? definitions[entry.definition] : entry;
}

test('conversion preserves palette keys independently of their default RGB values', () => {
  const brand = 'primary.brand', warning = 'status.alert.warning';
  const panel = (id, tint, borderColor) => ({
    id, type:'item', components:[{
      id:'bar',type:'bar',tint,source:{fill:'white',borderWidth:1,borderColor},
    }],
  });
  const inputs = [
    panel('a',brand,brand), panel('b',warning,brand), panel('c',brand,warning),
    {id:'label',type:'text',text:'Legend',style:{fill:brand}},
    {id:'d',type:'polyline',points:[[0,0],[10,0]]},
    {id:'e',type:'polyline',points:[[0,10],[10,10]]},
    {id:'f',type:'polyline',points:[[0,20],[10,20]],style:{color:'#112233'}},
  ];
  const palette = {
    primary:{brand:'#112233',unused:'#000000'},
    status:{alert:{warning:'#112233',unused:'#334455'},unused:'#445566'},
  };
  const {document, losses} = convertBlueprint(inputs,{palette,lineColor:brand});
  assert.ok(losses.every(loss => loss.id === 'label'));
  assert.deepEqual(document.appearance.palette, {
    primary:{brand:'#112233'},status:{alert:{warning:'#112233'}},
  });
  const scene = new Map(document.appearance.layoutView.scene.map(entry => [entry.ref,entry]));
  assert.deepEqual(scene.get('b').overrides.elements, [{id:'bar',fill:{token:warning}}]);
  assert.deepEqual(scene.get('c').overrides.elements, [{id:'bar',border:{color:{token:warning}}}]);
  assert.equal(scene.get('d').definition, scene.get('e').definition);
  assert.deepEqual(scene.get('d').overrides, {color:{token:brand}});
  assert.deepEqual(scene.get('f').overrides, {color:'#112233'});
  const core = createDocumentCore(document,'layoutView',undefined,{
    primary:{brand:'#228833'},status:{alert:{warning:'#cc8800'}},
  });
  try {
    assert.equal(core.objects.get('b').appearance.elements[0].fill,'#cc8800');
    assert.equal(core.objects.get('c').appearance.elements[0].border.color,'#cc8800');
    assert.equal(core.objects.get('label').appearance.elements[0].fill,'#228833');
    assert.equal(core.objects.get('e').appearance.style.color,'#228833');
    assert.equal(core.objects.get('f').appearance.style.color,'#112233');
  } finally {core.dispose();}
  const equalLines = convertBlueprint(inputs.slice(4,6),{palette,lineColor:brand}).document;
  assert.deepEqual(definitionOf(equalLines,'d').color,{token:brand});
  assert.ok(equalLines.appearance.layoutView.scene.every(entry => entry.overrides === undefined));
  assert.throws(() => convertBlueprint([],{palette:{[brand]:'#112233'}}), /INVALID_PALETTE_KEY:options.palette.primary.brand/);
});

test('conversion bakes non-identity Pixi color combinations and reports the loss of the token', () => {
  const {document, losses} = convertBlueprint([
    {id:'mix',type:'item',components:[
      {id:'shade',type:'bar',source:{fill:'#808080'},tint:'brand'},
      {id:'both',type:'bar',source:{fill:'white'},tint:'brand'},
      {id:'alpha',type:'bar',source:{fill:'#ffffff80'},tint:'brand'},
    ]},
  ],{palette:{brand:'#228833',white:'#ffffff'}});
  const [shade,both,alpha] = definitionOf(document,'mix').elements;
  assert.equal(shade.fill,'#11441a');
  assert.equal(both.fill,'#228833');
  assert.equal(alpha.fill,'#228833');
  assert.equal(alpha.alpha,0.5);
  assert.equal(document.appearance.palette,undefined);
  assert.deepEqual(losses.map(loss => loss.field),[
    'components.shade.source.fill','components.both.source.fill','components.alpha.source.fill',
  ]);
});

test('conversion keeps a coordinate path in structure and shares its line style with a connection', () => {
  const input = [
    {id:'owner', type:'group', attrs:{x:25, y:20, angle:90, alpha:.5}, children:[
      {id:'a', type:'item'},
      {id:'boundary', type:'polyline', label:'Boundary', attrs:{x:3, y:4}, show:false,
        points:[[0,0],[10.123,0],[10.123,2]],
        style:{color:'#123456', width:3, alpha:.5}},
      {id:'b', type:'item', attrs:{x:10}},
      {id:'wire', type:'relations', links:[{source:'a',target:'b'}],
        style:{color:'#654321', width:3, alpha:.5}},
    ]},
  ];
  const {document, losses} = convertBlueprint(input);
  assert.deepEqual(losses, []);
  assert.deepEqual(document.structure.find(row => row.id === 'boundary'), {
    id:'boundary', kind:'polyline', label:'Boundary', points:[[21,23],[21,33.12],[19,33.12]],
  });
  const {scene} = document.appearance.layoutView;
  assert.deepEqual(scene.map(row => row.ref), ['a','boundary','b','wire']);
  assert.deepEqual(scene[1], {ref:'boundary', definition:scene[3].definition, visible:false, overrides:{color:'#123456'}});
  const core = createDocumentCore(document);
  try {
    assert.deepEqual(core.objects.get('boundary').appearance, {
      kind:'polyline', visible:false, style:{color:'#123456', width:3, cap:'butt', join:'miter', alpha:.25},
    });
  } finally {core.dispose();}
});

test('scene omits true defaults while preserving hidden content and selection exclusions', () => {
  const item = id => ({id, type:'item', size:{width:40,height:60}, components:[]});
  const grid = id => ({id, type:'grid', cells:[[1]], item:{size:{width:40,height:60},components:[]}});
  const text = id => ({id, type:'text', text:'Area', style:{fontSize:12}});
  const relation = id => ({id, type:'relations', links:[{source:'a',target:'b'}]});
  const source = [item('a'), item('b'), grid('g'), text('title'), relation('wire'),
    {id:'background',type:'rect',size:{width:40,height:60},fill:'white'},
    {id:'hidden',type:'group',show:false,children:[item('hidden-item'),grid('hidden-grid'),text('hidden-title'),relation('hidden-wire')]},
  ];
  const original = structuredClone(source);
  const {document} = convertBlueprint(source);
  const entries = new Map(document.appearance.layoutView.scene.map(row=>[row.ref??row.id,row]));
  for (const id of ['a','b','g','title','wire','background']) assert.equal(Object.hasOwn(entries.get(id),'visible'),false,id);
  for (const id of ['a','b','g','hidden-item','hidden-grid']) assert.equal(Object.hasOwn(entries.get(id),'selectable'),false,id);
  for (const id of ['hidden-item','hidden-grid','hidden-title','hidden-wire']) assert.equal(entries.get(id).visible,false,id);
  assert.equal(entries.get('background').selectable,false);
  const core = createDocumentCore(document);
  try {
    assert.equal(core.visible('a'),true);
    assert.equal(core.binding('a').selectable,true);
    assert.equal(core.visible('g.0.0'),true);
    assert.equal(core.binding('g.0.0').selectable,true);
    assert.equal(core.visible('hidden-item'),false);
    assert.equal(core.visible('hidden-grid.0.0'),false);
    assert.equal(core.binding('background').selectable,false);
  } finally { core.dispose(); }
  assert.deepEqual(source,original);
});


test('conversion omits display defaults but retains authored content, geometry and bar reset values', () => {
  const input=[{id:'p',type:'item',attrs:{x:0,y:0,angle:0},size:{width:40,height:60},components:[
    {id:'bg',type:'background',source:{type:'rect',fill:'white',radius:0}},
    {id:'power',type:'bar',source:{type:'rect',fill:'white'}},
    {id:'caption',type:'text',text:'',style:{fontSize:14,wordWrap:false,overflow:'hidden'}},
    {id:'status',type:'icon',source:'/status.svg',tint:'white'},
    {id:'default-caption',type:'text',text:'Default'},
    {id:'hidden-status',type:'icon',source:'warning',show:false,tint:'#ff0000',attrs:{alpha:.5}},
  ]}];
  const original=structuredClone(input);
  const {document}=convertBlueprint(input,{componentStyle:()=>({fitAlign:'center'})});
  assert.deepEqual(input,original);
  assert.deepEqual(document.structure[0].placement,{x:0,y:0});
  const elements=Object.fromEntries(definitionOf(document,'p').elements.map(e=>[e.id,e]));
  for (const e of [elements.background,elements.bar,elements.text,elements.icon]) {
    assert.equal(Object.hasOwn(e,'visible'),false,e.id);
    assert.equal(Object.hasOwn(e,'alpha'),false,e.id);
    assert.equal(Object.hasOwn(e.frame,'x'),false,e.id);
    assert.equal(Object.hasOwn(e.frame,'y'),false,e.id);
    assert.equal(Object.hasOwn(e.frame,'inset'),false,e.id);
    assert.equal(e.frame.width,'100%');assert.equal(e.frame.height,'100%');
  }
  assert.equal(Object.hasOwn(elements.background,'radius'),false);
  assert.equal(elements.background.fill,'#ffffff');
  assert.equal(Object.hasOwn(elements.icon,'tint'),false);
  assert.equal(Object.hasOwn(elements.icon.frame,'anchor'),false);
  assert.equal(elements.text.text,'');
  assert.deepEqual(elements.text.font,{size:14});
  assert.deepEqual(elements.text2.font,{size:16});
  for (const key of ['wrap','overflow','fitAlign']) assert.equal(Object.hasOwn(elements.text,key),false);
  assert.equal(elements.bar.frame.anchor,'bottom');
  assert.equal(elements.bar.frame.heightFraction,1);
  assert.equal(elements.icon2.visible,false);
  assert.equal(elements.icon2.alpha,.5);
  assert.equal(Object.hasOwn(elements.icon2,'tint'),false);
  const core=createDocumentCore(document);
  try {
    core.objects.update('p',{elements:[{id:'bar',frame:{heightFraction:.2}},{id:'icon',asset:'/changed.svg'}]});
    core.objects.update('p',{elements:[{id:'bar',frame:{heightFraction:null}},{id:'icon',asset:null}]});
    assert.equal(core.elementValues('p').bar.frame.heightFraction,1);
    assert.equal(core.elementValues('p').icon.tint,undefined);
  } finally {core.dispose();}
});

test('one-use definitions inline without changing element IDs while repeated objects and cells share', () => {
  const panel = (fill,radius=0) => ({size:{width:40,height:60}, components:[{type:'background',source:{type:'rect',fill,radius}}]});
  const {document,targets} = convertBlueprint([
    {id:'title',type:'text',text:'Area',style:{fontSize:12}},
    {id:'image',type:'image',source:'/one-use.png',size:{width:100,height:60}},
    {id:'a',type:'item',...panel('#112233')},
    {id:'b',type:'item',...panel('#112233')},
    {id:'grid',type:'grid',cells:[[1,0,1]],item:panel('#445566')},
    {id:'single-cell',type:'grid',cells:[[0,1]],item:panel('#778899',1)},
  ]);
  const entries = new Map(document.appearance.layoutView.scene.map(row=>[row.ref??row.id,row]));
  for (const id of ['title','image','single-cell']) {
    assert.equal(Object.hasOwn(entries.get(id),'definition'),false,id);
    assert.ok(Array.isArray(entries.get(id).elements),id);
  }
  for (const id of ['a','b','grid']) assert.equal(typeof entries.get(id).definition,'string',id);
  assert.equal(entries.get('a').definition,entries.get('b').definition);
  assert.equal(Object.keys(document.appearance.definitions).length,1);
  const core = createDocumentCore(document);
  try {
    for (const [id,field,value] of [['title','text','Changed'],['image','asset','/updated.png']]) {
      const {elementId} = targets.get(id).componentBindings[0];
      const authored = core.elementValues(id)[elementId][field];
      core.objects.update(id,{elements:[{id:elementId,[field]:value}]});
      assert.equal(core.elementValues(id)[elementId][field],value);
      core.objects.update(id,{elements:[{id:elementId,[field]:null}]});
      assert.equal(core.elementValues(id)[elementId][field],authored);
    }
    const {bindings} = core.paintPlan();
    assert.equal(bindings.get('grid.0.0').elements,bindings.get('grid.0.2').elements);
    assert.equal(bindings.get('a').elements,bindings.get('b').elements);
  } finally { core.dispose(); }
});

test('lines share non-color styles and preserve color overrides, hidden state and independent styles', () => {
  const round = {width:4,cap:'round',join:'round'};
  const line = (id,color,style=round,extra={}) => ({id,type:'relations',style:{...style,color},
    links:[{source:'a',target:'b'}],...extra});
  const {document} = convertBlueprint([
    {id:'a',type:'item'}, {id:'b',type:'item'},
    line('red','#ff0000'), line('green','#00ff00'), line('hidden','#ff0000',round,{show:false}),
    line('wide','#0000ff',{...round,width:8}),
    line('translucent','#0000ff',round,{attrs:{alpha:.5}}),
    line('same-a','#112233',{width:2}), line('same-b','#112233',{width:2}),
  ]);
  const entries = new Map(document.appearance.layoutView.scene.map(row=>[row.ref,row]));
  const shared = entries.get('red').definition;
  assert.equal(typeof shared,'string');
  assert.equal(entries.get('green').definition,shared);
  assert.equal(entries.get('hidden').definition,shared);
  assert.deepEqual(document.appearance.definitions[shared],{kind:'line',...round});
  assert.deepEqual(entries.get('red').overrides,{color:'#ff0000'});
  assert.deepEqual(entries.get('green').overrides,{color:'#00ff00'});
  assert.equal(entries.get('hidden').visible,false);
  for (const id of ['wide','translucent']) {
    assert.equal(Object.hasOwn(entries.get(id),'definition'),false);
    assert.equal(entries.get(id).kind,'line');
  }
  assert.equal(entries.get('same-a').definition,entries.get('same-b').definition);
  assert.equal(document.appearance.definitions[entries.get('same-a').definition].color,'#112233');
  assert.equal(Object.hasOwn(entries.get('same-a'),'overrides'),false);
  // Changing the stored common width changes its group when the document is opened.
  document.appearance.definitions[shared].width=7;
  const core = createDocumentCore(document);
  try {
    assert.equal(core.objects.get('red').appearance.style.width,7);
    assert.equal(core.objects.get('green').appearance.style.width,7);
    assert.equal(core.objects.get('red').appearance.style.color,'#ff0000');
    assert.equal(core.objects.get('green').appearance.style.color,'#00ff00');
    assert.equal(core.objects.get('hidden').appearance.visible,false);
    assert.equal(core.objects.get('wide').appearance.style.width,8);
    assert.equal(core.objects.get('translucent').appearance.style.alpha,.5);
    assert.equal(core.objects.get('same-a').appearance.style.width,2);
  } finally { core.dispose(); }
});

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
  const {document, losses} = convertBlueprint({data: {children}});
  const core = createDocumentCore(document);
  try {
    for (const id of ['roof', 'label', 'box']) {
      const {structure, appearance} = core.objects.get(id);
      assert.deepEqual([structure.placement.x, structure.placement.y], [-580, 344]);
      assert.deepEqual(structure.placement, {x: -580, y: 344, angle: 135});
      const [element] = appearance.elements;
      assert.deepEqual([element.frame?.x ?? 0, element.frame?.y ?? 0], [0, 0]);
      assert.notEqual(element.orientation, 'readable');
      const stored = definitionOf(document, id).elements[0];
      assert.equal(stored.alpha, 0.3);
    }
    const label = core.objects.get('label');
    assert.deepEqual(Object.keys(label.appearance.elements[0]).sort(),
      ['alpha', 'fill', 'fitAlign', 'font', 'frame', 'id', 'kind', 'text', 'wrap']);
    assert.equal(label.appearance.elements[0].fitAlign, 'left-top');
    assert.deepEqual(label.appearance.elements[0].font,{size:12});
    assert.equal(label.appearance.elements[0].wrap,'word');
    assert.equal(label.appearance.elements[0].fill, '#334455');
    assert.equal(label.appearance.elements[0].text, 'Roof');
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
  assert.deepEqual(name.font,{size:10});
  assert.deepEqual(name.overflow,'ellipsis');
  assert.equal(name.fitAlign,'left-top');
  assert.equal(name.frame.height,14);
  assert.deepEqual(value.font,{size:{min:8,max:14}});
  assert.deepEqual(value.wrap,'word');
  assert.equal(omitted.font.size,16);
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
  assert.equal(definitionOf(document, 'item').elements[0].overflow ?? 'clip','clip');
  assert.ok(losses.some(row=>row.id==='item'&&row.field==='components.label.split'));
  createDocumentCore(document).dispose();
});

test('Pixi text components use tint, default to white, and preserve numeric black',()=>{
  const {document}=convertBlueprint([{id:'item',type:'item',size:40,components:[
    {id:'tint',type:'text',text:'A',tint:'#00ff00',style:{fill:'#ff0000'}},
    {id:'black',type:'text',text:'B',tint:0,style:{fill:'#ff0000'}},
    {id:'fill',type:'text',text:'C',style:{fill:'#ff0000'}},
    {id:'default',type:'text',text:'D'},
  ]}]);
  const core=createDocumentCore(document);
  try {
    const object=core.objects.get('item');
    assert.deepEqual(object.appearance.elements.map(element=>element.fill),['#00ff00','#000000','#ffffff','#ffffff']);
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
    assert.equal(definitionOf(document, id).elements[0].overflow ?? 'clip',overflow);
    assert.equal(losses.some(row=>row.id===id&&row.field==='components.content.style.overflow'),loss);
  }
  assert.deepEqual(source,before);
  createDocumentCore(document).dispose();
});

test('standalone text keeps structure identity with bounded or natural content frames',()=>{
  const {document,losses,targets}=convertBlueprint([
    {id:'natural',type:'text',attrs:{x:20,y:16},text:'A title wider than the default frame',
      style:{fontSize:16,autoFont:{min:12,max:24}}},
    {id:'bounded',type:'text',text:'A title',size:{width:160,height:20},style:{fontSize:16}},
  ]);
  assert.deepEqual(document.structure.map(row=>row.id), ['natural','bounded']);
  assert.deepEqual(document.structure[1].bounds,{width:160,height:20});
  assert.deepEqual(document.appearance.layoutView.scene[0],
    {ref:'natural',selectable:false,elements:definitionOf(document,'natural').elements});
  assert.equal(Object.hasOwn(document.appearance.layoutView.scene[0],'definition'),false);
  assert.equal(losses.some(row=>row.field==='size'),false);
  assert.equal(targets.get('natural').size, undefined);
  const core = createDocumentCore(document);
  try {
    const {appearance} = core.objects.get('natural');
    const [label] = appearance.elements;
    assert.equal(label.frame?.width, undefined);
    assert.equal(label.frame?.height, undefined);
    assert.equal(label.font.size, 12);
    assert.equal(label.fitAlign, 'left-top');
    assert.equal(label.text, 'A title wider than the default frame');
    assert.equal(label.fill, '#000000');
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
  assert.deepEqual(title.attributes,{display:'text'});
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
  assert.deepEqual(definitionOf(document, 'item').elements.map(row=>row.alpha),[.06,.13]);
  assert.equal(definitionOf(document, 'opaque').elements[0].alpha,undefined);
  assert.equal(definitionOf(document,'link').alpha,.13);
  assert.equal(definitionOf(document,'legacy-link').alpha,.25);
  assert.ok(!losses.some(row=>row.field.endsWith('.alpha') || row.field.endsWith('.opacity')));
  createDocumentCore(document).dispose();
});

test('converted grid alpha includes group, grid, template and component factors', () => {
  const panel = alpha => ({
    size:20, attrs:{alpha},
    components:[{type:'background', attrs:{alpha:.75}, source:{fill:'red'}}],
  });
  const {document, losses} = convertBlueprint([
    {id:'group',type:'group',attrs:{alpha:.8},children:[
      {id:'grid',type:'grid',attrs:{alpha:.5},cells:[[1,1]],item:panel(.2)},
      {id:'transparent',type:'grid',cells:[[1]],item:panel(0)},
      {id:'object',type:'item',...panel(.5)},
    ]},
  ]);
  assert.deepEqual(losses, []);
  const core = createDocumentCore(document);
  try {
    for (const id of ['grid.0.0','grid.0.1']) assert.equal(core.objects.get(id).appearance.elements[0].alpha,.06);
    assert.equal(core.objects.get('transparent.0.0').appearance.elements[0].alpha,0);
    assert.equal(core.objects.get('object').appearance.elements[0].alpha,.3);
  } finally {core.dispose();}
});

test('conversion rounds the composed authored alpha at the element and line boundary', () => {
  const tint = 'rgba(0, 0, 0, 0.35)';
  const {document} = convertBlueprint([
    {id:'group',type:'group',attrs:{alpha:.1},children:[
      {id:'a',type:'item',components:[
        {id:'status',type:'icon',source:'/icon.svg',attrs:{alpha:.35}},
        {id:'label',type:'text',text:'A',tint,style:{alpha:.35}},
        {id:'fill',type:'background',source:{fill:'rgba(255, 255, 255, 0.35)',borderWidth:1,borderColor:'black'}},
        {id:'below',type:'background',source:{fill:'rgba(255, 255, 255, 0.34999999999999999)'}},
        {id:'percent',type:'background',source:{fill:'rgb(255 255 255 / 35%)'}},
      ]},
      {id:'nested',type:'group',attrs:{alpha:.349},children:[
        {id:'nested-icon',type:'image',source:'/nested.svg',attrs:{alpha:.146}},
      ]},
      {id:'wire',type:'relations',style:{opacity:.35},links:[{source:'a',target:'hex'}]},
    ]},
    {id:'hex',type:'rect',fill:'#ffffff7f',attrs:{alpha:.01}},
    {id:'transparent',type:'rect',fill:'transparent'},
  ]);
  const [image,text,rgba,below,percent] = definitionOf(document,'a').elements;
  assert.deepEqual([image,text,rgba,below,percent].map(element => element.alpha),[.04,.04,.04,.03,.04]);
  assert.equal(text.fill,tint);
  assert.deepEqual(rgba.border,{width:1,color:'black'});
  assert.equal(definitionOf(document,'nested-icon').elements[0].alpha,.01);
  assert.equal(definitionOf(document,'wire').alpha,.04);
  assert.equal(definitionOf(document,'hex').elements[0].alpha,0);
  assert.equal(definitionOf(document,'transparent').elements[0].alpha,0);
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
  const {document, targets} = convertBlueprint(source, {
    resolveColor: token => token === 'brand' ? '#ff0000' : token,
  });
  const core = createDocumentCore(document);
  try {
    assert.deepEqual(core.structure.cellsOf('grid'), ['grid.0.0', 'grid.0.2']);
    assert.deepEqual(core.structure.serialMembersOf('wire'), ['grid.0.0', 'grid.0.2']);
    assert.equal(core.structure.get('grid.0.2').placement.x, 84);
    const bindings = targets.get('grid.0.0').componentBindings;
    assert.equal(bindings, targets.get('grid.0.2').componentBindings);
    assert.deepEqual(bindings.map(({id, elementId}) => [id, elementId]), [
      ['panel-shell', 'background'], ['power-bar', 'bar'],
      ['reference-bar', 'bar2'], ['panel-label', 'text'],
    ]);
    core.objects.update('grid.0.0', {elements:[{id:'bar',visible:false,fill:'#0000ff',frame:{heightFraction:.6}}]});
    const first = core.elementValues('grid.0.0');
    assert.deepEqual([first.bar.visible, first.bar.fill, first.bar.frame.heightFraction], [false, '#0000ff', .6]);
    assert.deepEqual([first.background.visible ?? true, first.background.fill, first.text.fill], [true, '#ffffff', '#002244']);
    assert.deepEqual([first.bar2.visible ?? true, first.bar2.fill, first.bar2.frame.heightFraction], [true, '#003300', 1]);
    const second = core.elementValues('grid.0.2');
    assert.deepEqual([second.bar.visible ?? true, second.bar.fill, second.bar.frame.heightFraction], [true, '#ff0000', 1]);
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
    display: 'panelGroup', parent: 'inverter', spec: {width: 40, height: 80},
  });
  assert.equal(byId.get('roof').label,'authored');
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
      assert.deepEqual(core.structure.get(mppt).attributes, {display: 'mppt'});
      assert.equal(core.structure.get(mppt).label,'MPPT1');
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
    assert.match(id, /^[0-9A-Za-z]{15}$/);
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
  assert.equal(baseline.id, '1p4dbnzpSvqXKID');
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

test('equal definitions share without coupling legacy bindings or per-object element values', () => {
  const device = (id, text, fontSize = 12, iconId = 'status', textId = 'status:asset:1') => ({
    id, type: 'item', size: 40, components: [
      {id: iconId, type: 'icon', source: '/icon.svg'},
      {id: textId, type: 'text', text, style: {fontSize}},
    ],
  });
  const {document, targets} = convertBlueprint([
    device('a', 'PV'), device('b', 'PV', 12, 'other-icon', 'other-label'),
    device('c', 'ESS'), device('different', 'PV', 18),
    {id: 'empty', type: 'item', components: []},
  ], {componentStyle: (_owner, component) => component.id === 'other-label'
    ? {frame: {inset: {left: 0, bottom: 0, right: 0, top: 0}, anchor: 'center'}}
    : undefined});
  assert.equal(definitionOf(document, 'a'), definitionOf(document, 'b'));
  assert.notEqual(definitionOf(document, 'a'), definitionOf(document, 'c'));
  assert.notEqual(definitionOf(document, 'a'), definitionOf(document, 'different'));
  assert.deepEqual(definitionOf(document, 'a').elements.map(({id}) => id), ['icon', 'text']);
  assert.deepEqual(targets.get('a').componentBindings.map(({id}) => id), ['status', 'status:asset:1']);
  assert.deepEqual(targets.get('b').componentBindings.map(({id}) => id), ['other-icon', 'other-label']);
  const [asset] = Object.entries(document.appearance.assets).find(([,entry]) => entry.source === '/icon.svg');
  for (const [objectId, iconId] of [['a', 'status'], ['b', 'other-icon'], ['c', 'status']]) {
    const binding = targets.get(objectId).componentBindings.find(({id}) => id === iconId);
    assert.equal(binding.variants['/icon.svg'].asset, asset);
  }
  const core = createDocumentCore(document);
  try {
    core.objects.update('a', {elements: [{id:'text',text:'New'}]});
    assert.deepEqual(['a', 'b', 'c', 'different'].map(id => core.objects.get(id).appearance.elements.find(element => element.id === 'text').text), ['New', 'PV', 'ESS', 'PV']);
  } finally { core.dispose(); }
});

test('host frame and image variants emit v1 fields and bindings only', () => {
  const input = [{id: 'p', type: 'item', components: [{type: 'icon', source: '/icon.svg'}]}];
  const {document, targets} = convertBlueprint(input, {componentStyle: () => ({
    frame: {inset: {x: 3, left: 2}},
    imageVariants: [{source: '/warning.svg', frame: {inset: {y: 4, top: 7}}}],
  })});
  const elements = definitionOf(document, 'p').elements;
  assert.deepEqual(elements[0].asset, '/icon.svg');
  assert.equal(elements[1].asset, '/warning.svg');
  assert.deepEqual(document.appearance.assets, {});
  assert.equal(Object.hasOwn(elements[1],'tint'),false);
  const [binding] = targets.get('p').componentBindings;
  assert.equal(binding.elementId, 'icon');
  assert.deepEqual(binding.elementIds, ['icon','icon-image2']);
  assert.equal(binding.variants['/icon.svg'].asset, '/icon.svg');
  assert.equal(binding.variants['/warning.svg'].elementId, 'icon-image2');
  assert.equal(binding.variants['/warning.svg'].asset, '/warning.svg');
  assert.deepEqual(elements.map(element => element.frame.inset), [
    {left: 2, right: 3}, {top: 7, bottom: 4},
  ]);
  for (const {frame} of elements) {
    assert.deepEqual(Object.keys(frame).sort(), ['height', 'inset', 'width']);
  }
  createDocumentCore(document).dispose();
});

test('component bindings list emitted elements and keep reserved-looking variant keys', () => {
  const input = [{id:'a',type:'item',components:[
    {id:'missing',type:'background',source:'unresolved'},
    {id:'variant-only',type:'background',source:'unresolved'},
    {id:'primary',type:'icon',source:'__proto__'},
  ]}];
  const result = convertBlueprint(input, {
    resolveImage: key => ({['__proto__']:'/primary.svg', ['constructor']:'/variant.svg'})[key],
    componentStyle: (_item, component) => component.id === 'variant-only'
      ? {imageVariants:[{source:'constructor'}]} : undefined,
  });
  const [missing, variant, primary] = result.targets.get('a').componentBindings;
  assert.equal(missing.elementId,undefined);
  assert.deepEqual(missing.elementIds,[]);
  assert.equal(variant.elementId,undefined);
  assert.deepEqual(variant.elementIds,['background2-image1']);
  assert.equal(primary.elementId,'icon');
  assert.deepEqual(primary.elementIds,['icon']);
  assert.deepEqual(variant.variants.constructor,{elementId:variant.elementIds[0],asset:'/variant.svg'});
  assert.equal(Object.hasOwn(primary.variants,'__proto__'),true);
  assert.deepEqual(primary.variants.__proto__,{elementId:'icon',asset:'/primary.svg'});
  const core = createDocumentCore(result.document);
  try {
    assert.deepEqual(core.binding('a').elements.map(element => element.id),[...variant.elementIds,...primary.elementIds]);
    core.objects.update('a',{elements:[{id:variant.elementIds[0],visible:true}]});
  } finally { core.dispose(); }
});

test('emitted image variants get unique IDs and indexed source diagnostics', () => {
  const input = [{id:'a',type:'item',components:[
    {id:'base',type:'background',source:{fill:'white'}},
    {id:'host',type:'background2'},
    {id:'fallback',type:'background',source:'unresolved-primary'},
  ]}];
  const {document,targets,losses} = convertBlueprint(input, {
    componentStyle: (_item, component) => {
      if (component.id === 'host') return {imageVariants:[{source:'/host.svg'}]};
      if (component.id === 'fallback') return {imageVariants:[{source:'unresolved-variant'},{source:'/fallback.svg'}]};
    },
  });
  const [base,host,fallback] = targets.get('a').componentBindings;
  assert.equal(base.elementId,'background');
  assert.equal(host.elementId,undefined);
  assert.equal(fallback.elementId,undefined);
  assert.deepEqual(host.elementIds,['background2-image1']);
  assert.deepEqual(fallback.elementIds,['background2-image1-2']);
  assert.equal(host.variants['/host.svg'].elementId,host.elementIds[0]);
  assert.equal(fallback.variants['/fallback.svg'].elementId,fallback.elementIds[0]);
  assert.deepEqual(losses.filter(loss => loss.reason === 'unresolved image asset').map(loss => loss.field),[
    'components.fallback.source','components.fallback.imageVariants.0.source',
  ]);
  const core = createDocumentCore(document);
  try {
    assert.deepEqual(core.binding('a').elements.map(element => element.id),[
      base.elementId,...host.elementIds,...fallback.elementIds,
    ]);
    core.objects.update('a',{elements:[{id:fallback.elementIds[0],visible:true}]});
    assert.equal(core.elementValues('a')[host.elementIds[0]].visible,false);
  } finally { core.dispose(); }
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
  const {document, targets} = convertBlueprint(input, {
    resolveImage: key => ['primary', 'secondary'].includes(key) ? sharedUrl : undefined,
  });
  const assets = new Map(Object.entries(document.appearance.assets).map(([name,{source}]) => [source,name]));
  const name = assets.get(sharedUrl), panelAsset = assets.get('/panel.png');
  assert.deepEqual(document.appearance.assets, {[name]:{source:sharedUrl},[panelAsset]:{source:'/panel.png'}});
  const elements = id => definitionOf(document,id).elements;
  assert.equal(elements('plan')[0].asset,'https://example.test/plan.png');
  assert.equal(elements('panel'),elements('second-panel'));
  assert.equal(Object.hasOwn(elements('panel')[0],'asset'),false);
  assert.equal(Object.hasOwn(elements('panel')[1],'asset'),false);
  const core=createDocumentCore(document);
  try{
    assert.equal(core.elementValues('panel.0.0').background.asset,panelAsset);
    assert.equal(core.elementValues('panel.0.0').icon.asset,name);
    assert.equal(core.elementValues('inverter').background.asset,name);
  }finally{core.dispose();}
  assert.equal(targets.get('panel.0.0').componentBindings[1].variants.primary.asset,name);
  assert.equal(targets.get('second-panel.0.0').componentBindings[0].variants['/panel.png'].asset,panelAsset);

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

test('converted bar insets use the shortest symmetric form and retain their geometry', () => {
  const size = {width: 40, height: 80};
  const cases = [
    {padding: 0, inset: undefined, box: {x: 0, y: 0, width: 40, height: 80}},
    {padding: 3, inset: 3, box: {x: 3, y: 3, width: 34, height: 74}},
    {padding: {x: 3, y: 4}, inset: {x: 3, y: 4}, box: {x: 3, y: 4, width: 34, height: 72}},
    {padding: {x: 3, y: 4, top: 8}, inset: {x: 3, top: 8, bottom: 4},
      box: {x: 3, y: 8, width: 34, height: 68}},
    {padding: {top: 2, right: 6, bottom: 8, left: 3}, inset: {top: 2, right: 6, bottom: 8, left: 3},
      box: {x: 3, y: 2, width: 31, height: 70}},
    {padding: {top: 3.001, right: 3.002, bottom: 3.003, left: 3.004},
      inset: 3, box: {x: 3, y: 3, width: 34, height: 74}},
  ];
  const input = cases.map(({padding}, index) => ({id: `p${index}`, type: 'item', size, padding,
    components: [{type: 'bar', source: {fill: 'white'}}]}));
  const {document} = convertBlueprint(input);
  const core = createDocumentCore(document);
  try {
    for (const [index, {inset, box}] of cases.entries()) {
      const {id} = input[index];
      assert.deepEqual(definitionOf(document, id).elements[0].frame.inset, inset);
      assert.deepEqual(layout(core.elementValues(id).bar.frame, size), box);
    }
  } finally {core.dispose();}
});

test('Pixi bar and icon placement uses only anchored margins, also after resize', () => {
  const size = {width: 40, height: 80};
  const placements = ['center', 'top', 'bottom', 'left', 'right', 'left-top', 'left-bottom', 'right-top', 'right-bottom', 'none'];
  for (const type of ['bar', 'icon']) {
    const raw = [{id: 'p', type: 'item', size, padding: 3, components: placements.map(placement => ({
      id: placement, type, placement, size: {width: '50%', height: '25%'}, attrs: {x: 1, y: -2},
      margin: {left: 8, right: -2, top: -4, bottom: 5}, source: type === 'bar' ? {fill: 'white'} : '/icon.png',
    }))}];
    const {document} = convertBlueprint(raw);
    const core = createDocumentCore(document);
    try {
      for (const bounds of [size, {width: 60, height: 70}]) {
        core.objects.update('p', {bounds});
        const object = core.objects.get('p');
        const w = (bounds.width - 6) / 2, h = (bounds.height - 6) / 4;
        for (const [i, element] of object.appearance.elements.entries()) {
          const p = placements[i];
          assert.equal(Object.hasOwn(element.frame, 'margin'), false);
          const x = p === 'none' ? 0 : p.startsWith('left') ? 11 : p.startsWith('right') ? bounds.width - 1 - w : (bounds.width - w)/2;
          const y = p === 'none' ? 0 : p.endsWith('top') ? -1 : p.endsWith('bottom') ? bounds.height - 8 - h : (bounds.height - h)/2;
          assert.deepEqual(layout(element.frame, bounds), {x: x+1, y: y-2, width: w, height: h}, type + '/' + p);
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
  const core = createDocumentCore(document);
  try {
    const boxes = core.objects.get('p').appearance.elements.map(element => layout(element.frame, size));
    assert.deepEqual(boxes, [
      {x: 0, y: 0, width: 40, height: 80},
      {x: 7, y: 7, width: 26, height: 66},
      {x: 7, y: 4, width: 26, height: 72},
      {x: 3, y: -15, width: 34, height: 92},
    ]);
  } finally {core.dispose();}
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
  const core=createDocumentCore(result.document);
  for (const name of names) {
    const ref = `builtin:${name}`;
    assert.equal(result.targets.get(name).componentBindings[0].variants[name].asset, ref);
    assert.equal(core.objects.get(name).appearance.elements[0].asset, ref);
  }
  assert.equal(Object.keys(result.document.appearance.assets ?? {}).length, 0);
  core.dispose();

  const override = convertBlueprint(input, {resolveImage: name => `/custom/${name}.svg`});
  assert.equal(override.targets.get('device').componentBindings[0].variants.device.asset, '/custom/device.svg');
  const custom = createDocumentCore(override.document);
  try {
    assert.equal(custom.objects.get('device').appearance.elements[0].asset, '/custom/device.svg');
  } finally {custom.dispose();}
});

test('legacy images retain source colors and report non-white tint once without resolving it', () => {
  const seen=[];
  const {document,losses} = convertBlueprint([{id:'p',type:'item',components:[
    {id:'status',type:'icon',source:'builtin:warning',tint:'removed.theme.color'},
    {id:'white',type:'icon',source:'builtin:wifi',tint:0xffffff},
    {id:'background',type:'background',source:'/background.svg',tint:0},
    {id:'bar',type:'bar',tint:'#123456'},
  ]}], {resolveColor:value=>{seen.push(value);return value;},
    componentStyle:()=>({imageVariants:[{source:'builtin:loading'}]})});
  const images=definitionOf(document,'p').elements.filter(e=>e.kind==='image');
  assert.ok(images.length>3);
  assert.ok(images.every(e=>!Object.hasOwn(e,'tint')));
  assert.equal(seen.includes('removed.theme.color'),false);
  assert.deepEqual(losses.filter(l=>l.field.endsWith('.tint')).map(l=>l.field),
    ['components.status.tint','components.background.tint']);
  assert.equal(definitionOf(document,'p').elements.find(e=>e.id==='bar').fill,'#123456');
  createDocumentCore(document).dispose();
});

test('legacy image variant tint is omitted and reported', () => {
  const {document,losses} = convertBlueprint([{id:'p',type:'item',components:[
    {id:'status',type:'icon',source:'/status.svg'},
  ]}], {componentStyle: () => ({imageVariants:[
    {source:'/warning.svg',tint:0xff0000},
    {source:'/ready.svg',tint:0xffffff},
  ]})});
  assert.ok(definitionOf(document,'p').elements.every(element => !Object.hasOwn(element,'tint')));
  assert.deepEqual(losses,[{
    id:'p',field:'components.status.imageVariants.0.tint',
    reason:'Image tint is not supported; source image colors are preserved',
  }]);
});

test('all standalone primitives retain structure identity, attributes, hierarchy and connection endpoints', () => {
  const input=[
    {id:'device',type:'item',size:40},
    {id:'title',type:'text',text:'Area',attrs:{x:10,y:20,metadata:{parent:'device',display:'caption',note:'keep'}}},
    {id:'backdrop',type:'image',source:'/map.png',size:{width:100,height:60}},
    {id:'box',type:'rect',fill:'white',size:20},
    {id:'wire',type:'relations',links:[{source:'title',target:'box'}]},
  ];
  const {document,losses}=convertBlueprint(input);
  const core=createDocumentCore(document);
  try {
    for(const id of ['title','backdrop','box']) {
      assert.equal(core.structure.get(id).kind,'object');
      assert.equal(core.binding(id).selectable,false);
      assert.equal(core.objects.get(id).appearance.elements[0].id, {title:'text',backdrop:'image',box:'rect'}[id]);
      assert.equal(document.appearance.layoutView.scene.some(e=>e.id===id),false);
    }
    assert.deepEqual(core.structure.get('title').attributes,{parent:'device',display:'text',note:'keep'});
    assert.deepEqual(core.structure.get('box').attributes,{display:'rect'});
    assert.equal(document.structure.find(row=>row.id==='backdrop').attributes,undefined);
    assert.equal(core.structure.parentOf('title'),'device');
    assert.deepEqual(core.structure.connectionsOf('title'),['wire']);
    assert.equal(losses.some(e=>e.field.endsWith('.parent')||e.field==='links'),false);
    core.objects.update('title',{bounds:{width:80,height:24}});
    assert.deepEqual(core.structure.get('title').bounds,{width:80,height:24});
  }finally{core.dispose();}
});

test('conversion rounds numeric data to two decimal places without changing source, strings or shared bindings', () => {
  const input=[{id:'p1.2345',type:'item',attrs:{x:1.005,y:-1.235,metadata:{amount:1.2345}},
    size:{width:100.555,height:60.444},components:[
      {type:'text',text:'1.2345',style:{fontSize:12.345}},
      {type:'icon',source:'/1.2345.svg'},
    ]}];
  const original=structuredClone(input);
  const {document,targets}=convertBlueprint(input);
  const row=document.structure[0];
  assert.deepEqual(row.placement,{x:1.01,y:-1.24});
  assert.deepEqual(row.bounds,{width:100.56,height:60.44});
  assert.equal(row.attributes.amount,1.23);
  assert.equal(row.id,'p1.2345');
  const es=definitionOf(document,row.id).elements;
  assert.equal(es[0].font.size,12.35);assert.equal(es[0].text,'1.2345');
  assert.equal(es[1].asset,'/1.2345.svg');
  assert.equal(targets.get(row.id).componentBindings[0].frameWidth,100.56);
  assert.deepEqual(input,original);
  assert.throws(()=>convertBlueprint([{id:'tiny',type:'rect',size:.001}]),/rounds to zero/);
  assert.throws(()=>convertBlueprint([{id:'tiny-font',type:'text',text:'A',style:{fontSize:.001}}]),/rounds to zero/);
  const core=createDocumentCore(document);
  try {core.objects.update(row.id,{placement:{x:1.234567}});assert.equal(core.structure.get(row.id).placement.x,1.234567);}
  finally{core.dispose();}
});

test('conversion rounds decimal ties symmetrically across magnitudes and exponent notation', () => {
  for (const [input,expected] of [[1.005,1.01],[10.075,10.08],[-10.075,-10.08],
    [100.005,100.01],[-100.005,-100.01],[1.234999,1.23],[1.235001,1.24],
    [.024999999999999998,.02],[-.024999999999999998,-.02],
    [.025000000000000005,.03],[-.025000000000000005,-.03],
    [9.995,10],[-9.995,-10],[5e-3,.01],[-5e-3,-.01],[5e-7,0],
    [1e20,1e20],[-0,0]]) {
    const {document}=convertBlueprint([{id:'p',type:'rect',size:40,attrs:{x:input,y:0},fill:'white'}]);
    assert.equal(document.structure[0].placement.x,expected,String(input));
  }
});

test('conversion preserves signed rotation ties through composition and turn normalization', () => {
  const item = (id, angle) => ({id,type:'item',attrs:{angle}});
  const {document} = convertBlueprint([
    item('positive',.005),item('negative',-.015),item('wrapped',359.995),
    item('below',.024999999999999998),item('above',.025000000000000005),
    {id:'group',type:'group',attrs:{angle:.03},children:[item('nested',.005)]},
  ]);
  assert.deepEqual(document.structure.map(row => row.placement.angle),[.01,-.02,-.01,.02,.03,.04]);
});

test('cardinal parent rotations keep decimal translation ties exact', () => {
  const cases = [[0,{x:.01,y:1}],[-360,{x:.01,y:1}],[90,{x:-1,y:.01,angle:90}],
    [-90,{x:1,y:-.01,angle:-90}],[180,{x:-.01,y:-1,angle:180}]];
  for (const [angle,expected] of cases) {
    const {document} = convertBlueprint([{id:'group',type:'group',attrs:{angle},children:[
      {id:'child',type:'item',attrs:{x:.005,y:1}},
    ]}]);
    assert.deepEqual(document.structure[0].placement,expected);
  }
});

test('nested cardinal translations distinguish exact ties from their decimal neighbors', () => {
  const cases = [
    {angle:0,axis:'x',direction:1},
    {angle:90,axis:'y',direction:-1},
    {angle:180,axis:'x',direction:-1},
    {angle:-90,axis:'y',direction:1},
    {angle:360,axis:'x',direction:1},
  ];
  for (const {angle,axis,direction} of cases) for (const sign of [-1,1]) {
    for (const [offset,expected] of [[.021999999999999995,.02],[.022,.03],[.022000000000000002,.03]]) {
      const {document} = convertBlueprint([{id:'outer',type:'group',attrs:{x:.003*sign,angle},children:[
        {id:'inner',type:'group',children:[
          {id:'child',type:'item',attrs:{[axis]:offset*direction*sign}},
        ]},
      ]}]);
      assert.equal(document.structure[0].placement.x,expected*sign,`${angle}/${offset}/${sign}`);
      assert.equal(document.structure[0].placement.y,0);
    }
    const {document} = convertBlueprint([{id:'outer',type:'group',attrs:{x:.003*sign,angle},children:[
      {id:'inner',type:'group',attrs:{[axis]:.004*direction*sign},children:[
        {id:'child',type:'item',attrs:{[axis]:.018*direction*sign}},
      ]},
    ]}]);
    assert.equal(document.structure[0].placement.x,.03*sign);
  }
});

test('conversion rounds percent dimensions without passing authored decimal text through a float', () => {
  const {document} = convertBlueprint([{id:'a',type:'item',components:[{
    type:'icon',source:'/icon.svg',size:{width:'0.024999999999999999%',height:{unit:'%',value:5e-9}},
  }]}]);
  const frame = definitionOf(document,'a').elements[0].frame;
  assert.equal(frame.width,'0.02%');
  assert.equal(frame.height,'0%');
  createDocumentCore(document).dispose();
});

test('percentage bar fractions and binding dimensions use unrounded authored units', () => {
  for (const [height,expected] of [
    ['0.499%',0],[{unit:'%',value:.499},0],['1.499%',.01],[{unit:'%',value:1.499},.01],
    ['100.004%',1],[{unit:'%',value:100.004},1],
  ]) {
    const {document,targets} = convertBlueprint([{id:'panel',type:'item',size:{width:10000,height:100},components:[{
      type:'bar',size:{width:'1.499%',height},
    }]}]);
    const bar = definitionOf(document,'panel').elements[0];
    assert.deepEqual(bar.frame,{anchor:'bottom',width:'1.5%',height:'100%',heightFraction:expected});
    const binding = targets.get('panel').componentBindings[0];
    assert.equal(binding.frameWidth,149.9);
    assert.equal(binding.frameHeight,100);
    createDocumentCore(document).dispose();
  }
  for (const invalid of [-1,Infinity,NaN]) {
    assert.throws(() => convertBlueprint([{id:'a',type:'item',components:[{
      type:'bar',size:{unit:'%',value:invalid},
    }]}]),/size: invalid number/);
  }
});

test('authored frame sizes, overrides, offsets and insets share decimal normalization', () => {
  const {document,targets} = convertBlueprint([{id:'a',type:'item',size:1,padding:{top:.1},components:[
    {id:'title',type:'text',text:'PV',attrs:{x:.003},margin:{top:.235,left:.1,right:.144}},
    {id:'icon',type:'icon',source:'/icon.svg',size:{width:'1.004999999999999999px',height:1},
      attrs:{x:-.003},margin:{right:.022},placement:'right'},
    {id:'bar',type:'bar',size:{width:1,height:'0.024999999999999999px'}},
  ]}], {componentStyle: (_item, component) => {
    if (component.id === 'icon') return {frame:{height:'10.075%'},
      imageVariants:[{source:'/variant.svg',frame:{height:'20.075%'}}]};
    if (component.id === 'bar') return {inset:0};
  }});
  const [title,icon,variant,bar] = definitionOf(document,'a').elements;
  assert.equal(title.frame.inset.top,.34);
  assert.equal(title.frame.x,.03);
  assert.equal(icon.frame.width,1);
  assert.equal(icon.frame.height,'10.08%');
  assert.equal(icon.frame.x,-.03);
  assert.equal(variant.frame.height,'20.08%');
  assert.equal(bar.frame.heightFraction,.02);
  assert.equal(targets.get('a').componentBindings[1].frameWidth,1);
  createDocumentCore(document).dispose();
});

test('conversion rounds sparse attribute entries and preserves opaque dates', () => {
  const commissionedAt = new Date('2024-01-01');
  const channels = new Array(3);
  channels[0] = 1.23456;
  const {document,targets} = convertBlueprint([{id:'a',type:'item',attrs:{metadata:{commissionedAt,channels}}}]);
  for (const fields of [document.structure[0].attributes,targets.get('a').attrs.metadata]) {
    assert.deepEqual(fields.commissionedAt,commissionedAt);
    assert.notEqual(fields.commissionedAt,commissionedAt);
    assert.equal(fields.channels.length,3);
    assert.equal(Object.hasOwn(fields.channels,1),false);
    assert.deepEqual(JSON.parse(JSON.stringify(fields)),{commissionedAt:'2024-01-01T00:00:00.000Z',channels:[1.23,null,null]});
  }
});

test('conversion rounds enumerable class state and detaches opaque attribute data', () => {
  class Reading {
    voltage = 10.075;
    range = {max:24.995};
  }
  const input = new Reading();
  const mapping = new Map([['state',{active:true}]]);
  const {document,targets} = convertBlueprint([{id:'a',type:'item',attrs:{metadata:{input,mapping}}}]);
  for (const fields of [document.structure[0].attributes,targets.get('a').attrs.metadata]) {
    assert.deepEqual(fields.input,{voltage:10.08,range:{max:25}});
    assert.notEqual(fields.input.range,input.range);
    assert.notEqual(fields.mapping,mapping);
    assert.notEqual(fields.mapping.get('state'),mapping.get('state'));
  }
  assert.equal(input.voltage,10.075);
});


test('rounding retains default omission and shares definitions after rounding', () => {
  const {document}=convertBlueprint([
    {id:'a',type:'item',attrs:{angle:.00001},components:[{type:'background',attrs:{alpha:.999},source:{type:'rect',fill:'white',radius:.001}}]},
    {id:'b',type:'item',components:[{type:'background',source:{type:'rect',fill:'white'}}]},
    {id:'wire1',type:'relations',style:{width:1.234,alpha:.999},links:[{source:'a',target:'b'}]},
    {id:'wire2',type:'relations',style:{width:1.231},links:[{source:'a',target:'b'}]},
  ]);
  const entries=new Map(document.appearance.layoutView.scene.map(e=>[e.ref,e]));
  assert.equal(entries.get('a').definition,entries.get('b').definition);
  assert.equal(entries.get('wire1').definition,entries.get('wire2').definition);
  assert.equal(document.structure[0].placement.angle,undefined);
  assert.equal(definitionOf(document,'a').elements[0].alpha,undefined);
  assert.equal(definitionOf(document,'a').elements[0].radius,undefined);
});

test('legacy names become optional root labels with explicit precedence and no appearance binding', () => {
  const input=[
    {id:'root',type:'item',label:'Root',attrs:{label:'Attribute',metadata:{label:'Metadata'}},components:[{type:'text',text:'Display'}]},
    {id:'attrs',type:'item',attrs:{label:'Attribute',metadata:{label:'Metadata'}}},
    {id:'metadata',type:'item',attrs:{metadata:{label:'Metadata'}}},
    {id:'empty',type:'item',label:'',attrs:{label:'Fallback'}},
    {id:'absent',type:'item'},
    {id:'grid',type:'grid',label:'Array',cells:[[1]],item:{size:40}},
    {id:'connection',type:'relations',label:'Circuit',links:[{source:'root',target:'attrs'}]},
  ];
  const original=structuredClone(input),{document}=convertBlueprint(input);
  const core=createDocumentCore(document);
  try {
    for(const [id,label] of [['root','Root'],['attrs','Attribute'],['metadata','Metadata'],['empty',''],['grid','Array'],['connection','Circuit']]) {
      const row=core.structure.get(id);assert.equal(row.label,label);
      assert.equal(Object.hasOwn(row.attributes??{},'label'),false);
    }
    assert.equal(Object.hasOwn(core.structure.get('absent'),'label'),false);
    assert.equal(core.objects.get('root').structure.label,'Root');
    assert.equal(core.objects.get('root').appearance.elements[0].text,'Display');
    core.objects.update('root',{elements:[{id:'text',text:'Changed display'}]});
    assert.equal(core.structure.get('root').label,'Root');
  }finally{core.dispose();}
  assert.deepEqual(input,original);
  for(const record of [
    {label:12},{label:null},{attrs:{label:false}},{attrs:{metadata:{label:{text:'bad'}}}},
  ])assert.throws(()=>convertBlueprint([{id:'invalid',type:'item',...record}]),/label: expected a string/);
});

test('string connections store display and custom attributes while keeping color and parents in appearance and hierarchy', () => {
  const color={dark:'#a822c4',light:'#d67de8'};
  const input=[
    {id:'a',type:'item',label:'A'},
    {id:'b',type:'item',attrs:{x:1,y:2,label:'B'}},
    {id:'g',type:'grid',cells:[[1]],item:{size:40}},
    {id:'string',type:'relations',attrs:{display:'string',x:12,metadata:{parent:'a',color,circuitCode:'C1'}},
      links:[{source:'a',target:'b'}],style:{color:color.dark}},
    {id:'plain',type:'relations',attrs:{x:10,label:'Plain'},links:[{source:'b',target:'a'}]},
    {id:'annotated',type:'relations',attrs:{metadata:{parent:'b',color}},links:[{source:'a',target:'b'}]},
  ];
  const original=structuredClone(input),{document,targets}=convertBlueprint(input);
  const rows=new Map(document.structure.map(row=>[row.id,row]));
  assert.deepEqual(rows.get('string').attributes,{circuitCode:'C1',display:'string'});
  assert.deepEqual(rows.get('annotated').attributes,{parent:'b',color});
  for(const id of ['a','b','g','plain'])assert.equal(Object.hasOwn(rows.get(id),'attributes'),false,id);
  const core=createDocumentCore(document);
  try {
    assert.deepEqual(core.objects.get('string').structure.attributes,rows.get('string').attributes);
    assert.equal(core.structure.parentOf('string'),'a');
    assert.equal(core.sequence().find(entry=>entry.id==='string').style.color,color.dark);
  } finally {core.dispose();}
  assert.deepEqual(targets.get('string').attrs.metadata,{parent:'a',color,circuitCode:'C1'});
  assert.deepEqual(input,original);
});

test('connection attributes drive scoped string parents and singleton removal', () => {
  const links = [{source:'roof.0.0',target:'roof.0.1'}];
  const {document,targets,losses} = convertBlueprint([
    {id:'roof',type:'grid',cells:[[1,1]],item:{size:20}},
    {id:'inv',type:'item',attrs:{display:'inverter',metadata:{inverterType:'string',wiring:{
      dcSwitches:[{id:'dc',mppts:[{id:'mppt'}]}],
    }}}},
    {id:'plant:inv',type:'item'},
    {id:'wrong-parent',type:'relations',attrs:{metadata:{display:'string',parent:'inv:dc'}},links},
    {id:'string',type:'relations',attrs:{metadata:{display:'string',parent:'inv:dc:mppt'}},links},
    {id:'direct-colon',type:'relations',attrs:{metadata:{display:'string',parent:'plant:inv'}},links},
    {id:'missing-colon',type:'relations',attrs:{metadata:{display:'string',parent:'plant:missing'}},links},
    {id:'bare-mppt',type:'relations',attrs:{metadata:{display:'string',parent:'mppt'}},links},
    {id:'singleton',type:'relations',attrs:{metadata:{display:'string',parent:'inv:dc:mppt'}},
      links:[{source:'roof.0.0',target:'roof.0.0'}]},
  ]);
  assert.equal(targets.get('wrong-parent').display,'string');
  const core = createDocumentCore(document);
  try {
    assert.equal(core.structure.parentOf('wrong-parent'),undefined);
    assert.equal(core.structure.parentOf('string'),'mppt');
    assert.equal(core.structure.parentOf('direct-colon'),'plant:inv');
    assert.equal(core.structure.parentOf('missing-colon'),undefined);
    assert.equal(core.structure.parentOf('bare-mppt'),undefined);
    assert.equal(core.structure.get('string').attributes.display,'string');
    assert.equal(core.structure.get('singleton'),undefined);
    assert.ok(core.structure.get('roof.0.0'));
  } finally { core.dispose(); }
  assert.deepEqual(losses.filter(loss => loss.field === 'attrs.metadata.parent').map(loss => loss.id),
    ['wrong-parent','missing-colon','bare-mppt']);
  assert.ok(losses.some(loss => loss.id === 'singleton' && loss.reason === 'legacy single-panel string omitted'));
});

test('standalone image and rectangle element IDs match their primitive kinds and remain directly mutable', () => {
  const {document,targets}=convertBlueprint([
    {id:'photo',type:'image',source:'/photo.png',size:40},
    {id:'box',type:'rect',fill:'white',size:40},
    {id:'device',type:'item',size:40,components:[{type:'icon',source:'/device.svg'},{type:'background',source:{fill:'white'}}]},
  ]);
  assert.equal(definitionOf(document,'photo').elements[0].id,'image');
  assert.equal(definitionOf(document,'box').elements[0].id,'rect');
  assert.deepEqual(definitionOf(document,'device').elements.map(e=>e.id),['icon','background']);
  assert.equal(targets.get('photo').componentBindings[0].imageElementId,'image');
  assert.equal(targets.get('box').componentBindings[0].elementId,'rect');
  const core=createDocumentCore(document);
  try{
    core.objects.update('photo',{elements:[{id:'image',asset:'/updated.png'}]});
    core.objects.update('box',{elements:[{id:'rect',fill:'#123456'}]});
    assert.equal(core.elementValues('photo').image.asset,'/updated.png');
    assert.equal(core.elementValues('box').rect.fill,'#123456');
  }finally{core.dispose();}
});

test('shared definitions use deterministic semantic names without breaking sharing or namespace safety', () => {
  const item=(id,display,fill='white',radius=0)=>({id,type:'item',attrs:{display},components:[{type:'background',source:{fill,radius}}]});
  const input=[item('a','edge'),item('b','edge'),item('c','combiner','#ff0000',2),item('d','combiner','#ff0000',2),
    item('e','edge','#000000',3),item('f','edge','#000000',3),item('one','edge2','#00ff00',4),item('two','edge2','#00ff00',4),
    item('unsafe1','__proto__','#0000ff',5),item('unsafe2','__proto__','#0000ff',5),
    {id:'ga',type:'grid',attrs:{display:'panelGroup'},cells:[[1,1]],item:{components:[{type:'text',text:'PV'}]}},
  ];
  const a=convertBlueprint(input).document,b=convertBlueprint(input).document;
  assert.deepEqual(a.appearance,b.appearance);
  const entries=new Map(a.appearance.layoutView.scene.map(e=>[e.ref,e]));
  assert.equal(entries.get('a').definition,'edge');assert.equal(entries.get('b').definition,'edge');
  assert.equal(entries.get('c').definition,'combiner');assert.equal(entries.get('d').definition,'combiner');
  assert.equal(entries.get('one').definition,'edge2');assert.equal(entries.get('e').definition,'edge3');
  assert.equal(entries.get('ga').definition,'panel');
  assert.equal(Object.hasOwn(a.appearance.definitions,'__proto__'),false);
  createDocumentCore(a).dispose();
  const shared=convertBlueprint([item('x','edge'),item('y','combiner')]).document;
  const [x,y]=shared.appearance.layoutView.scene;
  assert.equal(x.definition,y.definition);assert.equal(x.definition,'equipment');
});

test('asset/color variants share composition while effective values, bindings and authored resets stay independent', () => {
  const item=(id,display,asset,fill,color)=>({id,type:'item',attrs:{display},size:40,components:[
    {id:'body',type:'background',source:{type:'rect',fill,borderWidth:2,borderColor:color}},
    {id:'status',type:'icon',source:asset,size:20},
    {id:'label',type:'text',text:'PV',tint:fill,style:{fontSize:12}},
  ]});
  const input=[item('a','edge','/edge.svg','#ff0000','#000000'),
    item('b','inverter','/inverter.svg','#00ff00','#ffffff'),item('c','inverter','/inverter.svg','#00ff00','#ffffff')];
  const original=structuredClone(input),result=convertBlueprint(input),{document}=result;
  const scene=new Map(document.appearance.layoutView.scene.map(row=>[row.ref,row]));
  assert.equal(scene.get('a').definition,'equipment');assert.equal(scene.get('b').definition,'equipment');
  assert.equal(Object.keys(document.appearance.definitions).length,1);
  const {elements}=scene.get('b').overrides;
  assert.deepEqual(elements.find(e=>e.id==='background'),{id:'background',fill:'#00ff00',border:{color:'#ffffff'}});
  const alias=elements.find(e=>e.id==='icon').asset;
  assert.equal(document.appearance.assets[alias].source,'/inverter.svg');
  assert.equal(elements.find(e=>e.id==='icon').asset,alias);
  assert.equal(result.targets.get('b').componentBindings[1].variants['/inverter.svg'].asset,alias);
  const core=createDocumentCore(document);
  try {
    const authored=structuredClone(core.elementValues('b'));
    assert.equal(core.elementValues('a').background.fill,'#ff0000');
    assert.equal(core.elementValues('b').background.fill,'#00ff00');
    assert.equal(core.elementValues('b').text.fill,'#00ff00');
    core.objects.update('b',{elements:[{id:'icon',asset:'/changed.svg'},{id:'background',fill:'#000000',border:{color:'#123456'}}]});
    core.objects.update('b',{elements:[{id:'icon',asset:null},{id:'background',fill:null,border:{color:null}}]});
    assert.deepEqual(core.elementValues('b'),authored);
    assert.deepEqual(core.elementValues('c'),authored);
    assert.equal(core.elementValues('a').icon.asset,'/edge.svg');
  }finally{core.dispose();}
  assert.deepEqual(input,original);
});

test('variant sharing retains differences in element IDs, order, geometry, text, alpha and font', () => {
  const {document:ids}=convertBlueprint([
    {id:'image',type:'image',source:'/same.svg',size:40},
    {id:'icon',type:'item',size:40,contentOrientation:'follow-item',components:[{type:'icon',source:'/same.svg',size:40}]},
  ]);
  assert.equal(Object.keys(ids.appearance.definitions).length,0);
  assert.deepEqual(ids.appearance.layoutView.scene.map(e=>e.elements[0].id),['image','icon']);

  const base={id:'a',type:'item',size:40,components:[{type:'background',source:{fill:'white'}},{type:'text',text:'A',style:{fontSize:12}}]};
  const variants=[
    {components:[{type:'text',text:'A',style:{fontSize:12}},{type:'background',source:{fill:'white'}}]},
    {components:[{type:'background',source:{fill:'white',radius:3}},{type:'text',text:'A',style:{fontSize:12}}]},
    {components:[{type:'background',source:{fill:'white'}},{type:'text',text:'B',style:{fontSize:12}}]},
    {attrs:{alpha:.5}},
    {components:[{type:'background',source:{fill:'white'}},{type:'text',text:'A',style:{fontSize:14}}]},
  ];
  for(const change of variants){const {document}=convertBlueprint([base,{...structuredClone(base),...change,id:'b'}]);
    assert.equal(Object.keys(document.appearance.definitions).length,0);
    assert.ok(document.appearance.layoutView.scene.every(e=>e.elements&&!e.overrides));
  }
});

test('shared image templates omit every asset and use readable collision-safe names in every binding', () => {
  const input=['/one.svg','/one.svg','/two.svg','/two.svg'].map((source,i)=>({
    id:String(i),type:'item',attrs:{display:'edge'},size:40,components:[{type:'icon',source,size:20}],
  }));
  const {document,targets}=convertBlueprint(input);
  assert.deepEqual(document.appearance.assets,{edge:{source:'/one.svg'},edge2:{source:'/two.svg'}});
  assert.equal(Object.hasOwn(document.appearance.definitions.edge.elements[0],'asset'),false);
  for(const [i,entry]of document.appearance.layoutView.scene.entries()){
    const expected=i<2?'edge':'edge2';
    assert.deepEqual(entry.overrides,{elements:[{id:'icon',asset:expected}]});
    assert.equal(targets.get(String(i)).componentBindings[0].variants[input[i].components[0].source].asset,expected);
  }
  createDocumentCore(document).dispose();
});
