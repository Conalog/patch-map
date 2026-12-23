import assert from 'node:assert/strict';
import test from 'node:test';
import {convertBlueprint} from '@conalog/patch-map/convert';
import {resolveBlueprintImage} from '../src/blueprint-images.mjs';
import {createDocumentCore} from '../src/core.mjs';
import {layout} from '../src/element-geometry.mjs';
import {connectionStrokePaths} from '../src/line-stroke.mjs';

const defaultPalette = {
  primary:{light:'#9EB3C3',base:'#0c73bf',dark:'#063559'},
  gray:{base:'#D9D9D9',dark:'#71717A'},
  red:{base:'#EF4444'},
  black:'#1A1A1A',white:'#FFFFFF',
};

function definitionOf(document, id) {
  const {definitions, layoutView} = document.appearance;
  const entry = layoutView.scene.find(row => (row.ref ?? row.id) === id);
  return typeof entry.definition === 'string' ? definitions[entry.definition] : entry;
}

const isBaseElement = ({id}) => !id.includes(':image:');
const fileStatusAssets = Object.fromEntries(['loading','warning','wifi','device','cloudAlert'].map(name =>
  [name,{source:resolveBlueprintImage(name)}]));

test('conversion preserves distinct palette tokens and literal colors', () => {
  const brand = 'primary.base', warning = 'red.base';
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
    {id:'f',type:'polyline',points:[[0,20],[10,20]],style:{color:defaultPalette.primary.light}},
    {id:'route',type:'polyline',points:[[0,30],[10,30]],style:{color:brand}},
    {id:'wire',type:'relations',links:[{source:'a',target:'b'}]},
  ];
  const document = convertBlueprint(inputs);
  assert.deepEqual(document.appearance.palette, defaultPalette);
  const scene = new Map(document.appearance.layoutView.scene.map(entry => [entry.ref,entry]));
  assert.deepEqual(scene.get('b').overrides.elements, [{id:'bar',fill:{token:warning}}]);
  assert.deepEqual(scene.get('c').overrides.elements, [{id:'bar',border:{color:{token:warning}}}]);
  assert.equal(scene.get('d').definition, scene.get('e').definition);
  assert.deepEqual(scene.get('d').overrides, {color:{token:'primary.light'}});
  assert.deepEqual(scene.get('f').overrides, {color:defaultPalette.primary.light});
  assert.deepEqual(scene.get('route').overrides, {color:{token:brand}});
  assert.deepEqual(scene.get('wire').overrides, {color:{token:'primary.light'}});
  const core = createDocumentCore(document,'layoutView',undefined,{
    primary:{light:'#445566',base:'#228833'},red:{base:'#cc8800'},
  });
  try {
    assert.equal(core.objects.get('b').appearance.elements[0].fill,'#cc8800');
    assert.equal(core.objects.get('c').appearance.elements[0].border.color,'#cc8800');
    assert.equal(core.objects.get('label').appearance.elements[0].fill,'#228833');
    assert.equal(core.objects.get('e').appearance.style.color,'#445566');
    assert.equal(core.objects.get('f').appearance.style.color,defaultPalette.primary.light);
    assert.equal(core.objects.get('route').appearance.style.color,'#228833');
    assert.equal(core.objects.get('wire').appearance.style.color,'#445566');
  } finally {core.dispose();}
  const equalLines = convertBlueprint(inputs.slice(4,6));
  assert.deepEqual(definitionOf(equalLines,'d').color,{token:'primary.light'});
  assert.ok(equalLines.appearance.layoutView.scene.every(entry => entry.overrides === undefined));
});

test('conversion imports legacy colors under the canonical palette paths', () => {
  const input = [
    {id:'unit',type:'item',components:[
      {type:'bar',tint:'primary.default',source:{fill:'white',borderWidth:2,borderColor:'primary.dark'}},
      {type:'bar',tint:'primary.default',source:{fill:'#808080'}},
    ]},
    {id:'label',type:'text',text:'Legend',style:{fill:'primary.default'}},
    {id:'route',type:'polyline',points:[[0,0],[10,0]],style:{color:'gray.light'}},
  ];
  const document = convertBlueprint(input);
  assert.deepEqual(document.appearance.palette,defaultPalette);
  const [bar, combined] = definitionOf(document,'unit').elements;
  assert.deepEqual(bar.fill,{token:'primary.base'});
  assert.deepEqual(bar.border.color,{token:'primary.dark'});
  assert.equal(combined.fill,'#063a60');
  assert.deepEqual(definitionOf(document,'label').elements[0].fill,{token:'primary.base'});
  assert.deepEqual(definitionOf(document,'route').color,{token:'primary.light'});
  const core = createDocumentCore(document,'layoutView',undefined,{primary:{base:'#228833',light:'#116611'}});
  try {
    assert.equal(core.objects.get('unit').appearance.elements[0].fill,'#228833');
    assert.equal(core.objects.get('unit').appearance.elements[1].fill,'#063a60');
    assert.equal(core.objects.get('route').appearance.style.color,'#116611');
  } finally {core.dispose();}
});

test('conversion always writes independent palette defaults', () => {
  const first = convertBlueprint([]);
  assert.deepEqual(first.appearance.palette, defaultPalette);
  first.appearance.palette.gray.base = '#010203';
  assert.deepEqual(convertBlueprint([]).appearance.palette, defaultPalette);
});

test('black and white tokens can be overridden while a neutral white mask preserves the other token', () => {
  const input = [
    {id:'swatch',type:'rect',fill:'white',stroke:{width:1,color:'black'}},
    {id:'label',type:'text',text:'Label',style:{fill:'black'}},
    {id:'panel',type:'item',components:[
      {type:'bar',source:{fill:'white'},tint:'primary.base'},
      {type:'bar',source:{fill:'primary.base'},tint:'white'},
    ]},
  ];
  const document = convertBlueprint(input);
  const swatch = definitionOf(document,'swatch').elements[0];
  assert.deepEqual(swatch.fill,{token:'white'});
  assert.deepEqual(swatch.border.color,{token:'black'});
  assert.deepEqual(definitionOf(document,'label').elements[0].fill,{token:'black'});
  assert.deepEqual(definitionOf(document,'panel').elements.map(element=>element.fill),
    [{token:'primary.base'},{token:'primary.base'}]);
  const core = createDocumentCore(document,'layoutView',undefined,{black:'#333333',white:'#DDDDDD'});
  try {
    assert.equal(core.objects.get('swatch').appearance.elements[0].fill,'#DDDDDD');
    assert.equal(core.objects.get('label').appearance.elements[0].fill,'#333333');
    assert.equal(core.objects.get('panel').appearance.elements[0].fill,defaultPalette.primary.base);
  } finally {core.dispose();}
});

