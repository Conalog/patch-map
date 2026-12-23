import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createEditorSession} from '../src/editor.mjs';
import {projectGridVacancies} from './project-vacancies.mjs';
import {createReader} from '@conalog/patch-map/headless';
import {createDocumentCore} from '../src/core.mjs';

function inputDocument() {
  const document = JSON.parse(readFileSync(new URL('./fixtures/storage-v1.json', import.meta.url), 'utf8'));
  document.structure.find(row => row.id === 'string').attributes = {display: 'string'};
  document.metadata = {plant: 'roof'};
  return document;
}

const move = (x, y) => ({type: 'move', id: 'inv', x, y});
const members = (...memberIds) => ({type: 'set-string-members', id: 'string', memberIds});

test('temporary sparse grid slots do not replace occupied IDs or modify authored rows', () => {
  const tile = [{id: 'tile', kind: 'rect', fill: '#fff'}];
  const document = {
    structure: [
      {id: 'grid', kind: 'grid', placement: {x: 0, y: 0}, rows: 1, columns: 3,
        cellBounds: {width: 20, height: 20}, filledCells: [[0, 0]]},
      {id: 'grid.0.2', kind: 'object', placement: {x: 100, y: 0}, bounds: {width: 20, height: 20}},
    ],
    appearance: {layoutView: {scene: [{ref: 'grid', children: [{ref: 'grid.0.0', elements: tile}]}]}},
  };
  const preview = projectGridVacancies(document, 'grid');
  assert.deepEqual(createReader(preview).structure.cellsOf('grid'), ['grid.0.0', 'grid.0.1']);
  assert.deepEqual(preview.appearance.layoutView.scene[0].children[1], {
    ref: 'grid.0.1', elements: tile, visible: false,
  });
  assert.deepEqual(createReader(document).structure.cellsOf('grid'), ['grid.0.0']);
  assert.equal(document.appearance.layoutView.scene[0].children.length, 1);
});

test('commits the first draft string link and appearance atomically and keeps incomplete edits', () => {
  const input = inputDocument();
  const index = input.structure.findIndex(row => row.id === 'string');
  const {links: _links, ...originalString} = input.structure[index];
  input.structure[index] = {...originalString, kind: 'object', placement: null};
  input.appearance.layoutView.scene = input.appearance.layoutView.scene.filter(({ref}) => ref !== 'string');
  const editor = createEditorSession(input);
  const projections = [];
  editor.projectWith((_previous, _next, replaced) => projections.push(replaced));
  const draftStyle = {color: '#426783', width: 4, cap: 'round'};
  const edit = (...ids) => ({...members(...ids), draftStyle, keepIncomplete: true});

  assert.throws(() => editor.transaction([{...edit('roof.0.0'), draftStyle: {width: -1}}]), /INVALID_LINE_DEFINITION/);
  assert.deepEqual(editor.export(), input);
  assert.equal(editor.undo(), false);
  assert.equal(editor.transaction([edit('roof.0.0')]), true);
  const first = editor.export();
  assert.deepEqual(first.structure[index], {...originalString,
    links: [{source: 'roof.0.0', target: 'roof.0.0'}]});
  assert.deepEqual(first.appearance.layoutView.scene.at(-1), {ref: 'string', kind: 'line', ...draftStyle});
  assert.equal(createReader(first).structure.parentOf('string'), 'mppt');
  assert.deepEqual(first.appearance.treeView, input.appearance.treeView);
  assert.deepEqual(projections, [true]);
  assert.equal(editor.undo(), true);
  assert.deepEqual(editor.export(), input);
  assert.equal(editor.redo(), true);
  assert.deepEqual(editor.export(), first);

  assert.equal(editor.transaction([{...edit('roof.0.0', 'roof.0.2'), draftStyle: {color: '#ffff00'}}]), true);
  const connected = editor.export();
  assert.equal(createReader(connected).structure.serialMembersOf('string').length, 2);
  assert.deepEqual(connected.appearance, first.appearance);
  assert.equal(projections.at(-1), false);
  assert.equal(editor.transaction([edit()]), true);
  assert.deepEqual(editor.export(), input);
  assert.equal(projections.at(-1), true);
  assert.equal(editor.undo(), true);
  assert.deepEqual(editor.export(), connected);
});

