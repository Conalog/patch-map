import assert from 'node:assert/strict';
import test from 'node:test';
import {createDocumentCore} from '../src/core.mjs';
import {textLayout, usesTextFrame, usesTextLayout} from '../src/text-layout.mjs';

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

test('font policies are checked at admission; old fontSize metadata stays inert', () => {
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
  for (const fields of [{font:null}, {font:{size:12,unknown:1}}, {font:{size:9},fit:'contain'}, {overflow:'visible'}, {wrap:true}]) {
    assert.throws(()=>read(fields), /INVALID_TEXT_/);
  }
  for (const fields of [{fit:'contain',fontSize:12}, {font:{size:'contain'}}]) {
    const element = read(fields);
    assert.ok(usesTextFrame(element));
    assert.equal(usesTextLayout(element),false);
  }
  assert.equal(usesTextFrame(read({fontSize:29})),false);
  assert.ok(usesTextLayout(read({font:{size:9},fitAlign:'left-bottom'})));
  assert.ok(usesTextLayout(read({wrap:'char'})));
});