test('conversion bakes non-identity Pixi color combinations', () => {
  const document = convertBlueprint([
    {id:'mix',type:'item',components:[
      {id:'shade',type:'bar',source:{fill:'#808080'},tint:'primary.base'},
      {id:'both',type:'bar',source:{fill:'gray.base'},tint:'primary.base'},
      {id:'alpha',type:'bar',source:{fill:'#ffffff80'},tint:'primary.base'},
    ]},
  ]);
  const [shade,both,alpha] = definitionOf(document,'mix').elements;
  assert.equal(shade.fill,'#063a60');
  assert.equal(both.fill,'#0a62a3');
  assert.equal(alpha.fill,'#0c73bf');
  assert.equal(alpha.alpha,0.5);
  assert.deepEqual(document.appearance.palette,defaultPalette);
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
  const document = convertBlueprint(input);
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

test('scene omits true defaults while preserving hidden and noninteractive content', () => {
  const item = id => ({id, type:'item', size:{width:40,height:60}, components:[]});
  const grid = id => ({id, type:'grid', cells:[[1]], item:{size:{width:40,height:60},components:[]}});
  const text = id => ({id, type:'text', text:'Area', style:{fontSize:12}});
  const relation = id => ({id, type:'relations', links:[{source:'a',target:'b'}]});
  const source = [item('a'), item('b'), grid('g'), text('title'), relation('wire'),
    {id:'background',type:'rect',size:{width:40,height:60},fill:'white'},
    {id:'hidden',type:'group',show:false,children:[item('hidden-item'),grid('hidden-grid'),text('hidden-title'),relation('hidden-wire')]},
  ];
  const original = structuredClone(source);
  const document = convertBlueprint(source);
  const entries = new Map(document.appearance.layoutView.scene.map(row=>[row.ref??row.id,row]));
  for (const id of ['a','b','g','title','wire','background']) assert.equal(Object.hasOwn(entries.get(id),'visible'),false,id);
  for (const id of ['a','b','g','title','background','hidden-item','hidden-grid']) assert.equal(Object.hasOwn(entries.get(id),'interactive'),false,id);
  for (const id of ['hidden-item','hidden-grid','hidden-title','hidden-wire']) assert.equal(entries.get(id).visible,false,id);
  const core = createDocumentCore(document);
  try {
    assert.equal(core.visible('a'),true);
    assert.equal(core.binding('a').interactive,true);
    assert.equal(core.visible('g.0.0'),true);
    assert.equal(core.binding('g.0.0').interactive,true);
    assert.equal(core.visible('hidden-item'),false);
    assert.equal(core.visible('hidden-grid.0.0'),false);
    assert.equal(core.binding('background').interactive,true);
  } finally { core.dispose(); }
  assert.deepEqual(source,original);
});

test('legacy locks leave objects and grid cells visible while removing them from hit testing', () => {
  const item = (id, x) => ({id, type:'item', attrs:{x, y:0}, size:{width:20,height:20}, components:[]});
  const grid = (id, x, templateLocked = false) => ({id, type:'grid', attrs:{x, y:0}, cells:[[1]],
    item:{size:{width:20,height:20}, locked:templateLocked, components:[]}});
  const document = convertBlueprint([
    {props:{...item('locked', 0), locked:true}},
    {id:'group', type:'group', locked:true, children:[
      {id:'nested', type:'group', locked:false, children:[{...item('child', 30), locked:false}]},
      grid('child-grid', 60),
    ]},
    {...grid('locked-grid', 90), locked:true},
    grid('locked-template', 120, true),
    {...item('unlocked', 150), locked:false, attrs:{metadata:{editorLocked:true}, x:150, y:0}},
    {...item('unplaced', 0), locked:true, attrs:{x:null, y:null}},
  ]);
  const entries = new Map(document.appearance.layoutView.scene.map(entry => [entry.ref, entry]));
  for (const id of ['locked', 'child', 'child-grid', 'locked-grid', 'locked-template']) {
    assert.equal(entries.get(id).interactive, false, id);
    assert.equal(entries.get(id).visible, undefined, id);
  }
  for (const id of ['unlocked', 'unplaced']) {
    assert.equal(Object.hasOwn(entries.get(id), 'interactive'), false);
    assert.equal(document.structure.find(row => row.id === id).attributes?.editorLocked, undefined);
  }
  const core = createDocumentCore(document);
  try {
    for (const [x, id] of [[5, 'locked'], [35, 'child'], [65, 'child-grid.0.0'],
      [95, 'locked-grid.0.0'], [125, 'locked-template.0.0']]) {
      assert.equal(core.visible(id), true, id);
      assert.equal(core.binding(id).interactive, false, id);
      assert.equal(core.hit(x, 5), null, id);
    }
    assert.equal(core.hit(155, 5), 'unlocked');
  } finally { core.dispose(); }
  const lockedCanvas = {type:'canvas', locked:true, children:[item('canvas-child', 0)]};
  for (const input of [lockedCanvas, {data:lockedCanvas}]) {
    const [entry] = convertBlueprint(input).appearance.layoutView.scene;
    assert.equal(entry.interactive, false);
  }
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
  const document=convertBlueprint(input);
  assert.deepEqual(input,original);
  assert.deepEqual(document.structure[0].placement,{x:0,y:0});
  const elements=Object.fromEntries(definitionOf(document,'p').elements.map(e=>[e.id,e]));
  const text = elements['text:caption'], icon = elements['icon:status'];
  for (const e of [elements.background,elements.bar,text,icon]) {
    assert.equal(Object.hasOwn(e,'visible'),false,e.id);
    assert.equal(Object.hasOwn(e,'alpha'),false,e.id);
    assert.equal(Object.hasOwn(e.frame,'x'),false,e.id);
    assert.equal(Object.hasOwn(e.frame,'y'),false,e.id);
    assert.equal(Object.hasOwn(e.frame,'inset'),false,e.id);
    assert.equal(e.frame.width,'100%');assert.equal(e.frame.height,'100%');
  }
  assert.equal(Object.hasOwn(elements.background,'radius'),false);
  assert.deepEqual(elements.background.fill,{token:'white'});
  assert.deepEqual(icon.tint,{token:'white'});
  assert.equal(Object.hasOwn(icon.frame,'anchor'),false);
  assert.equal(text.text,'');
  assert.deepEqual(text.font,{size:14});
  assert.deepEqual(elements['text:default-caption'].font,{size:16});
  for (const key of ['wrap','overflow','align']) assert.equal(Object.hasOwn(text,key),false);
  assert.equal(elements.bar.frame.anchor,'bottom');
  assert.equal(elements.bar.frame.heightFraction,1);
  assert.equal(elements['icon:hidden-status'].visible,false);
  assert.equal(elements['icon:hidden-status'].alpha,.5);
  assert.equal(elements['icon:hidden-status'].tint,'#ff0000');
  const core=createDocumentCore(document);
  try {
    core.objects.update('p',{elements:{update: [{id:'bar',frame:{heightFraction:.2}},{id:icon.id,asset:'/changed.svg'}]}});
    core.objects.update('p',{elements:{update: [{id:'bar',frame:{heightFraction:null}},{id:icon.id,asset:null}]}});
    assert.equal(core.elementValues('p').bar.frame.heightFraction,1);
    assert.equal(core.elementValues('p')[icon.id].tint,'#FFFFFF');
  } finally {core.dispose();}
});

test('one-use definitions inline without changing element IDs while repeated objects and cells share', () => {
  const panel = (fill,radius=0) => ({size:{width:40,height:60}, components:[{type:'background',source:{type:'rect',fill,radius}}]});
  const document = convertBlueprint([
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
      const {id: elementId} = core.binding(id).elements[0];
      const authored = core.elementValues(id)[elementId][field];
      core.objects.update(id,{elements:{update: [{id:elementId,[field]:value}]}});
      assert.equal(core.elementValues(id)[elementId][field],value);
      core.objects.update(id,{elements:{update: [{id:elementId,[field]:null}]}});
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
  const document = convertBlueprint([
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
  const document = convertBlueprint({data: {children}});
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
      ['align', 'alpha', 'fill', 'font', 'frame', 'id', 'kind', 'text', 'wrap']);
    assert.equal(label.appearance.elements[0].align, 'left-top');
    assert.deepEqual(label.appearance.elements[0].font,{size:12});
    assert.equal(label.appearance.elements[0].wrap,'word');
    assert.equal(label.appearance.elements[0].fill, '#334455');
    assert.equal(label.appearance.elements[0].text, 'Roof');
    const icon = core.objects.get('item').appearance.elements[0];
    assert.deepEqual([icon.frame.x, icon.frame.y], [3, -7]);
    assert.deepEqual(children, before);
  } finally { core.dispose(); }
});

test('conversion applies the built-in inverter label policy and reads the remaining authored text styles',()=>{
  const source=[{id:'inverter',type:'item',attrs:{display:'inverter'},size:{width:40,height:40},components:[
    {id:'label',type:'text',text:'INV01',placement:'top',fontSize:99,style:{fontSize:10,fontWeight:700,autoFont:{min:8,max:14}}},
    {id:'value',type:'text',fontSize:99,text:'317 W',style:{fontSize:'auto',autoFont:{min:8,max:14},
      wordWrap:true,breakWords:true,wordWrapWidth:'auto',overflow:'hidden'}},
    {id:'omitted',type:'text',fontSize:99,text:'Default'},
  ]}];
  const before=structuredClone(source);
  const document=convertBlueprint(source);
  const [name,value,omitted]=definitionOf(document, 'inverter').elements;
  assert.equal(name.id,'text:label');
  assert.deepEqual(name.font,{size:9,weight:700});
  assert.deepEqual(name.overflow,'ellipsis');
  assert.equal(name.align,'top');
  assert.deepEqual(name.frame,{y:2,anchor:'top',width:52,height:18});
  assert.deepEqual(value.font,{size:{min:8,max:14}});
  assert.deepEqual(value.wrap,'word');
  assert.equal(omitted.font.size,16);
  assert.ok([name,value,omitted].every(element=>!Object.hasOwn(element,'fontSize')&&!Object.hasOwn(element,'fit')));
  assert.deepEqual(source,before);
  createDocumentCore(document).dispose();
});

test('legacy conversion carries authored text spacing without baking automatic line height', () => {
  const document = convertBlueprint([
    {id:'title', type:'text', text:'가나다', style:{fontSize:16, lineHeight:28, letterSpacing:2.5}},
    {id:'item', type:'item', size:40, components:[{id:'label', type:'text', text:'AB',
      style:{lineHeight:0, letterSpacing:0}}]},
  ]);
  const [title] = definitionOf(document, 'title').elements;
  const [label] = definitionOf(document, 'item').elements;
  assert.deepEqual([title.lineHeight, title.letterSpacing], [28, 2.5]);
  assert.equal(Object.hasOwn(label, 'lineHeight'), false);
  assert.equal(label.letterSpacing, 0);
});

test('standalone overflow remains distinct from component style overflow and fixed splits are omitted',()=>{
  const document=convertBlueprint([
    {id:'title',type:'text',text:'A long title',size:{width:40,height:20},overflow:'ellipsis',style:{fontSize:9,fontWeight:400}},
    {id:'item',type:'item',size:40,components:[{id:'label',type:'text',text:'ABCD',split:2,
      style:{fontSize:10,overflow:'hidden'}}]},
  ]);
  assert.equal(definitionOf(document, 'title').elements[0].overflow,'ellipsis');
  assert.deepEqual(definitionOf(document, 'title').elements[0].font,{size:9,weight:400});
  assert.equal(definitionOf(document, 'item').elements[0].overflow ?? 'clip','clip');
  createDocumentCore(document).dispose();
});

test('Pixi text components use tint, default to white, and preserve numeric black',()=>{
  const document=convertBlueprint([{id:'item',type:'item',size:40,components:[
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
    ['omitted',undefined,'ellipsis','clip'],
    ['visible','visible','hidden','clip'],
    ['hidden','hidden','ellipsis','clip'],
    ['ellipsis','ellipsis','hidden','ellipsis'],
  ];
  const source=cases.map(([id,overflow,styleOverflow])=>({id,type:'text',text:'A long title',size:{width:40,height:20},
    ...(overflow===undefined ? {} : {overflow}),style:{fontSize:9,overflow:styleOverflow}}));
  const before=structuredClone(source);
  const document=convertBlueprint(source);
  for(const [id,,,overflow] of cases) {
    assert.equal(definitionOf(document, id).elements[0].overflow ?? 'clip',overflow);
  }
  assert.deepEqual(source,before);
  createDocumentCore(document).dispose();
});

test('standalone text keeps structure identity with bounded or natural content frames',()=>{
  const document=convertBlueprint([
    {id:'natural',type:'text',attrs:{x:20,y:16},text:'A title wider than the default frame',
      style:{fontSize:16,autoFont:{min:12,max:24}}},
    {id:'bounded',type:'text',text:'A title',size:{width:160,height:20},style:{fontSize:16}},
  ]);
  assert.deepEqual(document.structure.map(row=>row.id), ['natural','bounded']);
  assert.deepEqual(document.structure[1].bounds,{width:160,height:20});
  assert.deepEqual(document.appearance.layoutView.scene[0],
    {ref:'natural',elements:definitionOf(document,'natural').elements});
  assert.equal(Object.hasOwn(document.appearance.layoutView.scene[0],'definition'),false);
  const core = createDocumentCore(document);
  try {
    const {appearance} = core.objects.get('natural');
    const [label] = appearance.elements;
    assert.equal(label.frame?.width, undefined);
    assert.equal(label.frame?.height, undefined);
    assert.equal(label.font.size, 12);
    assert.equal(label.align, 'left-top');
    assert.equal(label.text, 'A title wider than the default frame');
    assert.equal(label.fill, '#000000');
  } finally { core.dispose(); }
});

test('Pixi standalone and parent rotations accept radians while child-local rotations are omitted', () => {
  const document = convertBlueprint([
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
  createDocumentCore(document).dispose();
});

test('Pixi group, owner, component and text style alpha combine into v1 alpha',()=>{
  const document=convertBlueprint([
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
  const [text,...images] = definitionOf(document, 'item').elements;
  assert.equal(text.alpha,.06);
  assert.ok(images.every(row=>row.alpha===.13));
  assert.equal(definitionOf(document, 'opaque').elements[0].alpha,undefined);
  assert.equal(definitionOf(document,'link').alpha,.13);
  assert.equal(definitionOf(document,'legacy-link').alpha,.25);
  createDocumentCore(document).dispose();
});

test('converted grid alpha includes group, grid, template and component factors', () => {
  const panel = alpha => ({
    size:20, attrs:{alpha},
    components:[{type:'background', attrs:{alpha:.75}, source:{fill:'red'}}],
  });
  const document = convertBlueprint([
    {id:'group',type:'group',attrs:{alpha:.8},children:[
      {id:'grid',type:'grid',attrs:{alpha:.5},cells:[[1,1]],item:panel(.2)},
      {id:'transparent',type:'grid',cells:[[1]],item:panel(0)},
      {id:'object',type:'item',...panel(.5)},
    ]},
  ]);
  const core = createDocumentCore(document);
  try {
    for (const id of ['grid.0.0','grid.0.1']) assert.equal(core.objects.get(id).appearance.elements[0].alpha,.06);
    assert.equal(core.objects.get('transparent.0.0').appearance.elements[0].alpha,0);
    assert.equal(core.objects.get('object').appearance.elements[0].alpha,.3);
  } finally {core.dispose();}
});

test('conversion rounds the composed authored alpha at the element and line boundary', () => {
  const tint = 'rgba(0, 0, 0, 0.35)';
  const document = convertBlueprint([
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
  const [image,text,rgba,below,percent] = definitionOf(document,'a').elements.filter(isBaseElement);
  assert.deepEqual([image,text,rgba,below,percent].map(element => element.alpha),[.04,.04,.04,.03,.04]);
  assert.equal(text.fill,tint);
  assert.deepEqual(rgba.border,{width:1,color:{token:'black'}});
  assert.equal(definitionOf(document,'nested-icon').elements[0].alpha,.01);
  assert.equal(definitionOf(document,'wire').alpha,.04);
  assert.equal(definitionOf(document,'hex').elements[0].alpha,0);
  const unfilled = definitionOf(document,'transparent').elements[0];
  assert.equal(unfilled.fill,'#00000000');
  assert.equal(unfilled.alpha,undefined);
  createDocumentCore(document).dispose();
});

test('wrapped legacy records sort by effective z-index before painting at every group level', () => {
  const item = (id, zIndex) => ({id,type:'item',attrs:{zIndex},size:20});
  const source = [
    item('front',10), item('back',-10), item('equal-first',0), item('equal-second',0),
    {id:'group',type:'group',attrs:{zIndex:20,x:100},children:[
      item('child-front',10), item('child-back',-10),
    ]},
  ];
  const wrap = record => ({id:'ignored',attrs:{zIndex:1000},props:record});
  const wrapped = source.map(record => wrap(record.children
    ? {...record,children:record.children.map(wrap)} : record));
  const baseline = convertBlueprint(source);
  const converted = convertBlueprint(wrapped);
  assert.deepEqual(converted,baseline);
  assert.deepEqual(converted.appearance.layoutView.scene.map(({ref})=>ref),
    ['back','equal-first','equal-second','front','child-back','child-front']);
  const core = createDocumentCore(converted);
  try {
    assert.equal(core.hit(10,10),'front');
    assert.equal(core.hit(110,10),'child-front');
  } finally { core.dispose(); }
});

test('converted rectangles preserve individual radii and an empty fill independently of the border and alpha', () => {
  const radius = {topLeft: 12, topRight: 4, bottomRight: 0, bottomLeft: 8};
  const doc = convertBlueprint([
    {id:'frame',type:'rect',size:40,radius,fill:'transparent',attrs:{alpha:.7},
      stroke:{width:2,color:'#226644'}},
  ]);
  const [rect] = definitionOf(doc,'frame').elements;
  assert.deepEqual(rect.radius, radius);
  assert.equal(rect.fill, '#00000000');
  assert.equal(rect.alpha, .7);
  assert.deepEqual(rect.border, {width:2,color:'#226644'});
  createDocumentCore(doc).dispose();
});

test('legacy grid values retain visible string cells, hide only zero and skip unsupported values', () => {
  for (const strategy of [undefined,'hide','destroy']) {
    const source = [{id:'grid',type:'grid',item:{size:20},
      cells:[[1,0,null,'',2,false,'named',undefined,{},[],NaN],[1]],
      ...(strategy === undefined ? {} : {inactiveCellStrategy:strategy}),
    }];
    const original = structuredClone(source);
    const document = convertBlueprint(source);
    assert.deepEqual(source,original);
    const core = createDocumentCore(document);
    try {
      const columns = strategy === 'hide' ? [0,1,3,6] : [0,3,6];
      assert.deepEqual(core.structure.cellsOf('grid'),
        [...columns.map(column => `grid.0.${column}`),'grid.1.0']);
      assert.equal(core.structure.get('grid').columns,11);
      assert.equal(core.structure.get('grid.0.3').placement.x,60);
      assert.equal(core.visible('grid.0.3'),true);
      assert.equal(core.visible('grid.0.6'),true);
      if (strategy === 'hide') assert.equal(core.visible('grid.0.1'),false);
      const entry = document.appearance.layoutView.scene[0];
      assert.deepEqual(entry.cellOverrides,strategy === 'hide' ? [{cell:[0,1],visible:false}] : undefined);
      for (const column of [2,4,5,7,8,9,10]) assert.equal(core.structure.get(`grid.0.${column}`),undefined);
      assert.equal(core.structure.get('grid.1.1'),undefined);
    } finally { core.dispose(); }
  }
});

test('normalized duplicate links preserve their first order, serial members and singleton removal', () => {
  const source = [
    {id:'grid',type:'grid',cells:[[1,1,1]],item:{size:20}},
    {id:'parent',type:'item'},
    {id:'string',type:'relations',attrs:{display:'string',metadata:{parent:'parent'}},links:[
      {source:{id:'grid.0.1'},target:'grid.0.2'},
      {source:'grid.0.0',target:{id:'grid.0.1'}},
      {source:'grid.0.1',target:{id:'grid.0.2'}},
      {source:{id:'grid.0.0'},target:'grid.0.1'},
    ]},
    {id:'cycle',type:'relations',links:[
      {source:'grid.0.0',target:'grid.0.1'},
      {source:'grid.0.1',target:'grid.0.0'},
      {source:{id:'grid.0.0'},target:{id:'grid.0.1'}},
    ]},
    {id:'singleton',type:'relations',attrs:{display:'string'},links:[
      {source:'grid.0.0',target:'grid.0.0'},
      {source:{id:'grid.0.0'},target:{id:'grid.0.0'}},
    ]},
  ];
  const original = structuredClone(source);
  const document = convertBlueprint(source);
  assert.deepEqual(source,original);
  document.appearance.treeView = {defaultNode:{size:{width:20,height:20},elements:[
    {id:'body',kind:'rect',fill:'#ffffff'},
  ]}};
  for (const view of ['layoutView','treeView']) {
    const core = createDocumentCore(document,view);
    try {
      assert.deepEqual(core.structure.get('string').links,[
        {source:'grid.0.1',target:'grid.0.2'}, {source:'grid.0.0',target:'grid.0.1'},
      ]);
      assert.deepEqual(core.structure.serialMembersOf('string'),['grid.0.0','grid.0.1','grid.0.2']);
      assert.equal(core.structure.parentOf('string'),'parent');
      assert.deepEqual(core.structure.get('cycle').links,[
        {source:'grid.0.0',target:'grid.0.1'}, {source:'grid.0.1',target:'grid.0.0'},
      ]);
      assert.equal(core.structure.get('singleton'),undefined);
      if (view === 'treeView') {
        assert.deepEqual(core.sequence().filter(row=>row.type==='object').map(row=>row.id),
          ['parent','string','grid.0.0','grid.0.1','grid.0.2']);
      }
    } finally { core.dispose(); }
  }
});

test('converted grid shares input definitions and preserves connections and locally placed cells', () => {
  const source = [
    {id: 'group', type: 'group', attrs: {x: 30, y: -15}, children: [
      {id: 'grid', type: 'grid', attrs: {x: 10, y: 5}, cells: [[1, null, 'panel']], gap: 2,
        item: {size: 20, components: [
          {id: 'panel-shell', type: 'background', source: {fill: 'white'}},
          {id: 'power-bar', type: 'bar', tint: 'red.base'},
          {id: 'reference-bar', type: 'bar', tint: '#003300'},
          {id: 'panel-label', type: 'text', tint: '#002244'},
        ]}},
    ]},
    {id: 'wire', type: 'relations', links: [{source: 'grid.0.0', target: 'grid.0.2', zIndex: 3}]},
  ];
  const document = convertBlueprint(source);
  const core = createDocumentCore(document);
  try {
    assert.deepEqual(core.structure.cellsOf('grid'), ['grid.0.0', 'grid.0.2']);
    assert.deepEqual(core.structure.serialMembersOf('wire'), ['grid.0.0', 'grid.0.2']);
    assert.equal(core.structure.get('grid.0.2').placement.x, 84);
    for (const id of ['grid.0.0', 'grid.0.2']) {
      assert.deepEqual(core.binding(id).elements.map(({id}) => id), ['background', 'bar:power-bar', 'bar:reference-bar', 'text']);
    }
    core.objects.update('grid.0.0', {elements:{update: [{id:'bar:power-bar',visible:false,fill:'#0000ff',frame:{heightFraction:.6}}]}});
    const first = core.elementValues('grid.0.0');
    const power = first['bar:power-bar'], reference = first['bar:reference-bar'];
    assert.deepEqual([power.visible,power.fill,power.frame.heightFraction], [false, '#0000ff', .6]);
    assert.deepEqual([first.background.visible ?? true, first.background.fill, first.text.fill], [true, '#FFFFFF', '#002244']);
    assert.deepEqual([reference.visible ?? true,reference.fill,reference.frame.heightFraction], [true, '#003300', 1]);
    const second = core.elementValues('grid.0.2');
    const other = second['bar:power-bar'];
    assert.deepEqual([other.visible ?? true,other.fill,other.frame.heightFraction], [true, '#EF4444', 1]);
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
  const document = convertBlueprint(blueprint);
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
  const document = convertBlueprint([
    {id: 'roof', type: 'grid', cells: [[1, 1]], item: {size: 20}},
    {id: 'dc', type: 'item'},
    inverter('i1'), second,
    string('s1', 'i1:dc:mppt'), string('s2', 'i2:dc:mppt'), string('direct', 'i1'), string('bare', 'mppt'),
  ]);
  assert.deepEqual(document.structure.find(({id}) => id === 'i1').attributes,
    {display: 'inverter', inverterType: 'string'});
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

test('separate legacy link runs preserve their string ID, layout paths and tree parent', () => {
  const links = [{source:'roof.0.0',target:'roof.0.1'}, {source:'roof.0.2',target:'roof.0.3'}];
  const document = convertBlueprint([
    {id:'roof',type:'grid',cells:[[1,1,1,1]],item:{size:20}},
    {id:'inverter',type:'item',attrs:{display:'inverter'}},
    {id:'string',type:'relations',label:'S1',attrs:{display:'string',metadata:{parent:'inverter'}},
      style:{color:'#228833'},links},
  ]);
  document.appearance.treeView = {defaultNode:{size:{width:20,height:20},elements:[
    {id:'body',kind:'rect',fill:'#ffffff'},
  ]}};
  const layout = createDocumentCore(document,'layoutView');
  const tree = createDocumentCore(document,'treeView');
  try {
    for (const core of [layout, tree]) {
      assert.deepEqual(core.structure.get('string'), {
        id:'string',kind:'connection',label:'S1',attributes:{display:'string'},links,
      });
      assert.equal(core.structure.parentOf('string'),'inverter');
      assert.deepEqual(core.structure.childrenOf('inverter'),['string']);
      assert.deepEqual(core.structure.connectionsOf('roof.0.3'),['string']);
      assert.equal(core.structure.serialMembersOf('string'),null);
    }
    assert.deepEqual(connectionStrokePaths(layout.structure.get('string').links), [
      {ids:['roof.0.0','roof.0.1'],closed:false},
      {ids:['roof.0.2','roof.0.3'],closed:false},
    ]);
    layout.objects.update('string',{style:{color:'#aa0000'}});
    assert.equal(layout.objects.get('string').appearance.style.color,'#aa0000');
    assert.deepEqual(tree.sequence().filter(row => row.type === 'object').map(row => row.id),
      ['inverter','string']);
  } finally {
    layout.dispose();
    tree.dispose();
  }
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
  assert.deepEqual(convertBlueprint(makeBlueprint(false)), original);
  const hierarchies = original.structure.filter(row => row.kind === 'hierarchy');
  assert.equal(hierarchies.length, 4);
  for (const {id, target} of hierarchies) {
    assert.match(id, /^[0-9A-Za-z]{15}$/);
    assert.equal(reparented.structure.find(row => row.kind === 'hierarchy' && row.target === target)?.id, id);
  }
  for (const [document, moved] of [[original, false], [reparented, true]]) {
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
  const baseline = convertBlueprint(source).structure.find(row => row.kind === 'hierarchy');
  // Preserve generated IDs across dependency upgrades as well as repeated imports.
  assert.equal(baseline.id, '1p4dbnzpSvqXKID');
  const blocked = [...source, {id: baseline.id, type: 'item'}];
  const document = convertBlueprint(blocked);
  const edge = document.structure.find(row => row.kind === 'hierarchy');
  assert.notEqual(edge.id, baseline.id);
  assert.deepEqual(convertBlueprint(blocked), document);
  const core = createDocumentCore(document);
  try {
    assert.equal(core.structure.get(baseline.id).kind, 'object');
    assert.deepEqual(core.structure.get(edge.id), edge);
  } finally { core.dispose(); }
});

test('duplicate MPPT IDs leave the string connection available when hierarchy is unresolved', () => {
  const document = convertBlueprint([
    {id: 'roof', type: 'grid', cells: [[1, 1]], item: {size: 20}},
    {id: 'inv', type: 'item', attrs: {display: 'inverter', metadata: {
      inverterType: 'string',
      wiring: {dcSwitches: [{id: 'dc', mppts: [{id: 'mppt'}, {id: 'mppt'}]}]},
    }}},
    {id: 'str', type: 'relations', attrs: {display: 'string', metadata: {parent: 'inv:dc:mppt'}},
      links: [{source: 'roof.0.0', target: 'roof.0.1'}]},
  ]);
  const core = createDocumentCore(document);
  try {
    assert.equal(core.structure.parentOf('str'), undefined);
    assert.deepEqual(core.structure.serialMembersOf('str'), ['roof.0.0', 'roof.0.1']);
  } finally { core.dispose(); }
});

test('equal definitions share while keeping per-object element values independent', () => {
  const device = (id, text, fontSize = 12, iconId = 'status', textId = 'status:asset:1') => ({
    id, type: 'item', size: 40, components: [
      {id: iconId, type: 'icon', source: '/icon.svg'},
      {id: textId, type: 'text', text, style: {fontSize}},
    ],
  });
  const document = convertBlueprint([
    device('a', 'PV'), device('b', 'PV', 12, 'other-icon', 'other-label'),
    device('c', 'ESS'), device('different', 'PV', 18),
    {id: 'empty', type: 'item', components: []},
  ]);
  assert.equal(definitionOf(document, 'a'), definitionOf(document, 'b'));
  assert.notEqual(definitionOf(document, 'a'), definitionOf(document, 'c'));
  assert.notEqual(definitionOf(document, 'a'), definitionOf(document, 'different'));
  assert.deepEqual(definitionOf(document, 'a').elements.filter(isBaseElement).map(({id}) => id), ['icon', 'text']);
  const [asset] = Object.entries(document.appearance.assets).find(([,entry]) => entry.source === '/icon.svg');
  const core = createDocumentCore(document);
  try {
    for (const id of ['a', 'b', 'c']) {
      assert.equal(core.elementValues(id).icon.asset, asset);
    }
    core.objects.update('a', {elements: {update: [{id:'text',text:'New'}]}});
    assert.deepEqual(['a', 'b', 'c', 'different'].map(id => core.objects.get(id).appearance.elements.find(element => element.id === 'text').text), ['New', 'PV', 'ESS', 'PV']);
  } finally { core.dispose(); }
});

test('fixed inverter image variants preserve layout and switch independently even when two aliases share an asset', () => {
  const input = [{id:'device', type:'item', size:40, attrs:{display:'inverter'}, components:[
    {type:'background', source:{fill:'white'}},
    {type:'icon', source:'cloud_alert', size:12},
  ]}];
  const document = convertBlueprint(input);
  assert.deepEqual(Object.keys(document).sort(), ['appearance','structure']);
  const core = createDocumentCore(document);
  try {
    const values = core.elementValues('device');
    const [loading, warning] = [values['icon:image:loading'], values['icon:image:warning']];
    const cloudAlert = values['icon:image:cloudAlert'];
    assert.equal(values['background:image:inverterFrame'].asset, resolveBlueprintImage('inverter_frame'));
    assert.equal(cloudAlert.asset, values.icon.asset);
    assert.equal(document.appearance.assets[cloudAlert.asset].source, resolveBlueprintImage('cloud_alert'));
    assert.equal(values.icon.frame.width,12);
    assert.equal(loading.frame.width,28);
    assert.equal(warning.frame.width,28);
    assert.notDeepEqual(loading.frame.inset,warning.frame.inset);
    assert.equal(warning.visible,false);
    core.objects.update('device', {elements:{update: [{id:'icon:image:loading',visible:true}]}});
    assert.equal(core.elementValues('device')['icon:image:warning'].visible,false);
    assert.equal(core.elementValues('device')['icon:image:loading'].visible,true);
  } finally { core.dispose(); }
});

test('repeated roles get stable IDs for named and unnamed components in paint order', () => {
  const icon = {type:'icon',source:'warning'};
  const document = convertBlueprint([{id:'a',type:'item',components:[
    {type:'text',id:'label',text:'PV',zIndex:3},
    icon,
    {type:'text',id:'value/@',text:'1 W',zIndex:1},
    icon,
  ]}]);
  const elements = definitionOf(document,'a').elements;
  assert.deepEqual(elements.filter(isBaseElement).map(({id}) => id),[
    'icon:@0','icon:@1','text:value%2F%40','text:label',
  ]);
  assert.ok(elements.some(({id})=>id==='icon:@0:image:loading'));
  assert.ok(elements.some(({id})=>id==='icon:@1:image:loading'));
  assert.ok(elements.every(({id})=>!id.endsWith(':image:warning')));
});

test('conversion omits unresolved backgrounds and keeps unresolved icons hidden with status variants', () => {
  const input = [{id:'a',type:'item',components:[
    {type:'background',source:'unresolved'},
    {type:'icon',source:'__proto__'},
  ]}];
  const result = convertBlueprint(input);
  const core = createDocumentCore(result);
  try {
    assert.deepEqual(core.binding('a').elements.filter(isBaseElement).map(({id,asset}) => [id,asset]),[
      ['icon',resolveBlueprintImage('object')],
    ]);
    const values = core.elementValues('a');
    assert.equal(values.icon.visible,false);
    assert.equal(values['icon:image:loading'].asset,resolveBlueprintImage('loading'));
    assert.equal(values['icon:image:warning'].asset,resolveBlueprintImage('warning'));
  } finally { core.dispose(); }
});

test('equivalent rectangle alpha shares a definition regardless of its source', () => {
  const document = convertBlueprint([
    {id: 'fill', type: 'rect', fill: 'rgba(255, 255, 255, 0.5)'},
    {id: 'attrs', type: 'rect', fill: 'white', attrs: {alpha: 0.5}},
  ]);
  assert.equal(definitionOf(document, 'fill'), definitionOf(document, 'attrs'));
  assert.equal(definitionOf(document, 'fill').elements[0].alpha, 0.5);
});

test('conversion registers only shared image sources, including authored fallback references', () => {
  const sharedUrl = '/shared.svg';
  const input = [
    {id: 'plan', type: 'image', source: 'https://example.test/plan.png'},
    {id: 'panel', type: 'grid', cells: [[1, 1]], item: {components: [
      {type: 'background', source: '/panel.png'},
      {type: 'icon', source: sharedUrl},
    ]}},
    {id: 'second-panel', type: 'grid', cells: [[1, 1]], item: {components: [
      {id: 'another-bg', type: 'background', source: '/panel.png'},
      {id: 'another-icon', type: 'icon', source: sharedUrl},
    ]}},
    {id: 'inverter', type: 'item', components: [{type: 'background', source: {src: sharedUrl}}]},
  ];
  const document = convertBlueprint(input);
  const assets = new Map(Object.entries(document.appearance.assets).map(([name,{source}]) => [source,name]));
  const name = assets.get(sharedUrl), panelAsset = assets.get('/panel.png');
  assert.deepEqual(document.appearance.assets, {
    [name]:{source:sharedUrl},[panelAsset]:{source:'/panel.png'},...fileStatusAssets,
  });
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

});

test('the background fills the owner independently of its padding and margin', () => {
  const bounds = {width:60,height:70};
  const document = convertBlueprint([{id:'inv',type:'item',size:bounds,padding:10,
    components:[{type:'background',source:{fill:'white'},margin:5}]}]);
  const [background] = definitionOf(document,'inv').elements;
  assert.deepEqual(layout(background.frame,bounds),{x:0,y:0,width:60,height:70});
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
  const document = convertBlueprint(input);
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
    const document = convertBlueprint(raw);
    const core = createDocumentCore(document);
    try {
      for (const bounds of [size, {width: 60, height: 70}]) {
        core.objects.update('p', {bounds});
        const object = core.objects.get('p');
        const w = (bounds.width - 6) / 2, h = (bounds.height - 6) / 4;
        for (const [i, element] of object.appearance.elements.filter(isBaseElement).entries()) {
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
  const document = convertBlueprint([{id: 'p', type: 'item', size, padding: 3, components: elements}]);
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

test('conversion omits owner and group scale while preserving rotation and translation', () => {
  const source = [{id:'group',type:'group',attrs:{x:10,y:20,angle:90,scaleX:2,scaleY:-1},children:[
    {id:'scaled',type:'item',attrs:{x:5,y:0,angle:45,scaleX:-1,scaleY:3},size:20,
      components:[{id:'label',type:'text',text:'A',attrs:{scaleX:2}}]},
    {id:'unit',type:'item',attrs:{scaleX:1,scaleY:1},size:20,components:[]},
    {id:'omitted',type:'item',size:20,components:[]},
  ]}];
  const document=convertBlueprint(source);
  const scaled=document.structure.find(row=>row.id==='scaled');
  assert.ok(Math.abs(scaled.placement.x-10)<1e-10);
  assert.equal(scaled.placement.y,25);
  assert.equal(scaled.placement.angle,135);
  createDocumentCore(document).dispose();
});

test('all catalog names and legacy aliases resolve to the uploaded SVGs', () => {
  const names = [
    'inverter','edge','combiner','stick','router','insolation_sensor','fire_sensor',
    'loading','device','warning','wifi','cloud_alert','inverter_frame','ess','dc_switch','mppt','string','object',
  ];
  const input = names.map(name => ({id: name, type: 'item', size: 40,
    components: [{id: 'icon', type: 'icon', source: name}]}));
  const result = convertBlueprint(input);
  const core=createDocumentCore(result);
  try {
    const urls = names.map(name => {
      const asset = core.objects.get(name).appearance.elements[0].asset;
      const url = result.appearance.assets[asset]?.source ?? asset;
      assert.match(url,/^https:\/\/file\.conalog\.com\/files\/patch-map\/2026\/11-26\/[a-z0-9]+\.svg$/);
      assert.equal(url,resolveBlueprintImage(name));
      return url;
    });
    assert.equal(new Set(urls).size,names.length);
    assert.equal(resolveBlueprintImage('plantmapEdge'),resolveBlueprintImage('edge'));
    assert.equal(resolveBlueprintImage('inverterFrame'),resolveBlueprintImage('inverter_frame'));
    assert.equal(resolveBlueprintImage('cloudAlert'),resolveBlueprintImage('cloud_alert'));
    assert.equal(resolveBlueprintImage('wiringDcSwitch'),resolveBlueprintImage('dc_switch'));
    assert.equal(resolveBlueprintImage('wiringMppt'),resolveBlueprintImage('mppt'));
    assert.equal(resolveBlueprintImage('wiringString'),resolveBlueprintImage('string'));
  } finally {core.dispose();}
});

test('legacy images retain RGB and themed tint for authored and replacement sources', () => {
  const document = convertBlueprint([{id:'p',type:'item',components:[
    {id:'status',type:'icon',source:'warning',tint:'removed.theme.color'},
    {id:'white',type:'icon',source:'wifi',tint:0xffffff},
    {id:'edge',type:'icon',source:'plantmapEdge',tint:'primary.default'},
    {id:'background',type:'background',source:'/background.svg',tint:0},
    {id:'bar',type:'bar',tint:'#123456'},
  ]}]);
  const images=definitionOf(document,'p').elements.filter(e=>e.kind==='image');
  assert.ok(images.some(e=>e.id==='icon:edge:image:wifi'));
  for (const image of images) {
    const tint = image.id === 'background' ? '#000000' : image.id.startsWith('icon:edge') ? {token:'primary.base'} : undefined;
    assert.deepEqual(image.tint, tint, image.id);
  }
  assert.equal(definitionOf(document,'p').elements.find(e=>e.id==='bar').fill,'#123456');
  createDocumentCore(document).dispose();
});

test('all standalone primitives retain structure identity, attributes, hierarchy and connection endpoints', () => {
  const input=[
    {id:'device',type:'item',size:40},
    {id:'title',type:'text',text:'Area',attrs:{x:10,y:20,metadata:{parent:'device',display:'caption',note:'keep'}}},
    {id:'backdrop',type:'image',source:'/map.png',size:{width:100,height:60}},
    {id:'box',type:'rect',fill:'white',size:20,locked:true},
    {id:'wire',type:'relations',locked:true,links:[{source:'title',target:'box'}]},
  ];
  const document=convertBlueprint(input);
  const core=createDocumentCore(document);
  try {
    for(const id of ['title','backdrop','box']) {
      assert.equal(core.structure.get(id).kind,'object');
      assert.equal(core.binding(id).interactive,id !== 'box');
      assert.equal(core.objects.get(id).appearance.elements[0].id, {title:'text',backdrop:'image',box:'rect'}[id]);
      assert.equal(document.appearance.layoutView.scene.some(e=>e.id===id),false);
    }
    assert.deepEqual(core.structure.get('title').attributes,{parent:'device',display:'text',note:'keep'});
    assert.deepEqual(core.structure.get('box').attributes,{display:'rect'});
    assert.equal(document.structure.find(row=>row.id==='backdrop').attributes,undefined);
    assert.equal(core.structure.parentOf('title'),'device');
    assert.deepEqual(core.structure.connectionsOf('title'),['wire']);
    core.objects.update('title',{bounds:{width:80,height:24}});
    assert.deepEqual(core.structure.get('title').bounds,{width:80,height:24});
  }finally{core.dispose();}
});

test('conversion rounds numeric data to two decimal places without changing source, strings or shared definitions', () => {
  const input=[{id:'p1.2345',type:'item',attrs:{x:1.005,y:-1.235,metadata:{amount:1.2345}},
    size:{width:100.555,height:60.444},components:[
      {type:'text',text:'1.2345',style:{fontSize:12.345}},
      {type:'icon',source:'/1.2345.svg'},
    ]}];
  const original=structuredClone(input);
  const document=convertBlueprint(input);
  const row=document.structure[0];
  assert.deepEqual(row.placement,{x:1.01,y:-1.24});
  assert.deepEqual(row.bounds,{width:100.56,height:60.44});
  assert.equal(row.attributes.amount,1.23);
  assert.equal(row.id,'p1.2345');
  const es=definitionOf(document,row.id).elements;
  assert.equal(es[0].font.size,12.35);assert.equal(es[0].text,'1.2345');
  assert.equal(es[1].asset,'/1.2345.svg');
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
    const document=convertBlueprint([{id:'p',type:'rect',size:40,attrs:{x:input,y:0},fill:'white'}]);
    assert.equal(document.structure[0].placement.x,expected,String(input));
  }
});

test('conversion preserves signed rotation ties through composition and turn normalization', () => {
  const item = (id, angle) => ({id,type:'item',attrs:{angle}});
  const document = convertBlueprint([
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
    const document = convertBlueprint([{id:'group',type:'group',attrs:{angle},children:[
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
      const document = convertBlueprint([{id:'outer',type:'group',attrs:{x:.003*sign,angle},children:[
        {id:'inner',type:'group',children:[
          {id:'child',type:'item',attrs:{[axis]:offset*direction*sign}},
        ]},
      ]}]);
      assert.equal(document.structure[0].placement.x,expected*sign,`${angle}/${offset}/${sign}`);
      assert.equal(document.structure[0].placement.y,0);
    }
    const document = convertBlueprint([{id:'outer',type:'group',attrs:{x:.003*sign,angle},children:[
      {id:'inner',type:'group',attrs:{[axis]:.004*direction*sign},children:[
        {id:'child',type:'item',attrs:{[axis]:.018*direction*sign}},
      ]},
    ]}]);
    assert.equal(document.structure[0].placement.x,.03*sign);
  }
});

test('conversion rounds percent dimensions without passing authored decimal text through a float', () => {
  const document = convertBlueprint([{id:'a',type:'item',components:[{
    type:'icon',source:'/icon.svg',size:{width:'0.024999999999999999%',height:{unit:'%',value:5e-9}},
  }]}]);
  const frame = definitionOf(document,'a').elements[0].frame;
  assert.equal(frame.width,'0.02%');
  assert.equal(frame.height,'0%');
  createDocumentCore(document).dispose();
});

test('percentage bar fractions use unrounded authored units', () => {
  for (const [height,expected] of [
    ['0.499%',0],[{unit:'%',value:.499},0],['1.499%',.01],[{unit:'%',value:1.499},.01],
    ['100.004%',1],[{unit:'%',value:100.004},1],
  ]) {
    const document = convertBlueprint([{id:'panel',type:'item',size:{width:10000,height:100},components:[{
      type:'bar',size:{width:'1.499%',height},
    }]}]);
    const bar = definitionOf(document,'panel').elements[0];
    assert.deepEqual(bar.frame,{anchor:'bottom',width:'1.5%',height:'100%',heightFraction:expected});
    createDocumentCore(document).dispose();
  }
  for (const invalid of [-1,Infinity,NaN]) {
    assert.throws(() => convertBlueprint([{id:'a',type:'item',components:[{
      type:'bar',size:{unit:'%',value:invalid},
    }]}]),/size: invalid number/);
  }
});

test('authored frame sizes, offsets and insets share decimal normalization', () => {
  const document = convertBlueprint([{id:'a',type:'item',size:1,padding:{top:.1},components:[
    {id:'title',type:'text',text:'PV',attrs:{x:.003},margin:{top:.235,left:.1,right:.144}},
    {id:'icon',type:'icon',source:'/icon.svg',size:{width:'1.004999999999999999px',height:'10.075%'},
      attrs:{x:-.003},margin:{right:.022},placement:'right'},
    {id:'bar',type:'bar',size:{width:1,height:'0.024999999999999999px'}},
  ]}]);
  const [title,icon,bar] = definitionOf(document,'a').elements.filter(isBaseElement);
  assert.equal(title.frame.inset.top,.34);
  assert.equal(title.frame.x,.03);
  assert.equal(icon.frame.width,1);
  assert.equal(icon.frame.height,'10.08%');
  assert.equal(icon.frame.x,-.03);
  assert.equal(bar.frame.heightFraction,.03);
  createDocumentCore(document).dispose();
});

test('conversion rounds sparse attribute entries and preserves opaque dates', () => {
  const commissionedAt = new Date('2024-01-01');
  const channels = new Array(3);
  channels[0] = 1.23456;
  const document = convertBlueprint([{id:'a',type:'item',attrs:{metadata:{commissionedAt,channels}}}]);
  const fields = document.structure[0].attributes;
  assert.deepEqual(fields.commissionedAt,commissionedAt);
  assert.notEqual(fields.commissionedAt,commissionedAt);
  assert.equal(fields.channels.length,3);
  assert.equal(Object.hasOwn(fields.channels,1),false);
  assert.deepEqual(JSON.parse(JSON.stringify(fields)),{commissionedAt:'2024-01-01T00:00:00.000Z',channels:[1.23,null,null]});
});

test('conversion rounds enumerable class state and detaches opaque attribute data', () => {
  class Reading {
    voltage = 10.075;
    range = {max:24.995};
  }
  const input = new Reading();
  const mapping = new Map([['state',{active:true}]]);
  const document = convertBlueprint([{id:'a',type:'item',attrs:{metadata:{input,mapping}}}]);
  const fields = document.structure[0].attributes;
  assert.deepEqual(fields.input,{voltage:10.08,range:{max:25}});
  assert.notEqual(fields.input.range,input.range);
  assert.notEqual(fields.mapping,mapping);
  assert.notEqual(fields.mapping.get('state'),mapping.get('state'));
  assert.equal(input.voltage,10.075);
});


test('rounding retains default omission and shares definitions after rounding', () => {
  const document=convertBlueprint([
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
  const original=structuredClone(input),document=convertBlueprint(input);
  const core=createDocumentCore(document);
  try {
    for(const [id,label] of [['root','Root'],['attrs','Attribute'],['metadata','Metadata'],['empty',''],['grid','Array'],['connection','Circuit']]) {
      const row=core.structure.get(id);assert.equal(row.label,label);
      assert.equal(Object.hasOwn(row.attributes??{},'label'),false);
    }
    assert.equal(Object.hasOwn(core.structure.get('absent'),'label'),false);
    assert.equal(core.objects.get('root').structure.label,'Root');
    assert.equal(core.objects.get('root').appearance.elements[0].text,'Display');
    core.objects.update('root',{elements:{update: [{id:'text',text:'Changed display'}]}});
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
  const original=structuredClone(input),document=convertBlueprint(input);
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
  assert.deepEqual(input,original);
});

test('connection attributes drive scoped string parents and singleton removal', () => {
  const links = [{source:'roof.0.0',target:'roof.0.1'}];
  const document = convertBlueprint([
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
});

test('standalone image and rectangle element IDs match their primitive kinds and remain directly mutable', () => {
  const document=convertBlueprint([
    {id:'photo',type:'image',source:'/photo.png',size:40},
    {id:'box',type:'rect',fill:'white',size:40},
    {id:'device',type:'item',size:40,components:[{type:'icon',source:'/device.svg'},{type:'background',source:{fill:'white'}}]},
  ]);
  assert.equal(definitionOf(document,'photo').elements[0].id,'image');
  assert.equal(definitionOf(document,'box').elements[0].id,'rect');
  assert.deepEqual(definitionOf(document,'device').elements.filter(isBaseElement).map(e=>e.id),['icon','background']);
  const core=createDocumentCore(document);
  try{
    core.objects.update('photo',{elements:{update: [{id:'image',asset:'/updated.png'}]}});
    core.objects.update('box',{elements:{update: [{id:'rect',fill:'#123456'}]}});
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
  const a=convertBlueprint(input),b=convertBlueprint(input);
  assert.deepEqual(a.appearance,b.appearance);
  const entries=new Map(a.appearance.layoutView.scene.map(e=>[e.ref,e]));
  assert.equal(entries.get('a').definition,'edge');assert.equal(entries.get('b').definition,'edge');
  assert.equal(entries.get('c').definition,'combiner');assert.equal(entries.get('d').definition,'combiner');
  assert.equal(entries.get('one').definition,'edge2');assert.equal(entries.get('e').definition,'edge3');
  assert.equal(entries.get('ga').definition,'panel');
  assert.equal(Object.hasOwn(a.appearance.definitions,'__proto__'),false);
  createDocumentCore(a).dispose();
  const shared=convertBlueprint([item('x','edge'),item('y','combiner')]);
  const [x,y]=shared.appearance.layoutView.scene;
  assert.equal(x.definition,y.definition);assert.equal(x.definition,'equipment');
});

test('asset/color variants share composition while effective values, and authored resets stay independent', () => {
  const item=(id,display,asset,fill,color)=>({id,type:'item',attrs:{display},size:40,components:[
    {id:'body',type:'background',source:{type:'rect',fill,borderWidth:2,borderColor:color}},
    {id:'status',type:'icon',source:asset,size:20},
    {id:'label',type:'text',text:'PV',tint:fill,style:{fontSize:12}},
  ]});
  const input=[item('a','edge','/edge.svg','#ff0000','#000000'),
    item('b','combiner','/combiner.svg','#00ff00','#ffffff'),item('c','combiner','/combiner.svg','#00ff00','#ffffff')];
  const original=structuredClone(input),document=convertBlueprint(input);
  const scene=new Map(document.appearance.layoutView.scene.map(row=>[row.ref,row]));
  assert.equal(scene.get('a').definition,'equipment');assert.equal(scene.get('b').definition,'equipment');
  assert.equal(Object.keys(document.appearance.definitions).length,1);
  const {elements}=scene.get('b').overrides;
  assert.deepEqual(elements.find(e=>e.id==='background'),{id:'background',fill:'#00ff00',border:{color:'#ffffff'}});
  const alias=elements.find(e=>e.id==='icon').asset;
  assert.equal(document.appearance.assets[alias].source,'/combiner.svg');
  assert.equal(elements.find(e=>e.id==='icon').asset,alias);
  const core=createDocumentCore(document);
  try {
    const authored=structuredClone(core.elementValues('b'));
    assert.equal(core.elementValues('a').background.fill,'#ff0000');
    assert.equal(core.elementValues('b').background.fill,'#00ff00');
    assert.equal(core.elementValues('b').text.fill,'#00ff00');
    core.objects.update('b',{elements:{update: [{id:'icon',asset:'/changed.svg'},{id:'background',fill:'#000000',border:{color:'#123456'}}]}});
    core.objects.update('b',{elements:{update: [{id:'icon',asset:null},{id:'background',fill:null,border:{color:null}}]}});
    assert.deepEqual(core.elementValues('b'),authored);
    assert.deepEqual(core.elementValues('c'),authored);
    assert.equal(core.elementValues('a').icon.asset,'/edge.svg');
  }finally{core.dispose();}
  assert.deepEqual(input,original);
});

test('variant sharing retains differences in element IDs, order, geometry, text, alpha and font', () => {
  const ids=convertBlueprint([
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
  for(const change of variants){const document=convertBlueprint([base,{...structuredClone(base),...change,id:'b'}]);
    assert.equal(Object.keys(document.appearance.definitions).length,0);
    assert.ok(document.appearance.layoutView.scene.every(e=>e.elements&&!e.overrides));
  }
});

test('shared image templates omit every asset and use readable collision-safe names', () => {
  const input=['/one.svg','/one.svg','/two.svg','/two.svg'].map((source,i)=>({
    id:String(i),type:'item',attrs:{display:'edge'},size:40,components:[{type:'icon',source,size:20}],
  }));
  const document=convertBlueprint(input);
  assert.deepEqual(document.appearance.assets,{edge:{source:'/one.svg'},edge2:{source:'/two.svg'},...fileStatusAssets});
  assert.equal(Object.hasOwn(document.appearance.definitions.edge.elements[0],'asset'),false);
  for(const [i,entry]of document.appearance.layoutView.scene.entries()){
    const expected=i<2?'edge':'edge2';
    assert.deepEqual(entry.overrides.elements.filter(isBaseElement),[{id:'icon',asset:expected}]);
  }
  createDocumentCore(document).dispose();
});

test('Pixi layer names become structural labels without overwriting metadata names', () => {
  const {structure} = convertBlueprint([
    {type:'rect', id:'r', size:20, attrs:{name:'QA 0', metadata:{name:'equipment'}}},
    {type:'grid', id:'g', cells:[[1]], item:{size:10}, attrs:{name:'Roof'}},
    {type:'text', id:'t', text:'body', label:'Renamed', attrs:{name:'Original'}},
    {type:'relations', id:'s', attrs:{name:'String'}, links:[{source:'r', target:'g.0.0'}]},
  ]);
  assert.deepEqual(structure.map(row => row.label), ['QA 0','Roof','Renamed','String']);
  assert.equal(structure[0].attributes.name, 'equipment');
  for (const row of structure.slice(1)) assert.equal(row.attributes?.name, undefined);
});
