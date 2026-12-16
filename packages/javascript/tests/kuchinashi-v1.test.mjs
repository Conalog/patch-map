import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {createReader} from '@conalog/patch-map/headless';
import {convertBlueprint} from '../src/convert.mjs';
import {createDocumentCore} from '../src/core.mjs';
import {convertKuchinashiV1} from '../tools/kuchinashi-v1.mjs';
import {layout} from '../src/element-geometry.mjs';

const percent = value => ({unit:'%',value});
function fixture() {
  return [
    {id:'G',type:'grid',attrs:{x:10,y:20,angle:135},gap:{x:4,y:4},cells:[[1,null,1]],
      item:{size:{width:40,height:80},components:[
        {id:'body',type:'background',source:{type:'rect',fill:'white'},size:{width:percent(100),height:percent(100)}},
        {id:'bar',type:'bar',show:false,placement:'bottom',source:{type:'rect',fill:'#ffffff'},tint:0x123456,
          size:{width:percent(100),height:percent(90)}},
      ]}},
    {id:'I',type:'item',label:'Inverter',attrs:{x:200,y:20,angle:0},size:{width:50,height:50},components:[]},
    {id:'S',type:'relations',label:'String',attrs:{display:'string',metadata:{parent:'I'}},
      links:[{source:'G.0.0',target:'G.0.2'}],style:{width:3,color:'#335577',cap:'round',join:'round'}},
  ];
}

test('v1 import preserves occupancy, source paint order, rotated placement, per-element orientation and parent refs',()=>{
  const source=fixture();
  const original=structuredClone(source);
  const {document,initial,inventory,losses}=convertKuchinashiV1(source);
  assert.deepEqual(source,original);
  assert.deepEqual(Object.keys(document).sort(), ['appearance', 'structure']);
  assert.deepEqual(document.structure.map(row=>row.kind),['grid','object','connection','hierarchy']);
  const grid=document.structure[0];
  assert.deepEqual([grid.rows,grid.columns,grid.emptyCells],[1,3,[[0,1]]]);
  assert.equal(grid.placement.angle,135);
  const {id: edgeId, ...edge} = document.structure[3];
  assert.match(edgeId, /^[0-9A-Za-z]{15}$/);
  assert.deepEqual(edge,{kind:'hierarchy',source:'I',target:'S'});
  assert.deepEqual(document.appearance.layoutView.scene.map(row=>row.ref),['G','I','S']);
  assert.equal(document.appearance.definitions.G.elements[0].orientation,undefined);
  assert.equal(document.appearance.definitions.G.elements[1].orientation,'readable');
  assert.equal(document.appearance.definitions.G.elements[1].frame.anchor,'bottom');
  assert.equal(document.appearance.definitions.G.elements[1].frame.height,'90%');
  assert.deepEqual(document.appearance.layoutView.scene[2],{ref:'S',visible:true,kind:'line',color:'#335577',width:3,cap:'round',join:'round'});
  assert.deepEqual(document.appearance.treeView.roots,['I']);
  assert.deepEqual(document.appearance.treeView.nodes.find(row=>row.ref==='S').overrides,{elements:[{id:'label',text:'String'}]});
  assert.ok(!('initial' in document));
  assert.ok(!JSON.stringify(document).includes('connectionMembers'));
  assert.deepEqual(initial,[]);
  assert.equal(document.appearance.definitions.G.elements[1].visible,false);
  assert.equal(document.appearance.definitions.G.elements[1].frame.heightFraction,1);
  assert.equal(document.appearance.definitions.G.elements[1].fill,'#123456');
  assert.equal(Object.hasOwn(document.appearance.definitions.G.elements[1],'tint'),false);
  assert.equal(inventory.parents,1);
  assert.deepEqual(losses,[]);
});

test('grid operational bars reserve the element ID used by browser regression tests', () => {
  const source = fixture();
  const [body,bar] = source[0].item.components;
  body.id = 'bar';
  bar.id = 'authored-grid-bar';
  source[0].item.components.splice(1,0,{...body,id:'bar-2'});
  source[1].components.push({...bar,id:'authored-object-bar'});

  const {document} = convertKuchinashiV1(source);
  assert.deepEqual(document.appearance.definitions.G.elements.map(element => element.id),['bar-3','bar-2','bar']);
  assert.equal(document.appearance.definitions.G.elements[2].frame.heightFraction,1);
  assert.equal(document.appearance.definitions.I.elements[0].id,'authored-object-bar');
  assert.equal(bar.id,'authored-grid-bar');

  bar.id = 'bar';
  const canonical = convertKuchinashiV1(source).document.appearance.definitions.G.elements;
  assert.deepEqual(canonical.map(element => element.id),['bar-3','bar-2','bar']);
});

