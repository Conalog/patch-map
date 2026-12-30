import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {compileBlueprint} from '../src/blueprint.mjs';
import {editorOperations} from '../src/blueprint-operations.mjs';
import {createEditorSession} from '../src/editor.mjs';
import {createReader} from '@conalog/patch-map/headless';
import {admitStoredStructure, prepareStoredChanges} from '../src/structure.mjs';

const fixture = () =>
  JSON.parse(readFileSync(new URL('../../../verification/fixtures/blueprint/mixed.json', import.meta.url)));
function open(input = fixture()) {
  const session = createEditorSession(compileBlueprint(input));
  const editor = editorOperations(session);
  return {editor, session};
}

test('shared Point boxes reproject only inheriting axes and survive undo, redo and reopen', () => {
  const {editor, session} = open();
  const initial = editor.export();
  const resize = (width, height) =>
    editor.transaction([
      {
        type: 'set',
        at: 'definition',
        key: 'marker',
        value: {...editor.records.get('definition', 'marker'), box: {width, height}},
      },
    ]);
  resize(3, 4);
  const after = editor.export();
  assert.deepEqual(editor.objects.get('marker').layout, {
    x: 10,
    y: 20,
    width: 3,
    height: 4,
    angle: 0,
    anchor: 'center',
  });
  assert.deepEqual(after.appearance.layoutView.scene[0], initial.appearance.layoutView.scene[0]);
  session.undo();
  assert.deepEqual(editor.export(), initial);
  session.redo();
  assert.deepEqual(editor.export(), after);
  editor.objects.update('marker', {layout: {width: 5}});
  resize(8, 9);
  const reopened = createReader(editor.export());
  assert.deepEqual(reopened.objects.get('marker').layout, {
    x: 10,
    y: 20,
    width: 5,
    height: 9,
    angle: 0,
    anchor: 'center',
  });
  editor.transaction([
    {
      type: 'set',
      at: 'layer',
      key: 'marker',
      value: {ref: 'marker', definition: 'marker', overrides: {box: {width: 7}}},
    },
  ]);
  assert.equal(editor.objects.get('marker').layout.width, 7);
});

test('annotation graph membership and negative gaps fail before publication', () => {
  const input = fixture(),
    {editor} = open(input);
  const graph = admitStoredStructure(compileBlueprint(input).structure);
  for (const row of [
    {kind: 'connection', id: 'link', links: [{source: 'area', target: 'title'}]},
    {kind: 'hierarchy', id: 'edge', source: 'title', target: 'area'},
  ]) {
    assert.throws(() => prepareStoredChanges(graph, new Map([[row.id, row]])), /ENDPOINT/);
    assert.throws(() => createReader({...input, structure: [...input.structure, row]}), /ENDPOINT/);
  }
  const before = editor.export();
  input.structure[2].geometry.gap.x = -1;
  assert.throws(() => createReader(input), /GAP/);
  assert.throws(() => editor.objects.update('grid', {gap: {x: -1}}), /GAP/);
  assert.deepEqual(editor.export(), before);
});

test('compound patches use current layout and preserve detached artwork and coordinates', () => {
  const {editor, session} = open();
  const before = editor.export();
  editor.objects.updateMany([
    {objectId: 'area', layout: {width: 4, height: 2}},
    {objectId: 'area', layout: {angle: 90, y: 5}},
  ]);
  const next = editor.objects.get('area');
  assert.deepEqual(next.layout, {x: 3, y: 5, width: 4, height: 2, angle: 90});
  assert.equal(next.appearance.elements[0].heightFraction, 0.5);
  session.undo();
  assert.deepEqual(editor.export(), before);
  assert.throws(() => editor.objects.updateMany(['marker', 'grid'], {layout: {width: 3}}));
  assert.deepEqual(editor.export(), before);
  assert.equal(session.redo(), true);
  assert.deepEqual(editor.objects.get('area'), next);
  editor.objects.update('area', {elements: {update: [{id: 'bar', heightFraction: 0.8}]}});
  assert.equal(editor.export().appearance.layoutView.scene[1].elements[0].heightFraction, 0.8);
  assert.throws(() => editor.objects.update('area', {elements: {update: [{id: 'bar', heightFraction: 2}]}}));
});

