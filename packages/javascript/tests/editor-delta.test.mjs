import assert from 'node:assert/strict';
import test from 'node:test';
import {createDocumentCore} from '../src/core.mjs';
import {createEditorSession} from '../src/editor.mjs';
import {readObjectBinding} from '../src/geometry-reader.mjs';
import {createReader} from '@conalog/patch-map/headless';

const object = id => ({kind: 'object', id, placement: {x: 0, y: 0}, bounds: {width: 20, height: 20}});
const layer = ref => ({ref, definition: 'box'});
const line = (source, target) => ({kind: 'connection', id: 'wire', links: [{source, target}]});
const grid = {kind: 'grid', id: 'g', placement: {x: 0, y: 0}, rows: 1, columns: 3, cellBounds: {width: 10, height: 20}};
const set = (at, key, value) => ({type: 'set', at, key, value});
const remove = (at, key) => ({type: 'remove', at, key});

test('a new direct cell layer validates with its grid before publishing', t => {
  const editor = createEditorSession({structure: [{...grid, columns: 1}],
    appearance: {layoutView: {scene: []}}});
  let core = createDocumentCore(editor.document, 'layoutView', undefined, undefined,
    editor.prepareLayoutIndex(editor.document));
  t.after(() => { editor.dispose(); core.dispose(); });
  editor.projectWith((previous, next, replace, changed, geometry, result) => {
    if (replace) { core.dispose(); core = result.prepared; }
    else if (result.delta) core.applyLayoutDelta(result.delta);
    else core.applyEditorDocument(previous, next, changed, geometry);
  }, next => createDocumentCore(next), input => core.prepareDelta(input));
  editor.transaction([set('layer', 'g.0.0', {ref: 'g.0.0', elements: [
    {id: 'body', kind: 'rect', fill: '#ff0000'},
  ]})]);
  assert.equal(core.objects.get('g.0.0').appearance.elements[0].fill, '#ff0000');
  editor.undo();
  assert.equal(core.objects.get('g.0.0').appearance, undefined);
  editor.redo();
  assert.equal(core.objects.get('g.0.0').appearance.elements[0].fill, '#ff0000');
});

function setup(t, columns = 3) {
  const doc = {
    structure: [object('a'), object('b'), {...grid, columns}, line('a', 'g.0.0')],
    appearance: {
      palette: {body: '#112233'},
      definitions: {box: {elements: [{kind: 'rect', id: 'body', fill: {token: 'body'}}]}},
      layoutView: {scene: [layer('a'), layer('b'), layer('g'), {ref: 'wire', kind: 'line', color: '#aaa'}]},
    },
  };
  const editor = createEditorSession(doc);
  const core = createDocumentCore(editor.document, 'layoutView', undefined, undefined, editor.prepareLayoutIndex(editor.document));
  t.after(() => { editor.dispose(); core.dispose(); });
  editor.projectWith((previous, next, replace, changed, geometry, result) => {
    assert.equal(replace, false);
    if (result.delta) core.applyLayoutDelta(result.delta);
    else if (result.interactivity) core.applyEditorInteractivity(result.interactivity);
    else core.applyEditorDocument(previous, next, changed, geometry);
  }, () => assert.fail('unexpected full projection'), core.prepareDelta);
  function verify() {
    const snapshot = editor.export();
    const fresh = createDocumentCore(snapshot);
    const reader = createReader(snapshot);
    try {
      const ids = ['a', 'b', 'c', 'wire', 'g', 'g.0.0', 'g.0.1', 'g.0.2'];
      for (const id of ids) {
        assert.deepEqual(editor.appearance.get(id), reader.appearance.get(id), id);
        assert.deepEqual(core.structure.get(id), fresh.structure.get(id), id);
        assert.deepEqual(core.structure.connectionsOf(id), fresh.structure.connectionsOf(id), id);
        assert.deepEqual(core.structure.childrenOf(id), fresh.structure.childrenOf(id), id);
        assert.deepEqual(core.appearance.get(id), fresh.appearance.get(id), id);
      }
      assert.deepEqual(core.sequence().map(entry => entry.id), fresh.sequence().map(entry => entry.id));
    } finally { fresh.dispose(); }
  }
  return {editor, core, verify};
}