test('notifies UI listeners after commits and history changes with no event for unchanged edits', () => {
  const editor = createEditorSession(inputDocument());
  const changes = [];
  const off = editor.onChange(event => changes.push(event));
  assert.equal(editor.transaction([move(186, 40)]), false);
  assert.equal(editor.transaction([move(246, 80)]), true);
  assert.equal(editor.undo(), true);
  assert.equal(editor.redo(), true);
  off();
  editor.undo();
  assert.deepEqual(changes.map(({revision, canUndo, canRedo}) => ({revision, canUndo, canRedo})), [
    {revision: 1, canUndo: true, canRedo: false},
    {revision: 2, canUndo: false, canRedo: true},
    {revision: 3, canUndo: true, canRedo: false},
  ]);
});

test('moves equipment and edits a string with independent undo and redo steps', () => {
  const input = inputDocument();
  const editor = createEditorSession(input);
  assert.equal(editor.transaction([move(245, 90)]), true);
  assert.equal(editor.transaction([members('roof.1.2', 'roof.0.2')]), true);

  const document = JSON.parse(JSON.stringify(editor.export()));
  const {structure} = createReader(document);
  assert.deepEqual(structure.get('inv').placement, {x: 245, y: 90, angle: 0});
  assert.deepEqual(structure.serialMembersOf('string'), ['roof.1.2', 'roof.0.2']);
  assert.equal(structure.parentOf('string'), 'mppt');
  assert.deepEqual(document.appearance, input.appearance);
  assert.deepEqual(document.metadata, input.metadata);

  assert.equal(editor.undo(), true);
  assert.deepEqual(createReader(editor.export()).structure.get('string'), createReader(input).structure.get('string'));
  assert.equal(createReader(editor.export()).structure.get('inv').placement.x, 245);
  assert.equal(editor.undo(), true);
  assert.deepEqual(editor.export(), input);
  assert.equal(editor.undo(), false);
  assert.equal(editor.redo(), true);
  assert.equal(editor.redo(), true);
  assert.equal(editor.redo(), false);
  assert.deepEqual(editor.export(), document);
});

test('projects object and panel group transforms together and restores absent bounds on undo', () => {
  const input = inputDocument();
  input.structure.push({kind: 'object', id: 'free', placement: {x: 10, y: 8}});
  const editor = createEditorSession(input);
  const core = createDocumentCore(input);
  try {
    editor.projectWith((before, after, _, rows) => core.applyEditorDocument(before, after, rows));
    const before = editor.export();
    const cellIds = core.structure.cellsOf('roof');
    assert.equal(editor.transaction([
      {type: 'transform-object', id: 'inv', placement: {x: 212, angle: 90}, bounds: {width: 44}},
      {type: 'transform-object', id: 'free', bounds: {width: 14}},
      {type: 'transform-grid', id: 'roof', placement: {x: 32, angle: 90},
        cellBounds: {height: 60}, gap: {x: 10}},
    ]), true);
    const after = editor.export();
    const {structure: authored} = createReader(after);
    assert.deepEqual(core.structure.get('inv'), authored.get('inv'));
    assert.deepEqual(core.structure.get('free'), authored.get('free'));
    assert.deepEqual(core.structure.get('roof'), authored.get('roof'));
    assert.deepEqual(core.structure.cellsOf('roof'), cellIds);
    for (const id of cellIds) assert.deepEqual(core.structure.get(id), authored.get(id));
    assert.deepEqual(core.structure.get('string'), authored.get('string'));

    editor.undo();
    assert.deepEqual(editor.export(), before);
    assert.equal(core.structure.get('free').bounds, undefined);
    assert.deepEqual(core.structure.get(cellIds[0]), createReader(before).structure.get(cellIds[0]));
    editor.redo();
    assert.deepEqual(editor.export(), after);
  } finally {
    editor.dispose();
    core.dispose();
  }
});