test('failed external command restores authored geometry, registration and history', () => {
  const {editor, session} = open();
  const before = editor.export();
  assert.throws(
    () =>
      editor.transaction({
        edits: [{type: 'update', id: 'area', patch: {layout: {x: 3}}}],
        commands: [
          {
            execute() {
              throw Error('failed');
            },
            undo() {},
          },
        ],
      }),
    /EDITOR_COMMAND_FAILED/
  );
  assert.deepEqual(editor.export(), before);
  assert.equal(session.undo(), false);
  assert.equal(editor.spatial.setGeoreference({origin: [127, 37], bearing: 20}), true);
  assert.deepEqual(editor.spatial.toGeoJSON(), createReader(editor.export()).spatial.toGeoJSON());
  assert.equal(session.undo(), true);
  assert.deepEqual(editor.export(), before);
});

test('direction alone survives export and history without inventing an origin', () => {
  const {editor, session} = open();
  const registered = {origin: [127, 37], bearing: 20};
  editor.spatial.setGeoreference(registered);
  editor.spatial.getGeoreference().origin[0] = 0;
  editor.spatial.setGeoreference({bearing: 270});
  const reader = createReader(editor.export());
  assert.deepEqual(reader.spatial.getGeoreference(), {bearing: 270});
  assert.throws(() => reader.spatial.toLngLat({x: 0, y: 0}), /MISSING_GEOREFERENCE/);
  assert.throws(() => reader.spatial.fromLngLat([127, 37]), /MISSING_GEOREFERENCE/);
  assert.throws(() => editor.spatial.toGeoJSON(), /MISSING_GEOREFERENCE/);
  session.undo();
  assert.deepEqual(editor.spatial.getGeoreference(), registered);
  session.redo();
  assert.deepEqual(editor.spatial.getGeoreference(), {bearing: 270});
});

test('styled geographic export follows committed box edits including compact snapshots', () => {
  const {editor, session} = open();
  editor.spatial.setGeoreference({origin: [127, 37], bearing: 15});
  editor.objects.update('marker', {layout: {width: 3, angle: 90}});
  const options = {includeAppearance: true};
  const geo = editor.spatial.toGeoJSON(options);
  assert.deepEqual(geo, createReader(editor.export()).spatial.toGeoJSON(options));
  const compact = createReader(editor.export({compactAppearance: true}));
  assert.deepEqual(compact.objects.get('marker').layout, editor.objects.get('marker').layout);
  session.undo();
  assert.notDeepEqual(geo, editor.spatial.toGeoJSON(options));
  session.redo();
  assert.deepEqual(geo, editor.spatial.toGeoJSON(options));
});

test('grid dimension edits precede rotation in one batch and undo together', () => {
  for (const change of [{gap: {x: 1}}, {cellBounds: {height: 4}}, {gap: null}, {gap: {y: null}}]) {
    const {editor, session} = open();
    const sequential = open().editor;
    const before = editor.export();
    sequential.objects.update('grid', change);
    sequential.objects.update('grid', {layout: {angle: 30}});
    editor.objects.updateMany([
      {objectId: 'grid', ...change},
      {objectId: 'grid', layout: {angle: 30}},
    ]);
    assert.deepEqual(editor.export(), sequential.export());
    session.undo();
    assert.deepEqual(editor.export(), before);
    session.redo();
    assert.deepEqual(editor.export(), sequential.export());
    session.undo();
    editor.objects.update('grid', {...change, layout: {angle: 30}});
    assert.deepEqual(editor.export(), sequential.export());
  }
});

test('compaction must reduce the authored UTF-8 payload even for height fractions', () => {
  for (const heightFraction of [0, 0.4]) {
    const structure = ['a', 'b'].map((id) => ({
      id, kind: 'entity', geometry: {kind: 'rect', x: 1, y: 1, width: 1, height: 1},
    }));
    const scene = structure.map(({id: ref}) => ({ref, elements: [{kind: 'rect', id: 'k', heightFraction}]}));
    const {editor} = open({structure, appearance: {layoutView: {scene}}});
    assert.deepEqual(editor.export({compactAppearance: true}), editor.export());
  }
});