test('alpha spacing preserves padding-based component sizes, anchor margins and text fitting without stored margin',()=>{
  const image = 'https://example.invalid/icon.svg';
  const source = ['top','center','bottom'].map(anchor => ({
    id:anchor,type:'item',attrs:{x:0,y:0},size:{width:100,height:80},
    padding:{top:4,right:8,bottom:12,left:16},components:[
      {id:'body',type:'background',size:{width:percent(10),height:percent(10)},margin:20,source:{fill:'#ffffff'}},
      {id:'bar',type:'bar',placement:anchor,size:{width:percent(50),height:percent(50)},
        margin:{top:6,right:10,bottom:14,left:2},attrs:{x:2,y:3},source:{fill:'#ffffff'}},
      {id:'icon',type:'icon',placement:anchor,size:{width:20,height:10},
        margin:{top:6,right:10,bottom:14,left:2},attrs:{x:2,y:3},source:{src:image}},
      {id:'text',type:'text',placement:anchor,text:'Name',size:{width:1,height:1},
        margin:{top:6,right:10,bottom:14,left:2},attrs:{x:2,y:3}},
    ],
  }));
  const original = structuredClone(source);
  const {document} = convertKuchinashiV1(source,{images:{[image]:'icon.svg'}});
  assert.deepEqual(source,original);
  const core = createDocumentCore(document);
  try {
    for (const [anchor, barY, iconY, textY] of [['top',13,13,13],['center',23,34,17],['bottom',25,47,13]]) {
      const elements = core.objects.get(anchor).appearance.elements;
      const rectangles = elements.map(element => layout(element.frame, {width:100,height:80}));
      assert.deepEqual(rectangles,[
        {x:0,y:0,width:100,height:80},
        {x:37,y:barY,width:38,height:32},
        {x:46,y:iconY,width:20,height:10},
        {x:24,y:textY,width:64,height:44},
      ]);
      assert.ok(elements.every(element => !Object.hasOwn(element.frame,'margin')));
      assert.equal(elements[3].align,anchor === 'center' ? undefined : anchor);
    }
  } finally {core.dispose();}
});

test('legacy text corner and unanchored placement retains fitted glyph alignment',()=>{
  const anchors=['left','right','left-top','left-bottom','right-top','right-bottom','none'];
  const source=anchors.map(anchor=>({id:anchor,type:'item',attrs:{x:0,y:0},size:{width:40,height:80},
    components:[{id:'text',type:'text',text:'Name',placement:anchor}]}));
  const {document}=convertKuchinashiV1(source);
  for(const anchor of anchors) {
    const element=document.appearance.definitions[anchor].elements[0];
    assert.equal(element.frame.anchor,anchor);
    assert.equal(element.align,anchor==='none' ? 'left-top' : anchor);
  }
});

test('fixture text writer preserves numeric and service auto-font policies with truthful remaining losses',()=>{
  const source=[{id:'item',type:'item',attrs:{x:0,y:0},size:{width:40,height:80},components:[
    {id:'fixed',type:'text',text:'INV01',fontSize:99,style:{fontSize:9}},
    {id:'value',type:'text',text:'317 W',style:{fontFamily:'FiraCode',fontWeight:'600',fontSize:'auto',autoFont:{min:8,max:14},
      wordWrap:true,breakWords:false,wordWrapWidth:'auto',overflow:'hidden'}},
    {id:'default',type:'text',text:'Default',fontSize:99},
  ]}];
  const {document,losses}=convertKuchinashiV1(source);
  const [fixed,value,defaultText]=document.appearance.definitions.item.elements;
  assert.deepEqual(fixed.font,{size:9});
  assert.deepEqual(value.font,{size:{min:8,max:14},weight:600});
  assert.equal(value.wrap,'word');
  assert.equal(value.overflow,'clip');
  assert.deepEqual(defaultText.font,{size:16});
  assert.ok([fixed,value,defaultText].every(element=>!Object.hasOwn(element,'fit')&&!Object.hasOwn(element,'fontSize')));
  assert.deepEqual(losses.filter(row=>row.field.startsWith('components.1.style.')).map(row=>row.field),
    ['components.1.style.fontFamily','components.1.style.metrics']);
});