test('validates all records before publication and restores containers and order', () => {
  const initial = inputDocument();
  const editor = createEditorSession(initial);
  assert.equal('replace' in editor, false);
  const row = {kind: 'object', id: 'another', placement: {x: 100, y: 120}};
  const insert = {type: 'insert', at: 'row', key: row.id, value: row, before: 'inv'};
  assert.throws(() => editor.transaction([insert, insert]), /DUPLICATE_RECORD/);
  assert.equal(editor.undo(), false);
  assert.deepEqual(editor.export(), initial);
  assert.equal(editor.transaction([insert, {type: 'set', at: 'metadata', key: 'bearingAngle', value: 12}]), true);
  const after = editor.export();
  assert.equal(after.structure[after.structure.findIndex(item => item.id === 'inv') - 1].id, 'another');
  assert.equal(after.metadata.bearingAngle, 12);
  assert.equal(editor.undo(), true);
  assert.deepEqual(editor.export(), initial);
  assert.equal(editor.redo(), true);
  assert.deepEqual(editor.export(), after);
  assert.throws(() => editor.transaction([], {history: false}), /INVALID_OPTIONS/);
});

test('reuses the live projection for geometry-only object replacements and their history', () => {
  const initial = inputDocument();
  const editor = createEditorSession(initial);
  const core = createDocumentCore(initial);
  const replacements = [];
  editor.projectWith((before, after, replace, rows) => {
    replacements.push(replace);
    if (!replace) core.applyEditorDocument(before, after, rows);
  });
  try {
    const next = editor.export();
    const row = next.structure.find(row => row.id === 'inv');
    row.placement = {x: 222, y: 91, angle: 38};
    row.bounds.width = 44;
    assert.equal(editor.transaction([{type:'set', at:'row', key:'inv', value:row}]), true);
    assert.deepEqual(core.structure.get('inv'), createReader(next).structure.get('inv'));
    assert.equal(editor.undo(), true);
    assert.deepEqual(core.structure.get('inv'), createReader(initial).structure.get('inv'));
    assert.equal(editor.redo(), true);
    assert.deepEqual(core.structure.get('inv'), createReader(next).structure.get('inv'));
    assert.deepEqual(replacements, [false, false, false]);

    assert.equal(editor.objects.update('inv', {label:'Renamed equipment'}), true);
    assert.equal(core.structure.get('inv').label, 'Renamed equipment');
    assert.equal(replacements.at(-1), false);
  } finally {
    editor.dispose();
    core.dispose();
  }
});

test('removes short strings, preserving panels and unrelated data in both views', () => {
  for (const remaining of [[], ['roof.0.2']]) {
    const input = inputDocument();
    const editor = createEditorSession(input);
    assert.equal(editor.transaction([members(...remaining)]), true);
    const exported = JSON.parse(JSON.stringify(editor.export()));
    const {structure: before} = createReader(input);
    const {structure} = createReader(exported);

    assert.equal(structure.get('string'), undefined);
    assert.equal(structure.parentOf('string'), undefined);
    assert.deepEqual(structure.childrenOf('mppt'), []);
    assert.deepEqual(structure.get('splitWire'), before.get('splitWire'));
    for (const panel of before.cellsOf('roof')) assert.deepEqual(structure.get(panel), before.get(panel));
    assert.equal(exported.appearance.layoutView.scene.some(row => row.ref === 'string'), false);
    assert.equal(exported.appearance.treeView.nodes.some(row => row.ref === 'string'), false);

    for (const view of ['layoutView', 'treeView']) {
      const core = createDocumentCore(exported, view);
      assert.equal(core.objects.get('string'), undefined);
      core.dispose();
    }
    assert.equal(editor.undo(), true);
    assert.deepEqual(editor.export(), input);
    assert.equal(editor.redo(), true);
    assert.deepEqual(editor.export(), exported);
  }
});

