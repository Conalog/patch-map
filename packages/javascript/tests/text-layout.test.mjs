import assert from 'node:assert/strict';
import test from 'node:test';
import {createDocumentCore} from '../src/core.mjs';
import {layoutTextFrame, textLayout} from '../src/text-layout.mjs';
import {trackedGlyphs} from '../src/canvas-text-spacing.mjs';

const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
function measure(text, _weight, spacing = 0) {
  const count = Array.from(graphemes.segment(text)).length;
  const width = count * 32 + Math.max(0, count - 1) * spacing;
  return {width, actualBoundingBoxLeft: width / 2, actualBoundingBoxRight: width / 2,
    actualBoundingBoxAscent: text ? 48 : 0, actualBoundingBoxDescent: text ? 16 : 0};
}
function layout(text, size, width, height, options = {}) {
  return textLayout(text, {font: {size}, ...options}, width, height, measure);
}
const lines = result => result.lines.map(line => line.text);

test('absolute text spacing updates automatic bounds, wrapping, fitting and baseline positions', () => {
  const spacing = {lineHeight: 20, letterSpacing: 3};
  const natural = layout('e\u0301👩🏽‍🔬한\nAB', 10, undefined, undefined, spacing);
  assert.equal(natural.width, 21);
  assert.equal(natural.height, 40);
  assert.equal(natural.lines[1].y - natural.lines[0].y, 20);
  assert.deepEqual(lines(layout('AA BB', 10, 26, 80, {...spacing, wrap:'word'})), ['AA', 'BB']);
  const fitted = layout('ABC', {min:4,max:20}, 21, 40, spacing);
  assert.ok(Math.abs(fitted.fontSize - 10) < 1 / 256);
  assert.equal(fitted.clipped, false);
});

test('Canvas fallback positions combining characters and emoji as whole glyph runs', () => {
  const tracked = trackedGlyphs({measureText: measure}, 'e\u0301👩🏽‍🔬한', 4);
  assert.deepEqual(tracked.glyphs, [
    {glyph:'e\u0301', x:16}, {glyph:'👩🏽‍🔬', x:52}, {glyph:'한', x:88},
  ]);
  assert.equal(tracked.width, 104);
  assert.equal(tracked.actualBoundingBoxLeft, 52);
  assert.equal(tracked.actualBoundingBoxRight, 52);
});

test('text spacing patches are validated and null restores the authored values', () => {
  const storage = {structure:[{kind:'object', id:'note', placement:{x:0, y:0}}],
    appearance:{layoutView:{scene:[{ref:'note', elements:[{kind:'text', id:'label', text:'AB\nCD',
      font:{size:10}, lineHeight:20}]}]}}};
  const core = createDocumentCore(storage, 'layoutView', measure);
  try {
    const change = (lineHeight, letterSpacing) => core.objects.update('note',
      {elements:{update:[{id:'label', lineHeight, letterSpacing}]}});
    const bounds = () => core.viewBounds({targets:'note'});
    assert.deepEqual(bounds(), {left:0, top:0, right:10, bottom:40});
    change(30, 3);
    assert.deepEqual(bounds(), {left:0, top:0, right:13, bottom:60});
    assert.throws(() => change(0, 0), /INVALID_TEXT_LINE_HEIGHT/);
    assert.throws(() => change(30, -1), /INVALID_TEXT_LETTER_SPACING/);
    assert.deepEqual(bounds(), {left:0, top:0, right:13, bottom:60});
    change(null, null);
    assert.deepEqual(bounds(), {left:0, top:0, right:10, bottom:40});
  } finally {core.dispose();}
});

test('bound text style uses authored defaults and recomputes content-sized frame geometry', () => {
  const definition = {frame: {width: 20, height: 'auto'}, font:{size:10},
    wrap:'none', overflow:'clip'};
  const owner = {width: 40, height: 80};
  const style = patch => layoutTextFrame('AB CD', {...definition,...patch}, owner, measure);
  const authored = style({});
  assert.equal(authored.positioned.fontSize, 10);
  assert.deepEqual(lines(authored.positioned), ['AB CD']);

  const updated = style({font:{size:18}, wrap:'word', overflow:'ellipsis'});
  assert.equal(updated.positioned.fontSize, 18);
  assert.deepEqual(lines(updated.positioned), ['AB', 'CD']);
  assert.equal(updated.rect.height, 45);
});