test('structural edits, inherited appearance and history match a fresh projection', t => {
  const {editor, verify} = setup(t);
  const input = editor.export();
  const actions = [
    () => editor.objects.update('a', {label: 'changed', interactive: false}),
    () => editor.objects.update('g.0.1', {visible: false}),
    () => editor.objects.update('g', {interactive: false}),
    () => editor.transaction([set('palette', 'body', '#aabbcc')]),
    () => editor.transaction([set('definition', 'box', {elements: [{kind: 'rect', id: 'body', fill: '#ace'}]})]),
    () => editor.transaction([set('row', 'c', object('c')), set('layer', 'c', layer('c')),
      set('row', 'wire', line('c','g.0.1')), remove('row', 'a'), remove('layer', 'a')]),
    () => editor.transaction([{type: 'move-before', at: 'layer', key: 'c', before: 'g'}]),
    () => editor.transaction([{type: 'set-cell', gridId: 'g', cell: [0, 0], occupied: false}]),
    () => editor.transaction([set('row', 'h', {kind: 'hierarchy', id: 'h', source: 'b', target: 'c'})]),
  ];
  for (const act of actions) { act(); verify(); }
  for (const _ of actions) { editor.undo(); verify(); }
  assert.deepEqual(editor.export(), input);
  for (const _ of actions) { editor.redo(); verify(); }
});

test('failed composite edit leaves records, index and reverse relations intact', t => {
  const {editor, verify} = setup(t);
  const before = editor.export();
  assert.throws(() => editor.transaction([remove('row', 'a'), remove('layer', 'a')]), /UNKNOWN_ENDPOINT/);
  assert.throws(() => editor.transaction([set('row','wire',line('b','g.0.1')),
    set('layer','b',{ref:'b',definition:'bad'})]), /UNKNOWN_DEFINITION/);
  assert.throws(() => editor.transaction([remove('palette', 'body')]));
  assert.deepEqual(editor.export(), before);
  verify();
});

test('one cell update keeps unrelated bindings in a 24000-cell grid', t => {
  const {editor, core} = setup(t, 24000);
  const retained = readObjectBinding(core, 'g.0.23999');
  editor.objects.update('g.0.1', {visible: false});
  assert.equal(core.visible('g.0.1'), false);
  assert.equal(core.structure.cellsOf('g').length, 24000);
  assert.equal(readObjectBinding(core, 'g.0.23999'), retained);
  editor.undo();
  assert.equal(core.visible('g.0.1'), true);
  assert.equal(readObjectBinding(core, 'g.0.23999'), retained);
});

test('grouped geometry and layer flags survive undo and redo', t => {
  const {editor, verify} = setup(t);
  editor.transaction([{type: 'update', id: 'a', patch: {placement: {x: 88}}}], {historyId: 'host'});
  editor.transaction([{type: 'update', id: 'a', patch: {interactive: false}}], {historyId: 'host'});
  editor.undo();
  verify();
  editor.redo();
  verify();
});

test('connection and hierarchy reorder publish final ranks including undo', t => {
  const {editor, verify} = setup(t);
  const edge = (id, target) => ({id, kind: 'hierarchy', source: 'a', target});
  editor.transaction([set('row', 'second', {...line('a','b'), id:'second'}),
    set('row','h1',edge('h1','g')), set('row','h2',edge('h2','b'))]);
  verify();
  editor.transaction([{type:'move-before',at:'row',key:'second',before:'wire'},
    {type:'move-before',at:'row',key:'h2',before:'h1'}]);
  verify();
  editor.undo();
  verify();
});

test('reinsert in the same slot survives export and subsequent writes', t => {
  const {editor, verify} = setup(t);
  editor.transaction([remove('layer', 'a'), {type: 'insert', at: 'layer', key: 'a',
    before: 'b', value: {...layer('a'), visible: false}}]);
  verify();
  editor.objects.update('a', {interactive: false});
  verify();
  editor.undo();
  editor.undo();
  verify();
});