test('rejects invalid batches and preserves redo across rejected and unchanged edits', () => {
  const input = inputDocument();
  const editor = createEditorSession(input);
  editor.transaction([move(245, 90)]);
  editor.undo();

  assert.throws(() => editor.transaction([move(200, 50), members('roof.0.0', 'missing')]), /EDITOR_UNKNOWN_ENDPOINT/);
  assert.throws(() => editor.transaction([members('roof.0.0', 'roof.0.0')]), /EDITOR_INVALID_STRING_MEMBERS/);
  assert.throws(() => editor.transaction([{type: 'set-string-members', id: 'splitWire', memberIds: []}]), /EDITOR_STRING_REQUIRED/);
  assert.throws(() => editor.transaction([{type: 'move', id: 'mppt', x: 100, y: 100}]), /EDITOR_PLACED_OBJECT_REQUIRED/);
  assert.equal(editor.transaction([move(200, 50), move(186, 40)]), false);
  assert.equal(editor.transaction([members('roof.0.0', 'roof.0.2', 'roof.1.2')]), false);
  assert.deepEqual(editor.export(), input);
  assert.equal(editor.undo(), false);
  assert.equal(editor.redo(), true);

  editor.undo();
  assert.equal(editor.transaction([move(222, 70), members('roof.1.2', 'roof.0.2')]), true);
  assert.equal(editor.redo(), false);
  assert.equal(editor.undo(), true);
  assert.deepEqual(editor.export(), input);
});

test('keeps authored documents detached from caller data and viewer updates', () => {
  const input = inputDocument();
  const editor = createEditorSession(input);
  input.metadata.plant = 'caller mutation';
  const document = editor.export();
  const core = createDocumentCore(document);
  core.objects.update('inv', {elements: {update: [{id: 'name', text: 'Live reading'}]}});
  assert.equal(core.objects.get('inv').appearance.elements.find(element => element.id === 'name').text, 'Live reading');
  document.metadata.plant = 'output mutation';

  editor.transaction([move(245, 90)]);
  const exported = editor.export();
  assert.equal(exported.appearance.layoutView.scene.find(row => row.ref === 'inv')
    .overrides.elements.find(element => element.id === 'name').text, 'INV');
  assert.deepEqual(exported.metadata, {plant: 'roof'});
  core.dispose();
});

test('grouped history restores state and discards redo after a new branch', () => {
  const editor = createEditorSession(inputDocument());
  const original = editor.stateId;
  editor.transaction([move(90, 80)], {historyId: 'move'});
  editor.transaction([move(100, 80)], {historyId: 'move'});
  const end = editor.stateId;
  assert.equal(editor.undo(), true);
  assert.equal(editor.stateId, original);
  assert.deepEqual(editor.export(), inputDocument());
  assert.equal(editor.undo(), false);
  assert.equal(editor.redo(), true);
  assert.equal(editor.stateId, end);
  editor.undo();
  editor.transaction([move(70, 80)]);
  editor.undo();
  assert.equal(editor.redo(), true);
  assert.equal(editor.export().structure.find(row => row.id === 'inv').placement.x, 70);
  assert.equal(editor.redo(), false);
  editor.dispose();
});

test('committed layout resolves tokens, definitions, unplaced objects and detached values', () => {
  const input = inputDocument();
  input.appearance.palette = {brand: {base: '#102030'}};
  input.appearance.definitions.panel.elements[0].fill = {token: 'brand.base'};
  input.appearance.layoutView.scene.push({ref: 'mppt', definition: 'panel'});
  const editor = createEditorSession(input);
  const get = editor.appearance.get;
  assert.equal(get('missing'), undefined);
  assert.equal(get('meter'), undefined); // Tree-only binding.
  assert.equal(get('note').interactive, false);
  assert.equal(get('mppt').elements[0].fill, '#102030');
  const panel = get('roof.0.0');
  assert.equal(panel.elements[0].fill, '#102030');
  panel.elements[0].fill = '#123456';
  assert.equal(get('roof.0.0').elements[0].fill, '#102030');
  assert.equal(get('roof.0.2').elements[0].fill, '#e6bd67');
  assert.deepEqual(get('string'), {kind: 'line', visible: true,
    style: {width: 3, color: '#276fa1', cap: 'round', join: 'round'}});
  assert.deepEqual(editor.export(), input);
  editor.dispose();
  assert.throws(() => get('note'), /DISPOSED/);
});