test('fixture manifest records unsupported text fields and invalid authored values', () => {
  const source = [{
    id: 'item', type: 'item', attrs: {x: 0, y: 0}, size: {width: 40, height: 80},
    components: [
      {id: 'label', type: 'text', text: 'A', style: {
        fontSize: '12', autoFont: {min: 9, max: 4}, fontWeight: 900,
        wordWrap: true, breakWords: true, wordWrapWidth: 100, overflow: 'visible',
        lineHeight: 15, letterSpacing: 2, fontStyle: 'italic', alpha: '0.5',
      }},
      {id: 'unwrapped', type: 'text', text: 'B', style: {
        fontWeight: 'bold', overflow: 'hidden', breakWords: true, wordWrapWidth: 100,
      }},
    ],
  }];
  const {losses} = convertKuchinashiV1(source);
  assert.deepEqual(losses.map(({field}) => field), [
    ...['autoFont', 'fontSize', 'fontWeight', 'overflow', 'wordWrapWidth', 'breakWords', 'alpha',
      'fontStyle', 'lineHeight', 'letterSpacing', 'metrics'].map(field => `components.0.style.${field}`),
    'components.1.style.metrics',
  ]);
});

test('fixture text tint and style alpha follow the shared Pixi component policy',()=>{
  const {document,losses}=convertKuchinashiV1([{id:'item',type:'item',attrs:{x:0,y:0},size:{width:40,height:80},components:[
    {id:'zero',type:'text',text:'A',tint:0,style:{fill:'#ff0000',alpha:0}},
    {id:'partial',type:'text',text:'B',tint:'#00ff00',style:{fill:'#ff0000',alpha:.5,overflow:'ellipsis'}},
    {id:'opaque',type:'text',text:'C',style:{fill:'#ff0000',alpha:1,overflow:'hidden'}},
  ]}]);
  const elements=document.appearance.definitions.item.elements;
  assert.deepEqual(elements.map(element=>element.fill),['#000000','#00ff00','#ffffff']);
  assert.deepEqual(elements.map(element=>element.overflow),['clip','ellipsis','clip']);
  assert.deepEqual(elements.map(element=>element.alpha),[0,.5,undefined]);
  assert.ok(!losses.some(row=>row.field.endsWith('.alpha') || row.field.endsWith('.opacity')));
});

test('fixture alpha combines both the grid and its item template', () => {
  const source = fixture();
  source[0].attrs.alpha = .5;
  source[0].item.attrs = {alpha:.2};
  source[0].item.components[0].attrs = {alpha:.5};
  const {document} = convertKuchinashiV1(source);
  assert.equal(document.appearance.definitions.G.elements[0].alpha,.05);
});

test('fixture rectangle colors combine legacy fill and tint and retain fill opacity', () => {
  const source = fixture();
  const bar = source[0].item.components[1];
  bar.source.fill = '#80808080';
  bar.tint = '#4080ff';
  bar.attrs = {alpha:.5};
  const {document} = convertKuchinashiV1(source);
  const converted = document.appearance.definitions.G.elements[1];
  assert.equal(converted.fill,'#204080');
  assert.equal(converted.alpha,.25);
  assert.equal(Object.hasOwn(converted,'tint'),false);
});

test('fixture alpha rounds once after composing authored component and line factors', () => {
  const source = fixture();
  const image = '/status.svg';
  source[1].attrs.alpha = .1;
  source[1].components = [
    {id:'body',type:'background',attrs:{alpha:.35}},
    {id:'status',type:'icon',attrs:{alpha:.35},source:{src:image}},
    {id:'text',type:'text',text:'PV',attrs:{alpha:.349},style:{alpha:.146,overflow:'hidden'}},
  ];
  source[2].attrs.alpha = .1;
  source[2].style.opacity = .35;
  const {document} = convertKuchinashiV1(source,{images:{[image]:'status.svg'}});
  assert.deepEqual(document.appearance.definitions.I.elements.map(element => element.alpha),[.04,.04,.01]);
  assert.equal(document.appearance.layoutView.scene.find(entry => entry.ref === 'S').alpha,.04);
});