test('text frame axes inherit, resolve percentages, or fit content independently', () => {
  const owner = {width: 160, height: 40};
  const frameFor = (text, frame, outer = owner, policy = {}) =>
    layoutTextFrame(text, {frame, font:{size:10}, ...policy}, outer, measure);
  assert.deepEqual(frameFor('AA', undefined).rect, {x:0, y:0, width:160, height:40});
  assert.deepEqual(frameFor('AA', {width:'auto', height:'auto'}).rect, {x:75, y:13.75, width:10, height:12.5});
  const wrapped = frameFor('AA BB', {width:'10%', height:'auto', anchor:'left-top', inset:5}, owner,
    {wrap:'word', overflow:'ellipsis'});
  assert.deepEqual(wrapped.rect, {x:5, y:5, width:15, height:25});
  assert.deepEqual(lines(wrapped.positioned), ['AA','BB']);
  const standalone = frameFor('WIDE\n\nAB', undefined, {}, {wrap:'word', overflow:'ellipsis'});
  assert.deepEqual(standalone.rect, {x:0, y:0, width:20, height:37.5});
  assert.deepEqual(lines(standalone.positioned), ['WIDE','','AB']);
  assert.equal(frameFor('', {width:'auto', height:'auto'}).rect.width, 0);
});

test('the v1 reader validates auto axes against resolved object bounds and font policy', () => {
  const document = {structure:[
{kind:'object', id:'caption', placement:{x:0,y:0}, bounds:{width:15}}
], appearance:{definitions:{labels:{elements:[
    {kind:'text', id:'caption', text:'AA BB', wrap:'word', frame:{width:'100%', height:20}},
  ]}}, layoutView:{scene:[{ref:'caption', interactive:false, definition:'labels', overrides:{elements:[{id:'caption', frame:{height:'auto'}}]}}]}}};
  createDocumentCore(document).dispose();
  const [caption] = document.appearance.layoutView.scene;
  delete document.structure[0].bounds;
  assert.throws(() => createDocumentCore(document), /FRAME_PERCENT_REQUIRES_BOUNDS/);
  document.structure[0].bounds = {width:15};
  caption.overrides.elements[0].font = {size:{min:8,max:14}};
  assert.throws(() => createDocumentCore(document), /TEXT_FONT_FIT_REQUIRES_FRAME_SIZE/);
  caption.overrides = {elements:[{id:'caption', font:{size:{min:8,max:14}}}]};
  createDocumentCore(document).dispose();
  document.structure = [{kind:'object',id:'point',placement:{x:20,y:16}}];
  document.appearance.layoutView.scene = [{ref:'point', interactive:false, elements:[{id:'content', kind:'text', text:'AA'}]}];
  createDocumentCore(document).dispose();
  const point = document.appearance.layoutView.scene[0];
  point.elements[0].font = {size:{min:8,max:14}};
  assert.throws(() => createDocumentCore(document), /TEXT_FONT_FIT_REQUIRES_FRAME_SIZE/);
  delete point.elements[0].font;
  point.elements[0].kind = 'rect';
  assert.throws(() => createDocumentCore(document), /ELEMENT_BOUNDS_REQUIRED/);
  document.structure[0].bounds = {width:20,height:20};
  delete point.elements[0].text;
  point.elements[0].frame = {width:'auto'};
  assert.throws(() => createDocumentCore(document), /INVALID_ELEMENT_FRAME_SIZE/);
});

test('auto frame extents update diagnostic hit and fit without changing structure bounds', () => {
  const document = {structure:[{kind:'object', id:'panel', placement:{x:0,y:0}, bounds:{width:5,height:5}},
{kind:'object', id:'note', placement:{x:20,y:16,angle:90}}
],
    appearance:{layoutView:{scene:[{ref:'panel', elements:[{kind:'text', id:'label',
      text:"", extendHitArea:true, frame:{width:'auto', height:'auto', anchor:'left-top'}, font:{size:10}}]},
      {ref:'note', interactive:false, elements:[{id:'content', kind:'text', text:"", font:{size:10}}]}]}}};
  const core = createDocumentCore(document, 'layoutView', measure);
  try {
    core.objects.updateMany([{objectId:'panel',elements:{update: [{id:'label',text:'A'}]}},{objectId:'note',elements:{update: [{id:'content',text:'A'}]}}]);
    assert.equal(core.hit(12, 3), null);
    assert.deepEqual(core.viewBounds({targets:'note'}), {left:7.5, top:16, right:20, bottom:21});
    core.objects.updateMany([{objectId:'panel',elements:{update: [{id:'label',text:'AAAA'}]}},{objectId:'note',elements:{update: [{id:'content',text:'AAAA'}]}}]);
    assert.equal(core.hit(12, 3), 'panel');
    assert.equal(core.hit(10, 26), null);
    assert.deepEqual(core.structure.get('panel').bounds, {width:5, height:5});
    assert.deepEqual(core.viewBounds({targets:'note'}), {left:7.5, top:16, right:20, bottom:36});
  } finally {core.dispose();}
});

