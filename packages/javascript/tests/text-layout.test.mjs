import assert from 'node:assert/strict';
import test from 'node:test';
import {createDocumentCore} from '../src/core.mjs';
import {textLayout} from '../src/text-layout.mjs';

const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
function measure(text) {
  const width = Array.from(graphemes.segment(text)).length * 32;
  return {width, actualBoundingBoxLeft: width / 2, actualBoundingBoxRight: width / 2,
    actualBoundingBoxAscent: text ? 48 : 0, actualBoundingBoxDescent: text ? 16 : 0};
}
function layout(text, size, width, height, options = {}) {
  return textLayout(text, {font: {size}, ...options}, width, height, measure);
}
const lines = result => result.lines.map(line => line.text);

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

test('word and grapheme wrapping preserve explicit lines, unbreakable tokens, Unicode and spaces', () => {
  const word = {wrap:'word'};
  assert.deepEqual(lines(layout('AA BB', 10, 17, 100, word)), ['AA','BB']);
  assert.deepEqual(lines(layout('AA\u3000BB', 10, 17, 100, word)), ['AA','BB']);
  assert.deepEqual(lines(layout('A  B   C', 10, 25, 100, word)), ['A  B','C']);
  assert.deepEqual(lines(layout('AA\u00a0BB', 10, 17, 100, word)), ['AA\u00a0BB']);
  assert.deepEqual(lines(layout('abcdef', 10, 17, 100, word)), ['abcdef']);
  assert.deepEqual(lines(layout('a\r\nb\rc\u2028\u2029d', 10, 80, 100)), ['a','b','c','','d']);
  const joined = '👩🏽‍🔬e\u0301한';
  assert.deepEqual(lines(layout(joined, 10, 6, 100, {wrap:'char'})), ['👩🏽‍🔬','e\u0301','한']);
  const fitted = layout('AA BB', {min: 6, max: 14}, 15, 35, word);
  assert.equal(fitted.fontSize, 14);
  assert.deepEqual(lines(fitted), ['AA','BB']);
  assert.equal(layout('a', 'contain', 100, 100, word).fontSize, 80);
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
  for (const size of ['contain', {min: 8, max: 20}]) {
    for (const wrap of ['none', 'word', 'char']) {
      const result = textLayout('မြန်မာ', {font:{size}, wrap}, 200, 20, tall);
      assert.equal(result.clipped, false);
      assert.equal(result.fontSize, 20 * 64 / 96);
    }
  }
  const y = fitAlign => layout('1\n2\n3', 20, 100, 20, {fitAlign}).lines.map(line => line.y);
  assert.deepEqual(y('top'), [15, 40, 65]);
  assert.deepEqual(y('center'), [-10, 15, 40]);
  assert.deepEqual(y('bottom'), [-35, -10, 15]);
});

test('a width-sized label at its measured boundary keeps every digit', () => {
  const metric = text => {
    const width = text === '12.5' ? 124.5625 : measure(text).width;
    return {...measure(text), width, actualBoundingBoxLeft: width / 2, actualBoundingBoxRight: width / 2};
  };
  for (const size of ['contain', {min: 8, max: 14}]) {
    for (const wrap of ['none', 'word', 'char']) {
      const result = textLayout('12.5', {font:{size}, wrap, overflow:'ellipsis'}, 21, 100, metric);
      assert.equal(lines(result).join(''), '12.5');
      assert.equal(result.clipped, false);
    }
  }
});

test('each line aligns its own ink to the frame even when another line is clipped', () => {
  // The measured ink sits off-center from the drawing origin.
  const offset = line => {
    const m = measure(line);
    return {...m, actualBoundingBoxLeft: m.width / 2 - 8, actualBoundingBoxRight: m.width / 2 + 8};
  };
  for (const [fitAlign, expectedEdges] of [
    ['left', [[0, 48], [0, 16]]], ['left-bottom', [[0, 48], [0, 16]]],
    ['right', [[-16, 32], [16, 32]]], ['right-top', [[-16, 32], [16, 32]]],
    ['center', [[-8, 40], [8, 24]]],
  ]) {
    const result = textLayout('123456\nOK', {font: {size: 16}, fitAlign}, 32, 40, offset);
    const edges = result.lines.map(({text, x}) => {
      const m = offset(text);
      return [x - m.actualBoundingBoxLeft / 4, x + m.actualBoundingBoxRight / 4];
    });
    assert.deepEqual(edges, expectedEdges, fitAlign);
    assert.equal(result.clipped, true);
  }
});

test('the v1 reader admits canonical text options and rejects unsupported fields', () => {
  function read(fields) {
    const doc = {schemaVersion:1, structure:[{kind:'object',id:'p',placement:{x:0,y:0},bounds:{width:40,height:80}}],
      appearance:{definitions:{d:{elements:[{id:'label',kind:'text',text:'A',...fields}]}},
        layoutView:{scene:[{ref:'p',definition:'d'}]}}};
    const c = createDocumentCore(doc);
    try {return c.objects.get('p').appearance.elements[0];} finally {c.dispose();}
  }
  for (const size of [0,-1,Infinity,'auto',{}, {min:0,max:12}, {min:12,max:9}, {min:8,max:14,unknown:1}]) {
    assert.throws(()=>read({font:{size}}), /INVALID_TEXT_FONT_SIZE/);
  }
  for (const fields of [{font:null}, {font:{size:12,unknown:1}}, {overflow:'visible'}, {wrap:true}]) {
    assert.throws(()=>read(fields), /INVALID_TEXT_/);
  }
  for (const fields of [{fit:'contain'}, {font:{size:9},fit:'contain'}, {fontSize:29}, {wordWrap:true}]) {
    assert.throws(()=>read(fields), /INVALID_ELEMENT_FIELDS/);
  }
  for (const fields of [{}, {wrap:'word'}, {overflow:'ellipsis'}, {fitAlign:'left-bottom'}]) {
    assert.equal(textLayout('abc', read(fields), 100, 40, measure).fontSize, 14);
  }
  assert.equal(read({font:{size:'contain'}}).font.size, 'contain');
});


test('the v1 reader validates stored text literals and input bindings', () => {
  const doc = {schemaVersion:1, structure:[{kind:'object',id:'p',placement:{x:0,y:0},bounds:{width:40,height:80}}],
    appearance:{definitions:{d:{elements:[{id:'label',kind:'text'}]}},
      layoutView:{scene:[{ref:'p',definition:'d'}]}}};
  const element = doc.appearance.definitions.d.elements[0];
  for (const value of ['', 'label', {input:'name'}]) {
    element.text = value;
    const core = createDocumentCore(doc);
    assert.deepEqual(core.objects.get('p').appearance.elements[0].text, value);
    core.dispose();
  }
  delete element.text;
  const core = createDocumentCore(doc);
  core.dispose();
  for (const value of [null, 0, false, [], {}, {input:''}, {input:0}, {input:'name',extra:true}, {other:'name'}]) {
    element.text = value;
    assert.throws(() => createDocumentCore(doc), /INVALID_TEXT_VALUE/);
  }
  element.text = 'base';
  doc.appearance.layoutView.scene[0].overrides = {elements:[{id:'label',text:{input:'name',extra:true}}]};
  assert.throws(() => createDocumentCore(doc), /INVALID_TEXT_VALUE/);
  delete doc.appearance.layoutView.scene[0].overrides;
  doc.appearance.layoutView.scene.push({id:'decoration',kind:'text',text:0,placement:{x:0,y:0},bounds:{width:10,height:10}});
  assert.throws(() => createDocumentCore(doc), /INVALID_TEXT_VALUE/);
});