test('legacy numeric and axis spacing, including signed sides, normalize into the sole inset field',()=>{
  const source = [{id:'item',type:'item',attrs:{x:0,y:0},size:{width:100,height:80},padding:4,components:[
    {id:'text',type:'text',text:'Name',margin:{x:2,y:3,right:-1}},
    {id:'bar',type:'bar',margin:-3,size:{width:percent(100),height:percent(100)},source:{fill:'#ffffff'}},
  ]}];
  const {document} = convertKuchinashiV1(source);
  const [text,bar] = document.appearance.definitions.item.elements;
  assert.deepEqual(text.frame.inset,{right:3,left:6,y:7});
  assert.equal(bar.frame.inset,4);
  const core=createDocumentCore(document);
  try {
    assert.deepEqual(layout(core.elementValues('item').text.frame,{width:100,height:80}),{x:4.5,y:7,width:91,height:66});
  } finally {core.dispose();}
  assert.deepEqual(layout(bar.frame, {width:100,height:80}),{x:4,y:7,width:92,height:72});
  assert.equal(bar.frame.anchor,'bottom');
  source[0].padding = {left:-2,right:-4,top:-1,bottom:-3};
  assert.deepEqual(layout(convertKuchinashiV1(source).document.appearance.definitions.item.elements[1].frame, {width:100,height:80}),{x:-2,y:2,width:106,height:84});
});

test('single-panel string migration removes only that self connection and its parent reference',()=>{
  const source=fixture();
  source.push({id:'single',type:'relations',attrs:{metadata:{display:'string',parent:'I'}},
    links:[{source:'G.0.0',target:'G.0.0'}],style:{color:'#ffffff'}});
  const result=convertKuchinashiV1(source);
  assert.deepEqual(result.inventory.removedConnections,['single']);
  assert.equal(result.inventory.panels,2);
  assert.equal(result.inventory.connections,1);
  assert.deepEqual(result.document.structure.find(row=>row.id==='S').links,source[2].links);
  assert.equal(result.document.structure.some(row=>row.id==='single'||row.target==='single'),false);
  assert.equal(result.document.appearance.layoutView.scene.some(row=>row.ref==='single'),false);
  assert.match(result.losses[0].reason,/panel retained/);
  source.at(-1).attrs.display='other';
  assert.equal(convertKuchinashiV1(source).inventory.connections,2);
});

test('both converters normalize Pixi reference endpoints before matching or classifying links', () => {
  const source = fixture();
  source[2].links = [
    {source:{id:'G.0.0'},target:'G.0.2'},
    {source:'G.0.2',target:{id:'I'}},
  ];
  source.push({id:'single-ref',type:'relations',attrs:{display:'string'},
    links:[{source:{id:'G.0.0'},target:'G.0.0'}]});
  const original = structuredClone(source);
  for (const convert of [convertBlueprint, source => convertKuchinashiV1(source).document]) {
    const result = convert(source);
    const {structure: graph} = createReader(result);
    assert.deepEqual(graph.get('S').links, [
      {source:'G.0.0',target:'G.0.2'},
      {source:'G.0.2',target:'I'},
    ]);
    assert.deepEqual(graph.serialMembersOf('S'), ['G.0.0','G.0.2','I']);
    assert.equal(graph.get('single-ref'),undefined);
    assert.deepEqual(source, original);
  }
});