test('grid masks preserve cell activation and authored locks for both binding forms', () => {
  for (const children of [false, true]) {
    const input = inputDocument();
    const group = input.appearance.layoutView.scene[0];
    const flags = {visible: false, interactive: false};
    if (children) {
      delete group.definition;
      delete group.cellOverrides;
      group.children = [{ref: 'roof.0.0', definition: 'panel'}, {ref: 'roof.0.2', definition: 'panel', ...flags}];
    } else Object.assign(group.cellOverrides[0], flags);
    Object.assign(group, flags);
    const editor = createEditorSession(input);
    const get = editor.appearance.get;
    assert.deepEqual(get('roof'), {kind: 'grid', ...flags});
    assert.equal(get('roof.0.1'), undefined);
    assert.equal(get('roof.0.0').active, true);
    assert.equal(get('roof.0.0').visible, false);
    assert.equal(get('roof.0.0').interactive, false);
    assert.equal(get('roof.0.2').active, false);
    group.visible = group.interactive = true;
    const seen = [];
    editor.onChange(() => seen.push(get('roof.0.0').visible));
    editor.objects.update('roof', {visible:true, interactive:true});
    assert.equal(get('roof.0.0').interactive, true);
    assert.equal(get('roof.0.2').interactive, false);
    assert.equal(get('roof.0.2').visible, false);
    editor.undo();
    editor.redo();
    editor.transaction([move(23, 57)]);
    assert.deepEqual(seen, [true, false, true, true]);
    group.ref = 'invalid';
    assert.throws(() => editor.transaction([{type:'set', at:'layer', key:'roof', value:group}]));
    assert.equal(get('roof.0.0').visible, true);
    editor.dispose();
  }
});

test('string presentation follows draft conversion and history', () => {
  const editor = createEditorSession(inputDocument());
  const get = editor.appearance.get;
  editor.transaction([{...members(), keepIncomplete: true}]);
  assert.equal(get('string'), undefined);
  editor.transaction([{...members('roof.0.0'), keepIncomplete: true, draftStyle: {color: '#102030'}}]);
  assert.equal(get('string').style.color, '#102030');
  editor.undo();
  assert.equal(get('string'), undefined);
  editor.undo();
  assert.equal(get('string').style.color, '#276fa1');
  editor.dispose();
});

test('grouped history tracks state even when edits cancel one another', () => {
  const editor = createEditorSession(inputDocument());
  const start = editor.stateId;
  let selection = ['inv'];
  editor.bindSelection({get: () => selection, set: ids => { selection = ids; }});
  editor.transaction([move(100, 55)], {selectionAfter:['roof'], historyId: 'cancel'});
  editor.transaction([move(186, 40)], {historyId: 'cancel'});
  const end = editor.stateId;
  assert.deepEqual(editor.export(), inputDocument());
  assert.equal(editor.undo(), true);
  assert.equal(editor.stateId, start);
  assert.deepEqual(selection, ['inv']);
  assert.equal(editor.redo(), true);
  assert.equal(editor.stateId, end);
  assert.deepEqual(selection, ['roof']);
});

test('local authored changes retain inheritance, validate required fields and skip full projection', () => {
  const input = inputDocument();
  const editor = createEditorSession(input);
  const projected = [];
  editor.projectWith((_, next, replaced) => { projected.push(replaced); });
  const original = editor.objects.get('inv');
  const ids = original.appearance.elements.map(e => e.id);
  const text = {id:'name', text:'New label'};
  editor.objects.update('inv', {elements:{update:[text]}});
  text.text = 'caller mutation';
  const updated = editor.objects.get('inv');
  assert.equal(updated.appearance.elements.find(e => e.id === 'name').text, 'New label');
  assert.deepEqual(updated.appearance.elements.map(e => e.id), ids);
  assert.equal(editor.records.get('layer', 'inv').definition,
    input.appearance.layoutView.scene.find(o => o.ref === 'inv').definition);
  editor.undo();
  assert.deepEqual(editor.objects.get('inv'), original);
  editor.redo();
  assert.deepEqual(projected, [false,false,false]);
  const before = editor.export();
  const state = editor.stateId;
  assert.throws(() => editor.objects.updateMany([{objectId:'inv', label:'ignored'},
    {objectId:'inv', elements:{update:[{id:'name', font:{size:-2}}]}}]));
  assert.throws(() => editor.transaction([{type:'set', at:'metadata', key:'bad', value:{lost:undefined}}]));
  assert.throws(() => editor.objects.update('inv', {bounds:null}));
  assert.deepEqual(editor.export(), before);
  assert.equal(editor.stateId, state);
  const row = editor.records.get('row', 'inv');
  row.label = 'outside';
  assert.notEqual(editor.records.get('row', 'inv').label, row.label);
});

