import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createEditorSession, projectGridVacancies} from '../src/editor.mjs';
import {createStructure} from '@conalog/patch-map/headless';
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
  assert.deepEqual(createStructure(preview).cellsOf('grid'), ['grid.0.0', 'grid.0.1']);
  assert.deepEqual(preview.appearance.layoutView.scene[0].children[1], {
    ref: 'grid.0.1', elements: tile, visible: false,
  });
  assert.deepEqual(createStructure(document).cellsOf('grid'), ['grid.0.0']);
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
  assert.equal(createStructure(first).parentOf('string'), 'mppt');
  assert.deepEqual(first.appearance.treeView, input.appearance.treeView);
  assert.deepEqual(projections, [true]);
  assert.equal(editor.undo(), true);
  assert.deepEqual(editor.export(), input);
  assert.equal(editor.redo(), true);
  assert.deepEqual(editor.export(), first);

  assert.equal(editor.transaction([{...edit('roof.0.0', 'roof.0.2'), draftStyle: {color: '#ffff00'}}]), true);
  const connected = editor.export();
  assert.equal(createStructure(connected).serialMembersOf('string').length, 2);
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
  assert.deepEqual(changes, [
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
  const structure = createStructure(document);
  assert.deepEqual(structure.get('inv').placement, {x: 245, y: 90, angle: 0});
  assert.deepEqual(structure.serialMembersOf('string'), ['roof.1.2', 'roof.0.2']);
  assert.equal(structure.parentOf('string'), 'mppt');
  assert.deepEqual(document.appearance, input.appearance);
  assert.deepEqual(document.metadata, input.metadata);

  assert.equal(editor.undo(), true);
  assert.deepEqual(createStructure(editor.export()).get('string'), createStructure(input).get('string'));
  assert.equal(createStructure(editor.export()).get('inv').placement.x, 245);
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
    editor.projectWith(core.applyEditorDocument);
    const before = editor.export();
    const cellIds = core.structure.cellsOf('roof');
    assert.equal(editor.transaction([
      {type: 'transform-object', id: 'inv', placement: {x: 212, angle: 90}, bounds: {width: 44}},
      {type: 'transform-object', id: 'free', bounds: {width: 14}},
      {type: 'transform-grid', id: 'roof', placement: {x: 32, angle: 90},
        cellBounds: {height: 60}, gap: {x: 10}},
    ]), true);
    const after = editor.export();
    const authored = createStructure(after);
    assert.deepEqual(core.structure.get('inv'), authored.get('inv'));
    assert.deepEqual(core.structure.get('free'), authored.get('free'));
    assert.deepEqual(core.structure.get('roof'), authored.get('roof'));
    assert.deepEqual(core.structure.cellsOf('roof'), cellIds);
    for (const id of cellIds) assert.deepEqual(core.structure.get(id), authored.get(id));
    assert.deepEqual(core.structure.get('string'), authored.get('string'));

    editor.undo();
    assert.deepEqual(editor.export(), before);
    assert.equal(core.structure.get('free').bounds, undefined);
    assert.deepEqual(core.structure.get(cellIds[0]), createStructure(before).get(cellIds[0]));
    editor.redo();
    assert.deepEqual(editor.export(), after);
  } finally {
    editor.dispose();
    core.dispose();
  }
});

test('validates authored replacement as one undo step and allows application-owned history', () => {
  const initial = inputDocument();
  const editor = createEditorSession(initial);
  const publications = [];
  editor.projectWith((previous, next, replace) => publications.push(replace));
  const invalid = structuredClone(initial);
  invalid.structure.push({...invalid.structure[0]});
  assert.throws(() => editor.replace(invalid), /DUPLICATE_OR_INVALID_ID/);
  assert.equal(editor.undo(), false);
  assert.deepEqual(editor.export(), initial);

  const replacement = structuredClone(initial);
  replacement.structure.push({kind: 'object', id: 'another', placement: {x: 100, y: 120}});
  replacement.metadata = {bearingAngle: 12};
  assert.equal(editor.replace(replacement), true);
  assert.equal(editor.replace(replacement), false);
  assert.equal(editor.undo(), true);
  assert.deepEqual(editor.export(), initial);
  assert.equal(editor.redo(), true);
  assert.deepEqual(editor.export(), replacement);
  assert.deepEqual(publications, [true, true, true]);
  assert.equal(editor.replace({...replacement, metadata: {bearingAngle: 24}}, {history: false}), true);
  assert.equal(editor.undo(), false);
  assert.equal(editor.redo(), false);
  assert.equal(publications.at(-1), false);
  assert.equal(editor.transaction([move(285, 70)], {history: false}), true);
  assert.equal(editor.undo(), false);
  assert.equal(createStructure(editor.export()).get('inv').placement.x, 285);

  const states = [];
  editor.onChange(state => states.push(state));
  assert.equal(editor.transaction([move(300, 70)]), true);
  assert.equal(editor.replace(editor.export(), {history: false}), false);
  assert.equal(editor.undo(), false);
  assert.equal(states.at(-1).canUndo, false);
  assert.equal(editor.transaction([move(320, 70)]), true);
  assert.equal(editor.undo(), true);
  assert.equal(editor.transaction([], {history: false}), false);
  assert.equal(editor.redo(), false);
  assert.equal(states.at(-1).canRedo, false);
});

test('reuses the live projection for geometry-only object replacements and their history', () => {
  const initial = inputDocument();
  const editor = createEditorSession(initial);
  const core = createDocumentCore(initial);
  const replacements = [];
  editor.projectWith((before, after, replace) => {
    replacements.push(replace);
    if (!replace) core.applyEditorDocument(before, after);
  });
  try {
    const next = editor.export();
    const row = next.structure.find(row => row.id === 'inv');
    row.placement = {x: 222, y: 91, angle: 38};
    row.bounds.width = 44;
    assert.equal(editor.replace(next), true);
    assert.deepEqual(core.structure.get('inv'), createStructure(next).get('inv'));
    assert.equal(editor.undo(), true);
    assert.deepEqual(core.structure.get('inv'), createStructure(initial).get('inv'));
    assert.equal(editor.redo(), true);
    assert.deepEqual(core.structure.get('inv'), createStructure(next).get('inv'));
    assert.deepEqual(replacements, [false, false, false]);

    const renamed = editor.export();
    renamed.structure.find(row => row.id === 'inv').label = 'Renamed equipment';
    assert.equal(editor.replace(renamed), true);
    assert.equal(replacements.at(-1), true);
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
    const before = createStructure(input);
    const structure = createStructure(exported);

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

test('host-owned history applies to transactions and replacements unless overridden', () => {
  assert.throws(() => createEditorSession(inputDocument(), null), /EDITOR_INVALID_HISTORY_OPTION/);
  const editor = createEditorSession(inputDocument(), false);
  assert.equal(editor.transaction([move(90, 80)]), true);
  assert.equal(editor.undo(), false);
  assert.equal(editor.replace(inputDocument()), true);
  assert.equal(editor.undo(), false);
  editor.transaction([move(90, 80)], {history: true});
  assert.equal(editor.undo(), true);
  editor.transaction([move(70, 80)]);
  assert.equal(editor.redo(), false);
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
    editor.replace(input);
    assert.equal(get('roof.0.0').interactive, true);
    assert.equal(get('roof.0.2').interactive, false);
    assert.equal(get('roof.0.2').visible, false);
    editor.undo();
    editor.redo();
    editor.transaction([move(23, 57)]);
    assert.deepEqual(seen, [true, false, true, true]);
    group.ref = 'invalid';
    assert.throws(() => editor.replace(input));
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