test('fixed size follows diagram units; ranged text chooses the largest fit within both bounds', () => {
  assert.equal(layout('317', 9, 100, 80).fontSize, 9);
  const range = {min: 8, max: 14};
  assert.equal(layout('317\nW', range, 50, 80).fontSize, 14);
  assert.equal(layout('317\nW', range, 18, 80).fontSize, 12);
  assert.equal(layout('317\nW', range, 100, 25).fontSize, 10);
  assert.equal(layout('317', range, 3, 5).fontSize, 8);
  assert.equal(layout('317', range, 3, 5).clipped, true);
  assert.equal(layout('317', {min: 9.5, max: 9.5}, 100, 80).fontSize, 9.5);
});

test('word wrapping preserves explicit lines, unbreakable tokens, Unicode and spaces', () => {
  const word = {wrap:'word'};
  assert.deepEqual(lines(layout('AA BB', 10, 17, 100, word)), ['AA','BB']);
  assert.deepEqual(lines(layout('AA\u3000BB', 10, 17, 100, word)), ['AA','BB']);
  assert.deepEqual(lines(layout('A  B   C', 10, 25, 100, word)), ['A  B','C']);
  assert.deepEqual(lines(layout('AA\u00a0BB', 10, 17, 100, word)), ['AA\u00a0BB']);
  assert.deepEqual(lines(layout('abcdef', 10, 17, 100, word)), ['abcdef']);
  assert.deepEqual(lines(layout('a\r\nb\rc\u2028\u2029d', 10, 80, 100)), ['a','b','c','','d']);
  const joined = '👩🏽‍🔬e\u0301한';
  assert.deepEqual(lines(layout(joined, 10, 6, 100, word)), [joined]);
  const fitted = layout('AA BB', {min: 6, max: 14}, 15, 35, word);
  assert.equal(fitted.fontSize, 14);
  assert.deepEqual(lines(fitted), ['AA','BB']);
  assert.equal(layout('a', {min: 8, max: 14}, 100, 100, word).fontSize, 14);
});

test('overflow runs after fitting; ellipsis signals horizontal and vertical truncation', () => {
  const trim = {overflow:'ellipsis'};
  assert.deepEqual(lines(layout('abcdef', 10, 20, 100, trim)), ['abc…']);
  assert.deepEqual(lines(layout('abcdef', 10, 2, 100, trim)), ['']);
  assert.deepEqual(lines(layout('ab cd ef', 10, 20, 25, {wrap:'word', ...trim})), ['ab','cd…']);
  assert.deepEqual(lines(layout('abcdef', {min:6,max:12}, 18, 20, trim)), ['abcdef']);
  assert.deepEqual(lines(layout('👩🏽‍🔬e\u0301한', 10, 11, 40, trim)), ['👩🏽‍🔬…']);
  assert.equal(layout('abcdef', 10, 20, 100).clipped, true);
  assert.equal(layout('ab cd', 10, 18, 100, {wrap:'word'}).clipped, false);
  assert.deepEqual(lines(layout('abcdef', 10, 20, 100)), ['abcdef']);
  assert.deepEqual(lines(layout('a\nb', 10, 20, 25, trim)), ['a','b']);
});

test('automatic sizing fits tall glyphs and clipped blocks keep their vertical alignment', () => {
  const tall = line => ({...measure(line), actualBoundingBoxAscent: line ? 80 : 0});
  for (const wrap of ['none', 'word']) {
    const result = textLayout('မြန်မာ', {font:{size:{min:8,max:20}}, wrap}, 200, 20, tall);
    assert.equal(result.clipped, false);
    assert.equal(result.fontSize, 20 * 64 / 96);
  }
  const y = align => layout('1\n2\n3', 20, 100, 20, {align}).lines.map(line => line.y);
  assert.deepEqual(y('top'), [15, 40, 65]);
  assert.deepEqual(y('center'), [-10, 15, 40]);
  assert.deepEqual(y('bottom'), [-35, -10, 15]);
});

test('a width-sized label at its measured boundary keeps every digit', () => {
  const metric = text => {
    const width = text === '12.5' ? 124.5625 : measure(text).width;
    return {...measure(text), width, actualBoundingBoxLeft: width / 2, actualBoundingBoxRight: width / 2};
  };
  for (const wrap of ['none', 'word']) {
    const result = textLayout('12.5', {font:{size:{min:8,max:14}}, wrap, overflow:'ellipsis'}, 21, 100, metric);
    assert.equal(lines(result).join(''), '12.5');
    assert.equal(result.clipped, false);
  }
});

