import assert from 'node:assert/strict';
import test from 'node:test';
import {convertBlueprint} from '@conalog/patch-map/convert';
import {createDocumentCore} from '../src/core.mjs';
import {layout} from '../src/element-geometry.mjs';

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
    core.objects.updateMany(initialInputs);
    for (const id of ['roof', 'label', 'box']) {
      const {structure, appearance} = core.objects.get(id);
      assert.deepEqual([structure.placement.x, structure.placement.y], [-580, 344]);
      // Decompositions can differ for reflections. Compare the actual world-space axes.
      const {angle, scaleX, scaleY} = structure.placement;
      const radians = angle * Math.PI / 180;
      const axes = [scaleX * Math.cos(radians), scaleX * Math.sin(radians),
        -scaleY * Math.sin(radians), scaleY * Math.cos(radians)];
      [1, -1, -1, -1].forEach((sign, i) => assert.ok(Math.abs(axes[i] - sign * Math.SQRT1_2) < 1e-10));
      const [element] = appearance.elements;
      assert.deepEqual([element.frame.x, element.frame.y], [0, 0]);
      assert.notEqual(element.orientation, 'readable');
      const stored = document.appearance.definitions['definition:' + id].elements[0];
      if (id === 'box') assert.equal(stored.opacity, 0.3);
      else {
        assert.equal(Object.hasOwn(stored, 'opacity'), false);
        assert.ok(losses.some(entry => entry.id === id && entry.field.endsWith('.opacity')));
      }
    }
    const label = core.objects.get('label');
    assert.deepEqual(Object.keys(label.appearance.elements[0]).sort(),
      ['fill', 'font', 'frame', 'id', 'kind', 'overflow', 'text', 'visible', 'wrap']);
    assert.deepEqual(label.appearance.elements[0].font,{size:12});
    assert.equal(label.appearance.elements[0].wrap,'word');
    assert.equal(label.inputs['component:content:fill'], '#334455');
    assert.equal(label.inputs['component:content:text'], 'Roof');
    assert.ok(losses.some(entry => entry.id === 'label' && entry.field.endsWith('.fontFamily')));
    const icon = core.objects.get('item').appearance.elements[0];
    assert.deepEqual([icon.frame.x, icon.frame.y], [3, -7]);
    assert.ok(!losses.some(entry => entry.reason.includes('rotation/reflection')));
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
  const [name,value,omitted]=document.appearance.definitions['definition:inverter'].elements;
  assert.deepEqual(name.font,{size:10});
  assert.equal(name.overflow,'ellipsis');
  assert.equal(name.fitAlign,'left-top');
  assert.equal(name.frame.height,14);
  assert.deepEqual(value.font,{size:{min:8,max:14}});
  assert.equal(value.wrap,'word');
  assert.deepEqual(omitted.font,{size:16});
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
  assert.equal(document.appearance.definitions['definition:title'].elements[0].overflow,'ellipsis');
  assert.equal(document.appearance.definitions['definition:item'].elements[0].overflow,'clip');
  assert.ok(losses.some(row=>row.id==='item'&&row.field==='components.label.split'));
  createDocumentCore(document).dispose();
});

test('Pixi text components prefer tint over style fill, including numeric black',()=>{
  const {document,initialInputs}=convertBlueprint([{id:'item',type:'item',size:40,components:[
    {id:'tint',type:'text',text:'A',tint:'#00ff00',style:{fill:'#ff0000'}},
    {id:'black',type:'text',text:'B',tint:0,style:{fill:'#ff0000'}},
    {id:'fill',type:'text',text:'C',style:{fill:'#ff0000'}},
  ]}]);
  const core=createDocumentCore(document);
  try {
    core.objects.updateMany(initialInputs);
    const object=core.objects.get('item');
    assert.deepEqual(object.appearance.elements.map(element=>object.inputs[element.fill.input]),['#00ff00','#000000','#ff0000']);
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
    assert.equal(document.appearance.definitions[`definition:${id}`].elements[0].overflow,overflow);
    assert.equal(losses.some(row=>row.id===id&&row.field==='components.content.style.overflow'),loss);
  }
  assert.deepEqual(source,before);
  createDocumentCore(document).dispose();
});

test('standalone natural-size text reports its bounded 40×40 conversion approximation',()=>{
  const {document,losses}=convertBlueprint([
    {id:'natural',type:'text',text:'A title wider than the default frame',style:{fontSize:16}},
    {id:'bounded',type:'text',text:'A title',size:{width:160,height:20},style:{fontSize:16}},
  ]);
  assert.deepEqual(document.structure.find(row=>row.id==='natural').bounds,{width:40,height:40});
  const loss=losses.find(row=>row.id==='natural'&&row.field==='size');
  assert.match(loss.reason,/natural content.*40×40.*clip or ellipsize/);
  assert.equal(losses.some(row=>row.id==='bounded'&&row.field==='size'),false);
  createDocumentCore(document).dispose();
});

