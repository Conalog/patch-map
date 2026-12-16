import assert from 'node:assert/strict';
import test from 'node:test';
import {admitStoredStructure, prepareStoredChanges, structureQueries} from '../src/structure.mjs';
import {createDocumentCore} from '../src/core.mjs';

const obj = id => ({kind: 'object', id, placement: {x: 0, y: 0}});
const link = (id, source, target) => ({kind: 'connection', id, links: [{source, target}]});
const edge = (id, source, target) => ({kind: 'hierarchy', id, source, target});
const snapshot = index => {
  const query = structureQueries(index);
  return ['a', 'b', 'c', 'd', 'r1', 'r2', 'h1', 'h2'].map(id => [query.get(id), query.parentOf(id), query.childrenOf(id), query.connectionsOf(id), query.serialMembersOf(id)]);
};

test('prepared relationship changes preserve query order and unrelated indexes', () => {
  const rows = ['a', 'b', 'c', 'd'].map(obj);
  rows.push(link('r1', 'a', 'b'), link('r2', 'a', 'c'), edge('h1', 'a', 'b'), edge('h2', 'a', 'c'));
  const admitted = admitStoredStructure(rows);
  const unchangedObject = admitted.objects.get('d');
  const next = rows.map(row => row.id === 'r1' ? link('r1', 'c', 'd') : row.id === 'h1' ? edge('h1', 'a', 'd') : row);
  const changed = new Map(next.filter((row, i) => row !== rows[i]).map(row => [row.id, row]));
  const before = snapshot(admitted);
  const commit = prepareStoredChanges(admitted, changed);
  assert.deepEqual(snapshot(admitted), before);
  commit();
  assert.deepEqual(snapshot(admitted), snapshot(admitStoredStructure(next)));
  assert.equal(admitted.objects.get('d'), unchangedObject);
  const restore = new Map(rows.filter((row, i) => row !== next[i]).map(row => [row.id, row]));
  prepareStoredChanges(admitted, restore)();
  assert.deepEqual(snapshot(admitted), before);
});

test('relationship validation is atomic for invalid endpoints, fields, parents and batch cycles', () => {
  const rows = ['a', 'b', 'c', 'd'].map(obj);
  rows.push(link('r1', 'a', 'b'), edge('h1', 'a', 'b'), edge('h2', 'a', 'c'));
  const admitted = admitStoredStructure(rows);
  const before = snapshot(admitted);
  for (const [changes, error] of [
    [[link('r1', 'a', 'missing')], /UNKNOWN_ENDPOINT/],
    [[{...link('r1', 'a', 'b'), unsupported: true}], /UNSUPPORTED_STRUCTURE_FIELD/],
    [[edge('h1', 'd', 'c')], /MULTIPLE_HIERARCHY_PARENTS/],
    [[edge('h1', 'c', 'b'), edge('h2', 'b', 'c')], /CYCLIC_HIERARCHY/],
    [[edge('h1', 'missing', 'b')], /UNKNOWN_HIERARCHY_ENDPOINT/],
  ]) {
    assert.throws(() => prepareStoredChanges(admitted, new Map(changes.map(row => [row.id, row]))), error);
    assert.deepEqual(snapshot(admitted), before);
  }
  assert.equal(typeof prepareStoredChanges(admitted, new Map([['new', link('new', 'a', 'b')]])), 'function');
});

test('core uses prepared relationship indexes without rebuilding unrelated objects', () => {
  const rows = ['a', 'b', 'c'].map(obj);
  rows.push(link('r1', 'a', 'b'));
  const document = {structure: rows, appearance: {layoutView: {scene: []}}};
  const core = createDocumentCore(document);
  const row = link('r1', 'a', 'c');
  const changed = new Map([[row.id, row]]);
  const next = {...document, structure: [...rows.slice(0, -1), row]};
  core.applyEditorDocument(document, next, changed, false);
  assert.deepEqual(core.structure.connectionsOf('b'), []);
  assert.deepEqual(core.structure.connectionsOf('c'), ['r1']);
  assert.deepEqual(core.structure.serialMembersOf('r1'), ['a', 'c']);
  core.dispose();
});

test('relationship preparation never traverses unrelated objects or relationship indexes', () => {
  const admitted = admitStoredStructure([
    ...Array.from({length: 24000}, (_, index) => obj(`o${index}`)),
    link('r1', 'o0', 'o1'), edge('h1', 'o0', 'o1'),
  ]);
  for (const index of [admitted.objects, admitted.relations, admitted.hierarchies, admitted.parents]) {
    index.values = index.keys = index.entries = index[Symbol.iterator] = () => {
      throw new Error('UNRELATED_INDEX_TRAVERSAL');
    };
  }
  const changed = new Map([
    ['r1', link('r1', 'o0', 'o2')], ['h1', edge('h1', 'o0', 'o2')],
  ]);
  prepareStoredChanges(admitted, changed)();
  assert.deepEqual(admitted.reverseRelations.get('o2'), new Set(['r1']));
  assert.equal(admitted.parents.get('o2'), 'o0');
  assert.equal(admitted.parents.has('o1'), false);
});

