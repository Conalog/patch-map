import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createReader} from '@conalog/patch-map/headless';
import {createEditorSession} from '../src/editor.mjs';
import {validateStoredDocument} from '../src/snapshot.mjs';

function fixture() {
  return {
    structure: [
      {id: 'grid', kind: 'grid', rows: 1, columns: 2, placement: {x: 0, y: 0}, cellBounds: {width: 10, height: 10}},
      {id: 'wire', kind: 'connection', links: [{source: 'grid.0.0', target: 'grid.0.1'}],
        attributes: {definition: 'panel', asset: 'photo', token: 'brand.main', ref: 'grid', nested: {source: 'grid.0.0'}}},
      {id: 'unrelated', kind: 'object', placement: null},
    ],
    metadata: {asset: 'photo', definition: 'panel'},
    appearance: {
      layoutView: {scene: [
        {ref: 'grid', children: [{ref: 'grid.0.0', definition: 'panel'}]},
        {ref: 'grid.0.1', definition: 'panel', overrides: {elements: [{id: 'image', asset: 'override', tint: {token: 'accent'}}]}},
        {ref: 'wire', definition: 'line', overrides: {color: {token: 'brand.main'}}},
      ]},
      definitions: {
        panel: {elements: [{id: 'image', kind: 'image', asset: 'photo', tint: {token: 'brand.main'}},
          {id: 'body', kind: 'rect', border: {color: {token: 'accent'}}}]},
        line: {kind: 'line', color: {token: 'brand.main'}},
        tree: {elements: [{id: 'label', kind: 'text', text: 'photo', fill: {token: 'brand.main'}}]},
        unused: {elements: []},
      },
      assets: {photo: {source: 'photo'}, override: {source: '/other'}, unused: {source: '/unused'}},
      palette: {brand: {main: '#112233', token: '#ffffff'}, accent: '#ffffff', unused: '#000000'},
      treeView: {roots: ['grid', 'unrelated'], defaultNode: {definition: 'tree', size: {width: 10, height: 10}},
        nodes: [{ref: 'grid.0.1', definition: 'panel'}, {ref: 'unrelated', definition: 'unused'}]},
    },
  };
}

test('capture includes endpoint grids, direct cells, tree defaults and only reachable dependencies', () => {
  const source = fixture(), before = structuredClone(source);
  validateStoredDocument(source);
  const captured = createReader(source).fragments.capture(['wire']);
  validateStoredDocument(captured);
  assert.deepEqual(captured.structure.map(row => row.id), ['grid', 'wire']);
  assert.deepEqual(captured.appearance.layoutView.scene.map(entry => entry.ref), ['grid', 'grid.0.1', 'wire']);
  assert.deepEqual(Object.keys(captured.appearance.definitions).sort(), ['line', 'panel', 'tree']);
  assert.deepEqual(Object.keys(captured.appearance.assets).sort(), ['override', 'photo']);
  assert.deepEqual(Object.keys(captured.appearance.palette).sort(), ['accent', 'brand']);
  assert.deepEqual(captured.appearance.treeView.roots, ['grid']);
  assert.deepEqual(captured.appearance.treeView.nodes.map(node => node.ref), ['grid.0.1']);
  assert.equal(captured.metadata, undefined);
  captured.structure[0].placement.x = 200;
  assert.deepEqual(source, before);
});

test('selected generated cell captures its grid', () => {
  const source = fixture();
  const fragment = createReader(source).fragments.capture(['grid.0.1']);
  assert.deepEqual(fragment.structure.map(row => row.id), ['grid']);
  assert.deepEqual(fragment.appearance.layoutView.scene.map(entry => entry.ref), ['grid', 'grid.0.1']);
});

test('remap touches schema references while preserving opaque host data and local IDs', () => {
  const source = fixture(), before = structuredClone(source);
  const copy = createReader({structure: []}).fragments.remap(source, {
    structureIds: new Map([['grid', 'roof-copy'], ['wire', 'wire-copy']]),
    definitions: {panel: 'panel-copy', line: 'line-copy', tree: 'tree-copy'},
    assets: {photo: 'photo-copy', override: 'override-copy'}, palette: {brand: 'brand-copy', accent: 'accent-copy'},
  });
  assert.equal(copy.structure[0].id, 'roof-copy');
  assert.deepEqual(copy.structure[1].links, [{source: 'roof-copy.0.0', target: 'roof-copy.0.1'}]);
  assert.deepEqual(copy.structure[1].attributes, source.structure[1].attributes);
  assert.deepEqual(copy.metadata, source.metadata);
  assert.deepEqual(copy.appearance.palette['brand-copy'], source.appearance.palette.brand);
  assert.equal(copy.appearance.assets['photo-copy'].source, 'photo');
  assert.equal(copy.appearance.definitions['panel-copy'].elements[0].id, 'image');
  assert.equal(copy.appearance.definitions['panel-copy'].elements[0].asset, 'photo-copy');
  assert.equal(copy.appearance.definitions['panel-copy'].elements[0].tint.token, 'brand-copy.main');
  assert.equal(copy.appearance.layoutView.scene[0].children[0].ref, 'roof-copy.0.0');
  assert.equal(copy.appearance.layoutView.scene[1].overrides.elements[0].asset, 'override-copy');
  assert.equal(copy.appearance.layoutView.scene[2].overrides.color.token, 'brand-copy.main');
  assert.equal(copy.appearance.treeView.defaultNode.definition, 'tree-copy');
  assert.deepEqual(copy.appearance.treeView.roots, ['roof-copy', 'unrelated']);
  assert.equal(copy.appearance.treeView.nodes[0].ref, 'roof-copy.0.1');
  assert.deepEqual(source, before);
});