test('standalone and component text style alpha omissions are explicit, including zero',()=>{
  const {document,losses}=convertBlueprint([
    {id:'title',type:'text',text:'Title',size:{width:40,height:20},style:{fontSize:9,alpha:0}},
    {id:'item',type:'item',size:40,components:[
      {id:'partial',type:'text',text:'A',attrs:{alpha:.5},style:{alpha:.5}},
      {id:'opaque',type:'text',text:'B',style:{alpha:1}},
    ]},
  ]);
  assert.deepEqual(losses.filter(row=>row.field.endsWith('.style.alpha')).map(row=>[row.id,row.field]),[
    ['title','components.content.style.alpha'],['item','components.partial.style.alpha'],
  ]);
  assert.ok(losses.some(row=>row.id==='item'&&row.field==='components.partial.opacity'));
  for(const definition of Object.values(document.appearance.definitions)) for(const element of definition.elements) {
    assert.equal(Object.hasOwn(element,'opacity'),false);
  }
  createDocumentCore(document).dispose();
});

test('converted grid shares input definitions and preserves connections and locally placed cells', () => {
  const source = [
    {id: 'group', type: 'group', attrs: {x: 30, y: -15}, children: [
      {id: 'grid', type: 'grid', attrs: {x: 10, y: 5}, cells: [[1, null, 2]], gap: 2,
        item: {size: 20, components: [{type: 'bar', tint: 'brand', source: {fill: 'white'}}]}},
    ]},
    {id: 'wire', type: 'relations', links: [{source: 'grid.0.0', target: 'grid.0.2', zIndex: 3}]},
  ];
  const {document, initialInputs, targets} = convertBlueprint(source, {
    resolveColor: token => token === 'brand' ? '#ff0000' : token,
  });
  const core = createDocumentCore(document);
  try {
    core.objects.updateMany(initialInputs);
    assert.deepEqual(core.structure.cellsOf('grid'), ['grid.0.0', 'grid.0.2']);
    assert.deepEqual(core.structure.serialMembersOf('wire'), ['grid.0.0', 'grid.0.2']);
    assert.equal(core.structure.get('grid.0.2').placement.x, 84);
    assert.equal(core.values('grid.0.0')['component:bar:fill'], '#ff0000');
    assert.equal(targets.get('grid.0.0').componentBindings, targets.get('grid.0.2').componentBindings);
    assert.equal(initialInputs[0].inputs, initialInputs[1].inputs);
    assert.throws(() => convertBlueprint(document), /legacy blueprint/);
  } finally { core.dispose(); }
});

test('host frame and image variants emit v1 fields and bindings only', () => {
  const input = [{id: 'p', type: 'item', components: [{type: 'icon', source: '/icon.svg'}]}];
  const {document, initialInputs} = convertBlueprint(input, {componentStyle: () => ({
    frame: {inset: {left: 2}},
    imageVariants: [{source: '/warning.svg', frame: {inset: {left: 2, right: 3}}}],
  })});
  const elements = document.appearance.definitions['definition:p'].elements;
  assert.deepEqual(elements.map(element => element.frame.inset), [
    {left: 2}, {left: 2, right: 3},
  ]);
  for (const {frame} of elements) {
    assert.deepEqual(Object.keys(frame).sort(), ['anchor', 'height', 'inset', 'width', 'x', 'y']);
  }
  assert.deepEqual(Object.keys(initialInputs[0].inputs), elements.map(element => element.visible.input));
  createDocumentCore(document).dispose();
});

test('background fills the owner unless the host explicitly supplies an inset', () => {
  const bounds = {width: 60, height: 70};
  const input = [{id: 'inv', type: 'item', size: bounds, padding: 10,
    components: [{type: 'background', source: {fill: 'white'}, margin: 5}]}];
  for (const [style, expected] of [[{}, {x: 0, y: 0, width: 60, height: 70}],
    [{inset: {left: 4, bottom: 2}}, {x: 4, y: 0, width: 56, height: 68}]]) {
    const {document} = convertBlueprint(input, {componentStyle: () => style});
    const [background] = document.appearance.definitions['definition:inv'].elements;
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
      core.objects.updateMany(initialInputs);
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
  const boxes = document.appearance.definitions['definition:p'].elements.map(e => layout(e.frame, size));
  assert.deepEqual(boxes, [
    {x: 0, y: 0, width: 40, height: 80},
    {x: 7, y: 7, width: 26, height: 66},
    {x: 7, y: 4, width: 26, height: 72},
    {x: 3, y: -15, width: 34, height: 92},
  ]);
});