test('both converters preserve general self loops and classify singleton strings before filtering', () => {
  const source = fixture();
  const gridLoop = {source:'G.0.0',target:'G.0.0'};
  const itemLoop = {source:'I',target:'I'};
  const mixed = [gridLoop,{source:'G.0.0',target:'I'}];
  for (const [id,display,links] of [
    ['single','string',[gridLoop]], ['grid-loop','other',[gridLoop]],
    ['item-loop','string',[itemLoop]], ['mixed','string',mixed],
  ]) {
    source.push({id,type:'relations',attrs:{metadata:{display}},links,
      style:{color:'#fff',cap:'round',join:'round'}});
  }
  for (const convert of [convertBlueprint, source => convertKuchinashiV1(source).document]) {
    const {structure: graph} = createReader(convert(source));
    assert.equal(graph.get('single'),undefined);
    assert.deepEqual(graph.get('grid-loop').links,[gridLoop]);
    assert.deepEqual(graph.get('item-loop').links,[itemLoop]);
    assert.deepEqual(graph.get('mixed').links,mixed);
    assert.equal(graph.serialMembersOf('mixed'),null);
  }

  const only = ['G','single','grid-loop','mixed'];
  const subset = convertKuchinashiV1(source,{}, {only});
  const fromGeneric = convertBlueprint(source.filter(row => only.includes(row.id)));
  for (const document of [subset.document,fromGeneric]) {
    const {structure: graph} = createReader(document);
    assert.equal(graph.get('single'),undefined);
    assert.deepEqual(graph.get('mixed').links,[gridLoop]);
    assert.ok(graph.get('G.0.0'));
  }
  assert.deepEqual(subset.inventory.removedConnections,['single']);
  assert.deepEqual(subset.inventory.linksReport.find(row => row.id === 'mixed'),{
    id:'mixed',total:2,included:1,excluded:1,
  });
});

test('fixture percent dimensions round at the same numeric precision boundary', () => {
  const source = fixture();
  source[0].item.components[1].size = {width:percent(.024999999999999998),height:percent(.025)};
  const {frame} = convertKuchinashiV1(source).document.appearance.definitions.G.elements[1];
  assert.equal(frame.width,'0.02%');
  assert.equal(frame.height,'0.03%');
  source[0].item.components[1].size.width = percent(Infinity);
  assert.throws(() => convertKuchinashiV1(source),/size.width: invalid number/);
});

test('fixture text insets and centered offsets use the shared decimal frame calculation', () => {
  const source = fixture();
  source[1].padding = {top:.1};
  source[1].components.push({id:'text',type:'text',text:'PV',attrs:{x:.003},
    margin:{top:.235,left:.1,right:.144}});
  const {frame} = convertKuchinashiV1(source).document.appearance.definitions.I.elements[0];
  assert.equal(frame.inset.top,.34);
  assert.equal(frame.x,.03);
});

test('explicit import preserves branch links and only reports missing legacy parents',()=>{
  const source=fixture();
  source[0].cells=[[1,1,1]];
  source[2].links=[{source:'G.0.0',target:'G.0.1'},{source:'G.0.0',target:'G.0.2'}];
  source[2].attrs.metadata.parent='absent';
  const result=convertKuchinashiV1(source);
  assert.deepEqual(result.document.structure.find(row=>row.id==='S').links,source[2].links);
  assert.deepEqual(result.document.appearance.treeView.roots,['S']);
  assert.match(result.losses[0].reason,/Parent absent/);
});

test('inactive hide retains generated cells and uses sparse visibility exceptions, while skipped cells are absent',()=>{
  const source=fixture();
  source[0].cells=[[0,1,1]];
  source[0].inactiveCellStrategy='hide';
  const hidden=convertKuchinashiV1(source);
  assert.equal(hidden.inventory.panels,3);
  assert.equal(hidden.document.structure[0].emptyCells,undefined);
  const entry=hidden.document.appearance.layoutView.scene[0];
  assert.equal(entry.definition,'G');
  assert.deepEqual(entry.cellOverrides,[{cell:[0,0],visible:false}]);
  source[2].links=[{source:'G.0.1',target:'G.0.2'}];
  delete source[0].inactiveCellStrategy;
  assert.deepEqual(convertKuchinashiV1(source).document.structure[0].emptyCells,[[0,0]]);
});

test('migration retains translucent line style and rejects unsupported item geometry explicitly',()=>{
  const source=fixture();
  source[2].style.join='bevel';
  source[2].style.opacity=.5;
  const result=convertKuchinashiV1(source);
  assert.deepEqual(result.losses.map(row=>row.field),[]);
  assert.equal(result.document.appearance.layoutView.scene[2].alpha,.5);
  source[0].item.components[0].attrs={angle:30};
  assert.throws(()=>convertKuchinashiV1(source),/G.components.0.attrs.*rotation/);
});