test('hierarchy closure and explicit cell mappings preserve cell coordinate overrides', () => {
  const source = fixture();
  source.structure.push({kind: 'hierarchy', id: 'h', source: 'unrelated', target: 'grid'});
  source.appearance.layoutView.scene[0] = {ref: 'grid', definition: 'panel', cellOverrides: [
    {cell: [0, 1], overrides: {elements: [{id: 'body', fill: {token: 'accent'}}]}},
  ]};
  const captured = createReader(source).fragments.capture(['h']);
  assert.deepEqual(captured.structure.map(row => row.id), ['grid', 'unrelated', 'h']);
  const copy = createReader({structure: []}).fragments.remap(captured, {structureIds: {grid: 'g2', 'grid.0.1': 'cell-custom', h: 'h2'}, palette: {accent: 'new'}});
  assert.deepEqual(copy.structure.at(-1), {kind: 'hierarchy', id: 'h2', source: 'unrelated', target: 'g2'});
  assert.deepEqual(copy.appearance.layoutView.scene[0].cellOverrides[0].cell, [0, 1]);
  assert.equal(copy.appearance.layoutView.scene[0].cellOverrides[0].overrides.elements[0].fill.token, 'new');
  assert.equal(copy.appearance.layoutView.scene[1].ref, 'cell-custom');
});

test('capture never interprets service attributes as appearance dependencies', () => {
  const source = {structure: [{id: 'a', kind: 'object', placement: null,
    attributes: {definition: 'private', asset: 'private', nested: {token: 'private.main'}}}],
    appearance: {layoutView: {scene: []}, definitions: {private: {elements: []}},
      assets: {private: {source: '/private'}}, palette: {private: {main: '#112233'}}}};
  const fragment = createReader(source).fragments.capture(['a']);
  assert.equal(fragment.appearance.definitions, undefined);
  assert.equal(fragment.appearance.assets, undefined);
  assert.equal(fragment.appearance.palette, undefined);
  assert.deepEqual(fragment.structure[0].attributes, source.structure[0].attributes);
});

test('destination conflicts resolve before comparing dependent definitions without mutating either input', () => {
  const source = fixture(), destination = fixture();
  destination.appearance.assets.photo.source = '/different';
  const before = structuredClone([source, destination]);
  const {fragments} = createReader(destination);
  assert.throws(() => fragments.remap(source), /FRAGMENT_KEY_COLLISION/);
  const ids = ['photo', 'override', 'fresh', 'new-panel'];
  const result = fragments.remap(source, {structureIds: {grid: 'copy'}, createId: () => ids.shift()});
  assert.equal(result.appearance.definitions['new-panel'].elements[0].asset, 'fresh');
  assert.equal(result.appearance.layoutView.scene[0].children[0].definition, 'new-panel');
  assert.equal(result.structure[1].links[0].source, 'copy.0.0');
  assert.deepEqual([source, destination], before);
});

test('explicit dictionary or row collisions cannot silently overwrite values', () => {
  const {fragments} = createReader({structure: []});
  assert.throws(() => fragments.remap(fixture(), {assets:{photo:'override'}}), /FRAGMENT_KEY_COLLISION/);
  assert.throws(() => fragments.remap(fixture(), {structureIds:{wire:'grid'}}), /FRAGMENT_ID_COLLISION/);
  assert.throws(() => fragments.remap(fixture(), {structureIds:{grid:'g', unrelated:'g.0.0'}}), /FRAGMENT_ID_COLLISION/);
  assert.throws(() => fragments.remap(fixture(), {palette:{brand:'invalid.root'}}), /FRAGMENT_KEY_COLLISION/);
});

test('editor captures live authored state after edit, undo and redo and guards disposal', () => {
  const source = fixture();
  const editor = createEditorSession(source);
  const {fragments} = editor;
  const capture = () => fragments.capture(['wire']);
  const original = capture();
  assert.deepEqual(original, createReader(source).fragments.capture(['wire']));
  editor.objects.update('grid', {label: 'updated'});
  assert.equal(capture().structure[0].label, 'updated');
  editor.undo();
  assert.deepEqual(capture(), original);
  editor.redo();
  assert.equal(capture().structure[0].label, 'updated');
  editor.dispose();
  assert.throws(capture, /DISPOSED/);
  assert.throws(() => fragments.remap(original), /DISPOSED/);
});

test('conflicting palette roots skip invalid generated names and preserve nested tokens', () => {
  const destination = fixture();
  destination.appearance.palette.brand.main = '#ffffff';
  const ids = ['copy.1', ' ', 'fresh', 'panel2', 'line2', 'tree2'];
  const result = createReader(destination).fragments.remap(fixture(), {createId: () => ids.shift()});
  assert.equal(result.appearance.palette.fresh.main, '#112233');
  assert.equal(result.appearance.layoutView.scene[2].overrides.color.token, 'fresh.main');
  validateStoredDocument(result);
});
