import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createDocumentCore} from '../src/core.mjs';
import {snapshotDocument} from '../src/snapshot.mjs';

const fixture = new URL('./fixtures/storage-v1.json', import.meta.url);
const bytes = document => Buffer.byteLength(JSON.stringify(document));
const compact = {compactAppearance: true};
const fixtureDocument = () => JSON.parse(readFileSync(fixture, 'utf8'));

function inspect(core) {
  const {sequence, bindings} = core.paintPlan();
  return sequence.map(entry => {
    const {id, type} = entry;
    if (type !== 'object') {
      return {id, type, style: {...entry.style, visible: entry.style.visible !== false}};
    }
    const {elements, visible, interactive, contentSized} = bindings.get(id);
    return {id, type, selectedId: core.selectionId(id), geometry: core.object(id),
      elements, visible: visible !== false, interactive, contentSized};
  });
}

function assertReopens(before, result, view) {
  const reopened = createDocumentCore(JSON.parse(JSON.stringify(result)), view);
  try {
    assert.deepEqual(inspect(reopened), inspect(before));
    for (const {id} of result.structure) assert.deepEqual(reopened.objects.get(id), before.objects.get(id));
  } finally {
    reopened.dispose();
  }
}

function combinations(seed) {
  let state = seed;
  const pick = n => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 12) % n;
  const doc = fixtureDocument();
  const {appearance, structure} = doc;
  doc.metadata = {scenario: {seed, enabled: [true, null, false]}};
  appearance.palette = {ink: '#123456', alternate: '#765432'};
  appearance.assets = {day: {source: '/images/day.svg'}, night: {source: '/images/night.svg'}};
  appearance.definitions.undefined = {kind: 'line', width: 2, color: {token: 'ink'}, cap: 'round', join: 'bevel'};
  appearance.layoutView.scene.find(row => row.ref === 'string').definition = 'undefined';

  for (let index = 0; index < 9; index++) {
    const id = 'extra-' + index;
    const elements = [
      {id: 'body', kind: 'rect', fill: pick(2) ? {token: 'ink'} : '#123456',
        ...(pick(2) ? {border: {width: 2, color: {token: 'alternate'}}} : {}),
        frame: {inset: pick(2) ? {x: 2, y: 3} : 3, width: 48, height: 24}},
      {id: 'caption', kind: 'text', text: pick(2) ? '패널 ' + index : 'Array ' + index,
        font: {size: pick(2) ? {min: 9, max: 20} : 16}, frame: {width: 72, height: 30},
        align: pick(2) ? 'center' : 'left-top'},
      {id: 'icon', kind: 'image', asset: pick(2) ? 'day' : 'night',
        ...(pick(2) ? {tint: {token: 'alternate'}} : {}), frame: {width: 16, height: 16}},
    ];
    if (index && pick(3) === 0) elements.reverse();
    if (index && pick(4) === 0) elements.pop();
    structure.push({kind: 'object', id, placement: {x: index * 88, y: 280}, bounds: {width: 80, height: 48}});
    const layout = {ref: id, visible: pick(3) > 0, interactive: pick(3) > 0};
    const tree = {ref: id, size: {width: 80 + index}};
    if (index % 2) {
      const name = 'group-' + index;
      appearance.definitions[name] = {elements, ...(pick(2) ? {visible: false} : {})};
      layout.definition = tree.definition = name;
    } else {
      layout.elements = tree.elements = elements;
    }
    appearance.layoutView.scene.push(layout);
    appearance.treeView.roots.push(id);
    appearance.treeView.nodes.push(tree);
  }

  if (seed % 3 === 0) delete appearance.layoutView;
  if (seed % 3 === 1) delete appearance.treeView;
  return doc;
}