test('each line aligns its own ink to the frame even when another line is clipped', () => {
  // The measured ink sits off-center from the drawing origin.
  const offset = line => {
    const m = measure(line);
    return {...m, actualBoundingBoxLeft: m.width / 2 - 8, actualBoundingBoxRight: m.width / 2 + 8};
  };
  for (const [align, expectedEdges] of [
    ['left', [[0, 48], [0, 16]]], ['left-bottom', [[0, 48], [0, 16]]],
    ['right', [[-16, 32], [16, 32]]], ['right-top', [[-16, 32], [16, 32]]],
    ['center', [[-8, 40], [8, 24]]],
  ]) {
    const result = textLayout('123456\nOK', {font: {size: 16}, align}, 32, 40, offset);
    const edges = result.lines.map(({text, x}) => {
      const m = offset(text);
      return [x - m.actualBoundingBoxLeft / 4, x + m.actualBoundingBoxRight / 4];
    });
    assert.deepEqual(edges, expectedEdges, align);
    assert.equal(result.clipped, true);
  }
});

test('the v1 reader admits canonical text options and rejects unsupported fields', () => {
  function read(fields) {
    const doc = {structure:[{kind:'object',id:'p',placement:{x:0,y:0},bounds:{width:40,height:80}}],
      appearance:{definitions:{d:{elements:[{id:'label',kind:'text',text:'A',...fields}]}},
        layoutView:{scene:[{ref:'p',definition:'d'}]}}};
    const c = createDocumentCore(doc);
    try {return c.objects.get('p').appearance.elements[0];} finally {c.dispose();}
  }
  for (const size of [0,-1,Infinity,'auto','contain',{}, {min:0,max:12}, {min:12,max:9}, {min:8,max:14,unknown:1}]) {
    assert.throws(()=>read({font:{size}}), /INVALID_TEXT_FONT_SIZE/);
  }
  for (const weight of [null, '400', 200, 450, 800, Infinity]) {
    assert.throws(() => read({font:{weight}}), /INVALID_TEXT_FONT_WEIGHT/);
  }
  for (const weight of [300, 400, 500, 600, 700]) {
    const element = read({font:{weight}});
    assert.deepEqual(element.font, {weight});
    textLayout('abc', element, 100, 40, (line, measuredWeight) => {
      assert.equal(measuredWeight, weight);
      return measure(line);
    });
  }
  for (const fields of [{font:null}, {font:{size:12,unknown:1}}, {overflow:'visible'}, {wrap:true}, {align:'none'}]) {
    assert.throws(()=>read(fields), /INVALID_TEXT_/);
  }
  assert.throws(()=>read({wrap:'char'}), /INVALID_TEXT_WRAP/);
  for (const fields of [{fit:'contain'}, {font:{size:9},fit:'contain'}, {fontSize:29}, {wordWrap:true}, {fitAlign:'left'},
    {tint:'#ff0000'}, {fill:'#fff', tint:'#ff0000'}]) {
    assert.throws(()=>read(fields), /INVALID_ELEMENT_FIELDS/);
  }
  for (const fields of [{}, {wrap:'word'}, {overflow:'ellipsis'}, {align:'left-bottom'}]) {
    assert.equal(textLayout('abc', read(fields), 100, 40, measure).fontSize, 14);
  }
  assert.equal(read({fill:'#ff0000'}).fill, '#ff0000');
  assert.throws(()=>read({fill:{input:'labelColor'}}),/INVALID_COLOR_TOKEN/);
  assert.deepEqual(read({font:{size:{min:8,max:14}}}).font.size, {min:8,max:14});
});


test('the v1 reader validates stored text literals and input bindings', () => {
  const doc = {structure:[{kind:'object',id:'p',placement:{x:0,y:0},bounds:{width:40,height:80}}],
    appearance:{definitions:{d:{elements:[{id:'label',kind:'text'}]}},
      layoutView:{scene:[{ref:'p',definition:'d'}]}}};
  const element = doc.appearance.definitions.d.elements[0];
  for (const value of ['', 'label']) {
    element.text = value;
    const core = createDocumentCore(doc);
    assert.deepEqual(core.objects.get('p').appearance.elements[0].text, value);
    core.dispose();
  }
  delete element.text;
  const core = createDocumentCore(doc);
  core.dispose();
  for (const value of [null, 0, false, [], {}, {input:'name'}, {input:''}, {input:0}, {input:'name',extra:true}, {other:'name'}]) {
    element.text = value;
    assert.throws(() => createDocumentCore(doc), /INVALID_TEXT_VALUE/);
  }
  element.text = 'base';
  doc.appearance.layoutView.scene[0].overrides = {elements:[{id:'label',text:{input:'old'}}]};
  assert.throws(() => createDocumentCore(doc), /INVALID_TEXT_VALUE/);
  delete doc.appearance.layoutView.scene[0].overrides;
  doc.structure.push({kind:'object',id:'decoration',placement:{x:0,y:0},bounds:{width:10,height:10}});
  doc.appearance.layoutView.scene.push({ref:'decoration', elements:[{id:'content', kind:'text', text:0}]});
  assert.throws(() => createDocumentCore(doc), /INVALID_TEXT_VALUE/);
});