test('replays named resources, structure, layer order, tree and metadata as one change', () => {
  const input = inputDocument();
  const editor = createEditorSession(input);
  const layers = editor.records.keys('layer');
  const [first, second] = layers;
  const options = editor.records.treeOptions();
  const actions = [
    {type:'set-tree', options:{...options, direction:'top-to-bottom'}},
    {type:'move-before', at:'layer', key:second, before:first},
    {type:'insert', at:'palette', key:'local', value:'#abcdef'},
    {type:'insert', at:'asset', key:'temporary', value:{source:'/image.png'}},
    {type:'set', at:'metadata', key:'user', value:{sub:1}},
    {type:'insert', at:'definition', key:'tiny', value:{elements:[{kind:'rect',id:'bg',fill:{token:'local'}}]}},
    {type:'insert', at:'layer', key:'new', before:first, value:{ref:'new',definition:'tiny'}},
    {type:'insert', at:'row', key:'new', value:{id:'new',kind:'object',placement:{x:1,y:2},bounds:{width:5,height:5}}},
    {type:'insert', at:'treeNode', key:'new', value:{ref:'new',visible:false}},
  ];
  assert.equal(editor.transaction(actions), true);
  const after = editor.export();
  assert.deepEqual(editor.records.keys('layer').slice(0,3), [second,'new',first]);
  assert.equal(editor.appearance.get('new').elements[0].fill, '#abcdef');
  assert.deepEqual(createEditorSession(after).export(), after);
  assert.throws(() => editor.transaction([{type:'remove', at:'definition', key:'tiny'}]));
  editor.undo();
  assert.deepEqual(editor.export(), input);
  editor.redo();
  assert.deepEqual(editor.export(), after);
  editor.transaction([{type:'set-tree',options:null}]);
  assert.equal(editor.records.hasContainer('treeNode'), false);
  editor.undo();
  assert.deepEqual(editor.export(), after);
});

test('grid edits preserve independent IDs and reject dangling connection endpoints', () => {
  const input = inputDocument();
  input.structure.push({id:'roof.0.1',kind:'object',placement:null});
  const editor = createEditorSession(input);
  const slot = (cell,occupied) => ({type:'set-cell', gridId:'roof', cell, occupied});
  assert.throws(() => editor.transaction([slot([0,1],true)]), /DUPLICATE_OR_INVALID_ID/);
  assert.throws(() => editor.transaction([slot([0,1],true), slot([0,1],false)]), /DUPLICATE_OR_INVALID_ID/);
  assert.throws(() => editor.transaction([slot([0,0],false)]));
  assert.deepEqual(editor.export(), input);
  assert.equal(editor.objects.get('roof.0.1').structure.kind, 'object');
  const changes = [slot([0,2],false), members('roof.0.0','roof.1.2')];
  assert.equal(editor.transaction(changes), true);
  assert.equal(editor.objects.get('roof.0.2'), undefined);
  assert.deepEqual(editor.objects.get('roof.1.2').structure, createReader(input).structure.get('roof.1.2'));
  editor.undo();
  assert.deepEqual(editor.export(), input);
});

test('batch cell changes are isolated across revisions and preserve the group mask', () => {
  const input = inputDocument();
  const editor = createEditorSession(input);
  const ids = ['roof.0.0','roof.0.2','roof.1.2'];
  editor.objects.updateMany(ids, {interactive:false});
  const locked = editor.export();
  editor.objects.updateMany(ids.map(objectId => ({objectId, interactive:true})));
  editor.objects.update('roof', {interactive:false});
  for (const id of ids) assert.equal(editor.appearance.get(id).interactive, false);
  editor.undo();
  for (const id of ids) assert.equal(editor.appearance.get(id).interactive, true);
  editor.undo();
  assert.deepEqual(editor.export(), locked);
  editor.undo();
  assert.deepEqual(editor.export(), input);
});