test('opaque analysis attributes survive import without acquiring coordinate fields or sharing nested values',()=>{
  const source=fixture();
  source[0].attrs.tiltDeg=22;
  source[0].attrs.metadata={service:{code:'panel'}};
  const result=convertKuchinashiV1(source);
  const attributes=result.document.structure[0].attributes;
  assert.deepEqual(attributes,{tiltDeg:22,metadata:{service:{code:'panel'}}});
  attributes.metadata.service.code='changed';
  assert.equal(source[0].attrs.metadata.service.code,'panel');
});

test('explicit import preserves separate link runs and validates both views before returning',()=>{
  const source=fixture();
  source[0].cells=[[1,1,1,1]];
  source[2].links=[{source:'G.0.0',target:'G.0.1'},{source:'G.0.2',target:'G.0.3'}];
  const {document}=convertKuchinashiV1(source);
  const structure=createReader(document).structure;
  assert.deepEqual(structure.get('S').links,source[2].links);
  assert.equal(structure.serialMembersOf('S'),null);
  assert.equal(structure.parentOf('S'),'I');
  source[2].links=[{source:'G.0.0',target:'G.0.1'}];
  source[0].item.components[1].id='body';
  assert.throws(()=>convertKuchinashiV1(source),/DUPLICATE_ELEMENT/);
});

test('arbitrary IDs and authored icon order preserve safe dictionaries and URL-to-asset identity',()=>{
  const first='https://example.invalid/first.svg';
  const second='https://example.invalid/second.svg';
  const source=[{id:'__proto__',type:'item',attrs:{x:0,y:0,alpha:.5},size:{width:40,height:80},components:[
    {id:'first',type:'icon',attrs:{zIndex:2},source:{src:first}},
    {id:'second',type:'icon',attrs:{zIndex:1},source:{src:second}},
    {id:'text',type:'text',text:'Name',style:{fontSize:12}},
  ]}];
  const result=convertKuchinashiV1(source,{images:{[first]:'first.svg',[second]:'second.svg'}});
  const {definitions,assets}=result.document.appearance;
  assert.equal(Object.getPrototypeOf(definitions),null);
  assert.ok(Object.hasOwn(definitions,'__proto__'));
  for (const definition of Object.values(definitions)) {
    for (const element of definition.elements ?? []) {
      assert.equal(Object.hasOwn(element, 'fontSize'), false);
    }
  }
  assert.deepEqual(definitions.__proto__.elements.map(row=>row.id),['text','second','first']);
  assert.deepEqual(definitions.__proto__.elements.map(row=>row.alpha),[.5,.5,.5]);
  for(const element of definitions.__proto__.elements.filter(row=>row.kind==='image')) {
    const original=element.id==='first' ? first:second;
    assert.equal(element.asset,result.resources.get(original));
    assert.equal(assets[element.asset].source,`/artifacts/kuchinashi/assets/${element.asset}`);
  }
  assert.ok(!result.losses.some(row=>row.field.endsWith('.opacity')));
});

test('migration retains round joins with butt caps along a continuous connection',()=>{
  const source=fixture();
  source[0].cells=[[1,1,1]];
  source[2].links=[{source:'G.0.0',target:'G.0.1'},{source:'G.0.1',target:'G.0.2'}];
  source[2].style.cap='butt';
  const result=convertKuchinashiV1(source);
  assert.equal(result.document.appearance.layoutView.scene[2].join,'round');
  assert.equal(result.document.appearance.layoutView.scene[2].cap,'butt');
  assert.ok(!result.losses.some(row=>row.field==='style.join'));
});