test('connection and hierarchy additions, removals and undo preserve final stored order', () => {
  const rows = ['a', 'b', 'c', 'd'].map(obj);
  rows.push(link('r1', 'a', 'b'), link('r2', 'a', 'c'), edge('h1', 'a', 'b'), edge('h2', 'a', 'c'));
  const next = [...rows.slice(0, 4), link('r0', 'a', 'c'), rows[5], edge('h0', 'a', 'd'), rows[7]];
  const admitted = admitStoredStructure(rows);
  const changed = new Map([['r1', undefined], ['h1', undefined], ['r0', next[4]], ['h0', next[6]]]);
  const rank = new Map(next.map((row, index) => [row.id, index]));
  const commit = prepareStoredChanges(admitted, changed, id => rank.get(id));
  assert.deepEqual(snapshot(admitted), snapshot(admitStoredStructure(rows)));
  commit();
  assert.deepEqual(snapshot(admitted), snapshot(admitStoredStructure(next)));
  assert.deepEqual(structureQueries(admitted).connectionsOf('c'), ['r0', 'r2']);
  assert.deepEqual(structureQueries(admitted).childrenOf('a'), ['d', 'c']);
  const originalRank = new Map(rows.map((row, index) => [row.id, index]));
  prepareStoredChanges(admitted, new Map([['r0', undefined], ['h0', undefined], ['r1', rows[4]], ['h1', rows[6]]]), id => originalRank.get(id))();
  assert.deepEqual(snapshot(admitted), snapshot(admitStoredStructure(rows)));
});

test('final endpoint context supports object/connection conversions and newly created endpoints', () => {
  const admitted = admitStoredStructure([obj('a'), obj('b'), obj('c'), edge('h1', 'a', 'c')]);
  const nextConnection = link('c', 'a', 'new');
  const finalObjects = new Set(['a', 'b', 'new']);
  const commit = prepareStoredChanges(admitted, new Map([['c', nextConnection], ['new', obj('new')]]), undefined,
    {objects: finalObjects, exists: id => finalObjects.has(id) || id === 'c'});
  admitted.objects.delete('c');
  admitted.objects.set('new', admitStoredStructure([obj('new')]).objects.get('new'));
  commit();
  assert.deepEqual(structureQueries(admitted).serialMembersOf('c'), ['a', 'new']);
  assert.deepEqual(structureQueries(admitted).childrenOf('a'), ['c']);
  assert.deepEqual(structureQueries(admitted).connectionsOf('new'), ['c']);
  const restore = prepareStoredChanges(admitted, new Map([['c', obj('c')]]), undefined,
    {objects: new Set(['a', 'b', 'c', 'new']), exists: () => true});
  admitted.objects.set('c', admitStoredStructure([obj('c')]).objects.get('c'));
  restore();
  assert.equal(admitted.relations.has('c'), false);
  assert.deepEqual(structureQueries(admitted).connectionsOf('new'), []);
  assert.deepEqual(structureQueries(admitted).childrenOf('a'), ['c']);
});

test('deletion and conversion reject surviving incident graph references atomically', () => {
  const admitted = admitStoredStructure([obj('a'), obj('b'), obj('c'), link('r1', 'a', 'b'), edge('h1', 'r1', 'c')]);
  const before = snapshot(admitted);
  assert.throws(() => prepareStoredChanges(admitted, new Map([['a', link('a', 'b', 'c')]])), /UNKNOWN_ENDPOINT/);
  assert.throws(() => prepareStoredChanges(admitted, new Map([['r1', undefined]])), /UNKNOWN_HIERARCHY_ENDPOINT/);
  assert.throws(() => prepareStoredChanges(admitted, new Map([['c', undefined]])), /UNKNOWN_HIERARCHY_ENDPOINT/);
  assert.throws(() => prepareStoredChanges(admitted, new Map([['a', undefined], ['r1', link('r1', 'a', 'b')]])), /UNKNOWN_ENDPOINT/);
  assert.deepEqual(snapshot(admitted), before);
  prepareStoredChanges(admitted, new Map([['r1', undefined], ['h1', undefined]]))();
  assert.deepEqual(structureQueries(admitted).connectionsOf('a'), []);
  assert.deepEqual(structureQueries(admitted).childrenOf('r1'), []);
  assert.equal(structureQueries(admitted).parentOf('c'), undefined);
});

test('changing relationship kinds retains independent ordering and removes the old graph entries', () => {
  const rows = ['a', 'b', 'c', 'd'].map(obj);
  rows.push(link('r1', 'a', 'b'), edge('h1', 'a', 'c'));
  const admitted = admitStoredStructure(rows);
  const next = [...rows.slice(0, 4), edge('r1', 'a', 'd'), link('h1', 'b', 'c')];
  const indices = new Map(next.map((row, index) => [row.id, index]));
  prepareStoredChanges(admitted, new Map([['r1', next[4]], ['h1', next[5]]]), id => indices.get(id))();
  assert.deepEqual(snapshot(admitted), snapshot(admitStoredStructure(next)));
  assert.equal(admitted.relationOrder.get('r1'), 4);
  assert.equal(admitted.relationOrder.get('h1'), 5);
});