test('change order flag separates property and geometry edits from layer moves and replay', () => {
  const editor = createEditorSession(inputDocument());
  const flags = [];
  editor.onChange(({orderChanged}) => flags.push(orderChanged));
  editor.objects.update('inv', {label:'new label'});
  editor.transaction([move(44, 42)]);
  const [first, second] = editor.records.keys('layer');
  editor.transaction([{type:'move-before', at:'layer', key:second, before:first}]);
  editor.undo();
  editor.redo();
  assert.deepEqual(flags, [false, false, true, true, true]);
  editor.dispose();
});

test('object geometry batches stage duplicate targets and undo as one step', () => {
  const data = inputDocument();
  const editor = createEditorSession(data);
  const changes = [];
  editor.onChange(change => changes.push(change));
  const placement = {x: 12};
  editor.objects.updateMany([
    {objectId: 'inv', placement}, {objectId: 'inv', placement: {angle: 30}, bounds: {width: 32}},
    {objectId: 'roof', gap: {x: 0}, cellBounds: {height: 21}},
  ]);
  placement.x = 99;
  assert.equal(changes.length, 1);
  assert.equal(changes[0].geometryOnly, true);
  const saved = editor.export();
  assert.deepEqual(saved.structure[1].placement, {x: 12, y: 40, angle: 30});
  assert.deepEqual(saved.structure[1].bounds, {width: 32, height: 70});
  assert.deepEqual(saved.structure[0].gap, {x: 0, y: 6});
  assert.deepEqual(saved.structure[0].cellBounds, {width: 40, height: 21});
  editor.undo();
  assert.deepEqual(editor.export(), data);
  editor.redo();
  assert.deepEqual(editor.export(), saved);
  editor.objects.updateMany(['inv', 'roof'], {placement: {x: 70}});
  assert.equal(changes.at(-1).geometryOnly, true);
  assert.equal(editor.objects.update('inv', {placement: {x: 70}}), false);
  assert.throws(() => editor.objects.update('inv', {bounds: {width: null}}), /ELEMENT_BOUNDS_REQUIRED/);
  assert.deepEqual(editor.export().structure[1].bounds, {width: 32, height: 70});
  editor.objects.update('roof', {gap: {x: null}});
  assert.equal(changes.at(-1).geometryOnly, false);
  assert.deepEqual(editor.export().structure[0].gap, {y: 6});
  editor.dispose();
});

test('geometry and mixed errors identify the original operation without publishing partial edits', () => {
  const data = inputDocument();
  const editor = createEditorSession(data);
  const initial = editor.stateId;
  const changes = [];
  editor.onChange(change => changes.push(change));
  const bad = {...move(10, 12), id: 'missing'};
  for (const first of [move(1, 2), {type: 'update', id: 'inv', patch: {label: 'x'}}]) {
    assert.throws(() => editor.transaction([first, bad]), {operationIndex: 1, target: 'missing'});
  }
  for (const invalid of [{bounds: {height: -1}}, {gap: {x: 1}}, {placement: {z: 1}}]) {
    assert.throws(() => editor.objects.updateMany([{objectId: 'roof', placement: {y: 22}},
      {objectId: 'inv', ...invalid}]), {operationIndex: 1, target: 'inv'});
  }
  assert.throws(() => editor.objects.update('inv', {placement: {x: Infinity}}), /INVALID_SNAPSHOT_JSON/);
  assert.equal(editor.stateId, initial);
  assert.deepEqual(editor.export(), data);
  assert.deepEqual(changes, []);
  assert.equal(editor.undo(), false);
  editor.dispose();
});