test('snapshot round-trips mixed generated layouts, trees and accepted object edits', t => {
  let roundTrips = 0;
  let smaller = 0;
  for (let seed = 1; seed <= 48; seed++) {
    const input = combinations(seed);
    const views = ['layoutView', 'treeView'].filter(view => input.appearance[view]);
    for (const view of views) {
      const active = createDocumentCore(input, view, undefined, undefined, true);
      try {
        active.objects.update('extra-0', {visible: true, elements: {update: [
          {id: 'icon', asset: 'night', tint: null},
          {id: 'caption', text: 'Saved ' + seed},
          {id: 'body', frame: {inset: {left: 5}}},
        ]}});
        active.objects.update('extra-0', {elements: {move: [{id: 'icon', before: 'body'}]}});
        if (view === 'layoutView') {
          active.objects.updateMany([
            {objectId: 'extra-0', placement: {x: 15, angle: 20}},
            {objectId: 'string', style: {color: '#112233'}},
            {objectId: 'roof.0.2', visible: false},
          ]);
        }
        const plain = snapshotDocument(active.readStoredDocument());
        const compressed = snapshotDocument(active.readStoredDocument(true), compact);
        assertReopens(active, plain, view);
        assertReopens(active, compressed, view);
        for (const inactive of views.filter(name => name !== view)) {
          const expected = createDocumentCore(plain, inactive);
          try { assertReopens(expected, compressed, inactive); }
          finally { expected.dispose(); }
        }
        assert.deepEqual(compressed.metadata, input.metadata);
        assert.deepEqual(compressed.appearance.assets, input.appearance.assets);
        assert.deepEqual(compressed.appearance.palette, input.appearance.palette);
        assert.ok(bytes(compressed) <= bytes(plain));
        assert.equal(JSON.stringify(snapshotDocument(compressed, compact)), JSON.stringify(compressed));
        roundTrips++;
        if (bytes(compressed) < bytes(plain)) smaller++;
      } catch (error) {
        throw new Error('Snapshot scenario ' + seed + ' (' + view + ')', {cause: error});
      } finally {
        active.dispose();
      }
    }
  }
  assert.ok(smaller > 0);
  t.diagnostic(`${roundTrips} active-view scenarios; ${smaller} produced smaller snapshots`);
});

test('snapshot preserves a rotated sparse grid with explicit child order and isolated membership edits', () => {
  const input = fixtureDocument();
  const roof = input.structure.find(row => row.id === 'roof');
  roof.placement.angle = 27;
  input.appearance.layoutView.scene[0] = {ref: 'roof', children: [
    {ref: 'roof.1.2', definition: 'panel', interactive: false},
    {ref: 'roof.0.2', definition: 'panel'},
    {ref: 'roof.0.0', definition: 'panel'},
  ]};
  const core = createDocumentCore(input, 'layoutView', undefined, undefined, true);
  core.objects.update('roof.0.2', {elements: {remove: ['bar'], add: [{id: 'note', kind: 'text', text: 'Inspection'}]}});
  const plain = snapshotDocument(core.readStoredDocument());
  const result = snapshotDocument(core.readStoredDocument(true), compact);
  assert.deepEqual(result.appearance.layoutView.scene[0].children.map(row => row.ref), ['roof.1.2', 'roof.0.2', 'roof.0.0']);
  assertReopens(core, result, 'layoutView');
  assert.ok(bytes(result) <= bytes(plain));
  core.dispose();
});

test('snapshot retains an unplaced image template and resolves individually assigned assets on reopen', () => {
  const structure = Array.from({length: 12}, (_, index) => ({
    kind: 'object', id: 'device-' + index, placement: index ? {x: index * 48, y: 0} : null,
    bounds: {width: 40, height: 40},
  }));
  const input = {structure, appearance: {
    assets: {sun: {source: '/images/sun.svg'}, moon: {source: '/images/moon.svg'}},
    definitions: {template: {elements: [
      {kind: 'rect', id: 'body', fill: '#cccccc', frame: {width: 40, height: 40}, radius: 4},
      {kind: 'image', id: 'icon', frame: {width: 24, height: 24}},
    ]}},
    layoutView: {scene: structure.map(({id}, index) => ({ref: id, definition: 'template',
      ...(index ? {overrides: {elements: [{id: 'icon', asset: index % 2 ? 'sun' : 'moon'}]}} : {}),
    }))},
  }};
  const before = createDocumentCore(input);
  try {
    const result = snapshotDocument(input, compact);
    assertReopens(before, result, 'layoutView');
    assert.deepEqual(result.appearance.assets, input.appearance.assets);
    assert.ok(bytes(result) <= bytes(input));
    assert.equal(before.objects.get('device-0').appearance, undefined);
  } finally {
    before.dispose();
  }
});

test('snapshot stores one logical tree edit when a cell appears under multiple branches', () => {
  const input = fixtureDocument();
  input.structure.push({kind: 'connection', id: 'second', links: [{source: 'roof.0.2', target: 'roof.1.2'}]});
  input.appearance.treeView.roots.push('second');
  const core = createDocumentCore(input, 'treeView', undefined, undefined, true);
  try {
    const appearances = inspect(core).filter(row => row.selectedId === 'roof.0.2');
    assert.equal(appearances.length, 2);
    core.objects.update('roof.0.2', {visible: false, elements: {update: [{id: 'name', text: 'Same cell'}]}});
    const expected = inspect(core).filter(row => row.selectedId === 'roof.0.2');
    assert.ok(expected.every(row => !row.visible && row.elements.some(element => element.text === 'Same cell')));
    const result = snapshotDocument(core.readStoredDocument(true), compact);
    assert.equal(result.appearance.treeView.nodes.filter(row => row.ref === 'roof.0.2').length, 1);
    assertReopens(core, result, 'treeView');
  } finally {
    core.dispose();
  }
});