if (process.env.PATCHMAP_KUCHINASHI_SOURCE) {
  test('real Kuchinashi v1 document preserves all panels, cross-grid strings and valid inverter parents',async()=>{
    const source=JSON.parse(await readFile(process.env.PATCHMAP_KUCHINASHI_SOURCE,'utf8'));
    const manifest=JSON.parse(await readFile('artifacts/kuchinashi/manifest-v1.json','utf8'));
    const images=Object.fromEntries(manifest.assets.map(asset=>[asset.url,asset.file]));
    const result=convertKuchinashiV1(source,{colors:manifest.palette,images});
    const {document,inventory}=result;
    assert.deepEqual([inventory.grids,inventory.panels,inventory.connections,inventory.links,inventory.parents],[40,9336,389,8947,26]);
    const connections=document.structure.filter(row=>row.kind==='connection');
    assert.deepEqual(connections.map(({id,links})=>({id,links})),source.filter(row=>row.type==='relations').map(({id,links})=>({id,links})));
    const graph=createReader(document).structure;
    for (const {id,links} of connections) {
      assert.equal(links.length,23);
      assert.deepEqual(graph.serialMembersOf(id),[links[0].source,...links.map(link=>link.target)]);
    }
    const grids=new Set(document.structure.filter(row=>row.kind==='grid').map(row=>row.id));
    const owner=id=>[...grids].find(grid=>id.startsWith(grid+'.'));
    assert.equal(connections.filter(row=>new Set(row.links.flatMap(link=>[owner(link.source),owner(link.target)])).size>1).length,15);
    assert.equal(graph.parentOf('C29ZwIFD7KB7VO9'),'ib4yQzD9I1HYrVN');
    assert.deepEqual(document.structure.filter(row=>['HXuYYJMgaZG2xy9','qGCkIFIKXX9z4wW'].includes(row.id)).map(row=>[row.rows,row.columns]),[[2,6],[2,18]]);
    assert.equal(document.structure.some(row=>row.attributes?.display==='mppt'),false);
    const themedImages = Object.values(document.appearance.definitions).flatMap(definition =>
      (definition.elements ?? []).filter(element => element.kind === 'image' && element.tint === manifest.palette['primary.default']));
    assert.equal(themedImages.length,29);
    assert.deepEqual(result.losses,[]);
  });
}

test('v1 import omits non-unit owner scale once and leaves unit scales undiagnosed',()=>{
  const source=fixture();
  source[0].attrs.scaleX=-1;
  source[0].attrs.scaleY=2;
  source[1].attrs.scaleX=1;
  source[1].attrs.scaleY=1;
  const {document,losses}=convertKuchinashiV1(source);
  assert.deepEqual(document.structure[0].placement,{x:10,y:20,angle:135});
  assert.deepEqual(losses.filter(row=>row.reason==='placement scale omitted'),
    [{id:'G',field:'attrs',reason:'placement scale omitted'}]);
  source[0].item.components[0].attrs={scaleX:2};
  assert.throws(()=>convertKuchinashiV1(source),/G.components.0.attrs/);
});

test('fixture writer places object and connection names at the structural root', () => {
  const source=fixture();source[0].attrs.label='Array';
  const {document}=convertKuchinashiV1(source);
  const rows=new Map(document.structure.map(row=>[row.id,row]));
  assert.equal(rows.get('G').label,'Array');assert.equal(rows.get('I').label,'Inverter');
  assert.equal(rows.get('S').label,'String');
  assert.equal(document.structure.some(row=>Object.hasOwn(row.attributes??{},'label')),false);
  assert.equal(document.structure.find(row=>row.kind==='hierarchy').label,undefined);
});

test('fixture writer flattens connection metadata and omits empty attributes', () => {
  const source = fixture();
  delete source[2].label;
  const color={dark:'#112233',light:'#aabbcc'};
  source[2].attrs = {x:5,metadata:{display:'string',label:'Circuit',parent:'I',color,x:10,alpha:.5,note:'retained'}};
  const {document} = convertKuchinashiV1(source);
  const {structure: graph} = createReader(document);
  assert.equal(graph.get('S').label,'Circuit');
  assert.deepEqual(graph.get('S').attributes,{display:'string',note:'retained'});
  assert.equal(graph.parentOf('S'),'I');
  assert.equal(document.appearance.layoutView.scene.find(row=>row.ref==='S').color,source[2].style.color);
  source[2].attrs.parent = 'G.0.0';
  assert.equal(createReader(convertKuchinashiV1(source).document).structure.parentOf('S'),'G.0.0');
  source[2].attrs = {metadata:{parent:'I',color}};
  assert.deepEqual(createReader(convertKuchinashiV1(source).document).structure.get('S').attributes,{parent:'I',color});
  source[2].attrs = {metadata:{label:'Circuit',alpha:.5}};
  assert.equal(createReader(convertKuchinashiV1(source).document).structure.get('S').attributes,undefined);
});