test('lock-only edits preserve admitted appearance, inheritance, rollback and replay', () => {
  const data = inputDocument();
  data.appearance.definitions.node.interactive = false;
  const layer = data.appearance.layoutView.scene.find(entry => entry.ref === 'inv');
  layer.overrides.interactive = true;
  const editor = createEditorSession(data);
  const events = [];
  editor.onChange(change => events.push(change));
  const original = editor.appearance.get('inv');
  assert.equal(original.interactive, true);
  editor.projectWith((_, next, rebuild) => assert.equal(rebuild, false));
  editor.objects.update('inv', {interactive: false});
  assert.deepEqual(editor.appearance.get('inv'), {...original, interactive: false});
  assert.equal(editor.objects.update('inv', {interactive: false}), false);
  const locked = editor.export();
  assert.throws(() => editor.transaction([{type:'set', at:'layer', key:'inv',
    value:{...layer, interactive:'false'}}]), /INVALID_VIEW_INTERACTIVITY/);
  assert.deepEqual(editor.export(), locked);
  assert.equal(events.length, 1);
  editor.undo();
  assert.deepEqual(editor.export(), data);
  assert.deepEqual(editor.appearance.get('inv'), original);
  editor.redo();
  assert.deepEqual(editor.export(), locked);
  editor.objects.update('inv', {interactive: null});
  assert.deepEqual(editor.appearance.get('inv'), original);
  assert.deepEqual(editor.export(), data);
  editor.dispose();
});

test('removing a local flag restores a shared definition, mixed edits fully refresh', () => {
  const data = inputDocument();
  data.appearance.definitions.node.interactive = false;
  const editor = createEditorSession(data);
  assert.equal(editor.appearance.get('inv').interactive, false);
  editor.objects.update('inv', {interactive: true});
  assert.equal(editor.appearance.get('inv').interactive, true);
  editor.undo();
  assert.equal(editor.appearance.get('inv').interactive, false);
  editor.objects.update('inv', {interactive: true, visible: false});
  assert.equal(editor.appearance.get('inv').visible, false);
  assert.equal(editor.appearance.get('inv').interactive, true);
  editor.undo();
  assert.deepEqual(editor.export(), data);
  editor.dispose();
});

test('storage export prunes only after the last shared image reference without editing history', t => {
  const ids = ['a', 'b'];
  const photo = {source: '/photo.png'};
  const editor = createEditorSession({
    structure: ids.map(id => ({id, kind: 'object', placement: {x: 0, y: 0}, bounds: {width: 20, height: 20}})),
    appearance: {
      assets: {photo, unused: {source: '/unused.png'}},
      layoutView: {scene: ids.map(ref => ({ref, elements: [{kind: 'image', id: 'photo', asset: 'photo'}]}))},
    },
  });
  t.after(() => editor.dispose());
  const save = () => editor.export({pruneUnusedAssets: true}).appearance.assets;
  const remove = key => editor.transaction(['layer', 'row'].map(at => ({type: 'remove', at, key})));
  remove('a');
  assert.deepEqual(save(), {photo});
  remove('b');
  assert.deepEqual(save(), {});
  assert.deepEqual(editor.export({compactAppearance: true, pruneUnusedAssets: true}).appearance.assets, {});
  assert.deepEqual(Object.keys(editor.export().appearance.assets), ['photo', 'unused']);
  editor.undo();
  assert.deepEqual(save(), {photo});
  editor.redo();
  assert.deepEqual(save(), {});
});

test('storage export retains definitions, tree overrides and grid cell images', t => {
  const doc = inputDocument();
  const {definitions, layoutView, treeView} = doc.appearance;
  doc.appearance.assets = Object.fromEntries(['base', 'tree', 'cell', 'unused'].map(key => [key, {source: '/' + key}]));
  definitions.node.elements.push({id: 'icon', kind: 'image', asset: 'base', visible: false});
  treeView.nodes[0].overrides.elements.push({id: 'icon', asset: 'tree'});
  definitions.panel.elements.push({id: 'icon', kind: 'image', asset: 'base'});
  layoutView.scene[0].cellOverrides[0].overrides.elements.push({id: 'icon', asset: 'cell'});
  const editor = createEditorSession(doc);
  t.after(() => editor.dispose());
  const saved = editor.export({pruneUnusedAssets: true});
  assert.deepEqual(Object.keys(saved.appearance.assets).sort(), ['base', 'cell', 'tree']);
});
