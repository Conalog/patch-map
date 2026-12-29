import assert from 'node:assert/strict';
import test from 'node:test';
import {createReader} from '@conalog/patch-map/headless';
import {admitStoredStructure, structureQueries, transformPoint} from '../src/structure.mjs';

const object = (id, placement = {x: 0, y: 0}) => ({
  kind: 'object', id, placement, ...(placement === null ? {} : {bounds: {width: 10, height: 20}}),
});
const grid = (fields = {}) => ({
  kind: 'grid', id: 'G', placement: {x: 10, y: 20, angle: 90},
  rows: 2, columns: 3, cellBounds: {width: 10, height: 20}, gap: {x: 2, y: 3}, ...fields,
});
const connection = (id, links) => ({kind: 'connection', id,
  links: links.map(([source, target]) => ({source, target}))});
const hierarchy = (id, source, target) => ({kind: 'hierarchy', id, source, target});
const document = structure => ({structure});

test('flat storage requires an object and a structure array', () => {
  for (const input of [undefined, null, [], 1, 'structure']) {
    assert.throws(() => createReader(input).structure, /STRUCTURE_OBJECT_REQUIRED/);
  }
  for (const input of [{}, {structure: null}, {structure: {objects: []}}]) {
    assert.throws(() => createReader(input).structure, /STRUCTURE_ARRAY_REQUIRED/);
  }
  assert.equal(createReader(document([])).structure.get('missing'), undefined);
});

test('canonical structure reads expose only explicit queries and visit only the requested records', () => {
  const graph = admitStoredStructure([object('A'), object('B'), grid(),
    connection('S', [['A', 'B']]), hierarchy('H', 'A', 'G')]);
  const map = structureQueries(graph);
  assert.deepEqual(Object.keys(map), ['get', 'parentOf', 'childrenOf', 'connectionsOf', 'cellsOf', 'serialMembersOf']);
  const noScan = () => assert.fail('a one-ID query traversed a structure table');
  for (const table of Object.values(graph)) {
    table[Symbol.iterator] = noScan;
    table.values = noScan;
    table.entries = noScan;
  }
  Object.defineProperty(graph.grids.get('G'), 'cells', {get: noScan});
  // get(grid) must not touch the potentially huge occupancy containers.
  Object.defineProperty(graph.grids.get('G'), 'members', {get: noScan});
  assert.deepEqual(map.get('A'), {kind:'object', id:'A', placement:{x:0,y:0,angle:0}, bounds:{width:10,height:20}});
  assert.equal(map.get('G').rows, 2);
  assert.equal(map.get('G.1.2').column, 2);
  assert.equal(map.get('S').kind, 'connection');
  assert.deepEqual(map.get('H'), {kind:'hierarchy',id:'H',source:'A',target:'G'});
  assert.deepEqual(map.childrenOf('A'), ['G']);
  assert.deepEqual(map.connectionsOf('A'), ['S']);
  assert.deepEqual(map.serialMembersOf('S'), ['A','B']);
  map.serialMembersOf('S').reverse();
  assert.deepEqual(map.serialMembersOf('S'), ['A','B']);
  assert.deepEqual(map.cellsOf('missing'), []);
  assert.equal(map.serialMembersOf('missing'), undefined);
});

test('flat structure resolves forward references and preserves isolated and unplaced block', () => {
  const source = document([
    hierarchy('H2', 'M', 'S'), hierarchy('H1', 'I', 'M'),
    connection('S', [['G.0.0', 'G.1.2']]),
    object('M', null), object('I'), object('isolated', null),
    grid({filledCells: [[1, 2], [0, 0]], attributes: {priority: 15, custom: {value: 'opaque'}}}),
  ]);
  const {structure: map} = createReader(source);
  assert.deepEqual(map.cellsOf('G'), ['G.0.0', 'G.1.2']);
  assert.equal(map.get('G.0.1'), undefined);
  assert.equal(map.get('M').placement, null);
  assert.equal(Object.hasOwn(map.get('M'), 'x'), false);
  assert.equal(Object.hasOwn(map.get('M'), 'bounds'), false);
  assert.deepEqual(map.childrenOf('I'), ['M']);
  assert.deepEqual(map.childrenOf('M'), ['S']);
  assert.equal(map.parentOf('S'), 'M');
  assert.equal(map.parentOf('I'), undefined);
  assert.deepEqual(map.childrenOf('isolated'), []);
  assert.deepEqual(map.serialMembersOf('S'), ['G.0.0', 'G.1.2']);
  assert.deepEqual(map.get('H1'), {kind: 'hierarchy', id: 'H1', source: 'I', target: 'M'});
  assert.equal(map.get('G.0.0').attributes, undefined);
  assert.equal(map.get('G').attributes.priority, 15);
  const point = map.get('G.1.2');
  assert.ok(Math.abs(point.placement.x - -13) < 1e-10);
  assert.ok(Math.abs(point.placement.y - 44) < 1e-10);
  source.structure.at(-1).attributes.custom.value = 'changed';
  const gridCopy = map.get('G');
  gridCopy.attributes.custom.value = 'changed again';
  gridCopy.placement.x = gridCopy.cellBounds.width = gridCopy.gap.x = -1000;
  map.childrenOf('M').push('other');
  map.get('S').links[0].target = 'other';
  assert.equal(map.get('G').attributes.custom.value, 'opaque');
  const currentGrid = map.get('G');
  assert.notEqual(currentGrid.placement.x, -1000);
  assert.notEqual(currentGrid.cellBounds.width, -1000);
  assert.notEqual(currentGrid.gap.x, -1000);
  assert.deepEqual(map.childrenOf('M'), ['S']);
  assert.equal(map.get('S').links[0].target, 'G.1.2');
});

test('full, hole and filled grid inputs normalize to stable row-major IDs', () => {
  const {structure: full} = createReader(document([grid()]));
  assert.deepEqual(full.cellsOf('G'), ['G.0.0', 'G.0.1', 'G.0.2', 'G.1.0', 'G.1.1', 'G.1.2']);
  const {structure: hole} = createReader(document([grid({emptyCells: [[0, 1]]})]));
  assert.deepEqual(hole.cellsOf('G'), ['G.0.0', 'G.0.2', 'G.1.0', 'G.1.1', 'G.1.2']);
  const {structure: filled} = createReader(document([grid({filledCells: [[1, 2], [0, 0]]})]));
  assert.deepEqual(filled.cellsOf('G'), ['G.0.0', 'G.1.2']);
  assert.deepEqual(createReader(document([grid({filledCells: []})])).structure.cellsOf('G'), []);
  assert.equal(createReader(document([grid({emptyCells: []})])).structure.cellsOf('G').length, 6);
});

test('huge sparse rectangles allocate only their occupied cells', () => {
  const rows = 1_000_000_000_000;
  const columns = 3;
  const lastRow = rows - 1;
  const source = document([grid({rows, columns, filledCells: [[lastRow, 2], [0, 0]]})]);
  const {structure: map} = createReader(source);
  assert.deepEqual(map.cellsOf('G'), ['G.0.0', `G.${lastRow}.2`]);
  assert.equal(Object.hasOwn(map.get('G'), 'cells'), false);
  assert.equal(Object.hasOwn(map.get('G'), 'members'), false);
  assert.deepEqual(map.get(`G.${lastRow}.2`), {kind:'cell',id:`G.${lastRow}.2`,gridId:'G',
    row:lastRow,column:2,placement:map.get(`G.${lastRow}.2`).placement,bounds:{width:10,height:20}});
  assert.equal(map.get('G.123456.2'), undefined);
});

test('grid coordinates and generated IDs are validated across every structural row', () => {
  for (const fields of [
    {rows: 0}, {rows: 1.5}, {columns: -1}, {columns: Infinity},
    {emptyCells: [], filledCells: []}, {emptyCells: null}, {filledCells: [[2, 0]]},
    {filledCells: [[0, 3]]}, {emptyCells: [[0, 1.5]]}, {emptyCells: [[0, 1, 2]]},
    {filledCells: [[0, 1], [0, 1]]},
  ]) assert.throws(() => createReader(document([grid(fields)])).structure, /GRID/);
  for (const row of [object('G.0.0'), connection('G.0.0', [['G.0.0', 'G.0.1']]),
    hierarchy('G.0.0', 'G', 'G.0.1')]) {
    assert.throws(() => createReader(document([grid(), row])).structure, /DUPLICATE_OR_INVALID_ID/);
  }
  assert.throws(() => createReader(document([object('A'), object('A')])).structure, /DUPLICATE_OR_INVALID_ID/);
});

test('connection links preserve distinct runs, branches and cycles without inferring a serial path', () => {
  const block = ['A', 'B', 'C', 'D'].map(id => object(id));
  const map = createReader(document([
    ...block,
    connection('serial', [['B', 'C'], ['A', 'B'], ['C', 'D']]),
    connection('branch', [['A', 'B'], ['A', 'C'], ['C', 'D']]),
    connection('merge', [['A', 'B'], ['C', 'B']]),
    connection('cycle', [['A', 'B'], ['B', 'C'], ['C', 'A']]),
    connection('self', [['A', 'A']]),
    connection('separate', [['A', 'B'], ['C', 'D']]),
    connection('path-and-cycle', [['A', 'B'], ['C', 'D'], ['D', 'C']]),
  ])).structure;
  assert.deepEqual(map.serialMembersOf('serial'), ['A', 'B', 'C', 'D']);
  assert.deepEqual(map.get('serial').links, [{source: 'B', target: 'C'},
    {source: 'A', target: 'B'}, {source: 'C', target: 'D'}]);
  assert.deepEqual(map.serialMembersOf('self'), ['A']);
  for (const id of ['branch', 'merge', 'cycle', 'separate', 'path-and-cycle']) {
    assert.equal(map.serialMembersOf(id), null);
  }
  assert.deepEqual(map.get('separate').links, [{source:'A',target:'B'}, {source:'C',target:'D'}]);
  assert.deepEqual(map.connectionsOf('A'), ['serial', 'branch', 'merge', 'cycle', 'self', 'separate', 'path-and-cycle']);
  assert.ok(map.connectionsOf('D').includes('separate'));
  for (const [links, error] of [
    [[], /CONNECTION_LINKS_REQUIRED/],
    [[['A', 'missing']], /UNKNOWN_ENDPOINT/],
    [[['A', 'serial']], /UNKNOWN_ENDPOINT/],
  ]) assert.throws(() => createReader(document([...block, connection('serial', links)])).structure, error);
});

test('hierarchy admits multiple roots but rejects duplicate parent, cycles and invalid references', () => {
  const objects = ['A', 'B', 'C', 'D'].map(id => object(id, null));
  const map = createReader(document([...objects,
    hierarchy('AB', 'A', 'B'), hierarchy('CD', 'C', 'D')])).structure;
  assert.equal(map.parentOf('A'), undefined);
  assert.equal(map.parentOf('C'), undefined);
  for (const [edges, error] of [
    [[hierarchy('H', 'A', 'missing')], /UNKNOWN_HIERARCHY_ENDPOINT/],
    [[hierarchy('H', 'A', 'H')], /UNKNOWN_HIERARCHY_ENDPOINT/],
    [[hierarchy('H', 'A', 'A')], /CYCLIC_HIERARCHY/],
    [[hierarchy('H', 'A', 'B'), hierarchy('J', 'C', 'B')], /MULTIPLE_HIERARCHY_PARENTS/],
    [[hierarchy('H', 'A', 'B'), hierarchy('J', 'B', 'C'), hierarchy('K', 'C', 'A')], /CYCLIC_HIERARCHY/],
  ]) assert.throws(() => createReader(document([...objects, ...edges])).structure, error);
});

test('bounds, attributes and storage-only row shapes reject malformed or superseded fields', () => {
  for (const row of [
    {...object('A'), placement: undefined}, {...object('A'), bounds: null},
    {...object('A'), bounds: {width: 0, height: 20}},
    {...object('A', null), bounds: {width: 10, height: -1}},
    {...object('A'), attributes: []}, {...object('A'), visible: false},
    {...grid(), cellAttributes: {}}, {...grid(), cells: [[1]]},
    {kind: 'logicalNode', id: 'L'},
  ]) assert.throws(() => createReader(document([row])).structure);
  assert.deepEqual(createReader(document([{...object('A', null), bounds: {width: 5, height: 6}}])).structure.get('A').bounds,
    {width: 5, height: 6});
});

test('rotated cell geometry and live query placement reject extra placement fields', () => {
  const admitted = admitStoredStructure([grid({placement: {x: 10, y: 20, angle: 90}})]);
  const map = structureQueries(admitted);
  const cell = map.get('G.1.2');
  assert.ok(Math.abs(cell.placement.x - -13) < 1e-10);
  assert.ok(Math.abs(cell.placement.y - 44) < 1e-10);
  const localCorner = transformPoint(cell.placement, 10, 20);
  assert.ok(Math.abs(localCorner.x - -33) < 1e-10);
  assert.ok(Math.abs(localCorner.y - 54) < 1e-10);
  admitted.objects.get('G.1.2').x = 100;
  assert.equal(map.get('G.1.2').placement.x, 100);
  for (const field of ['scaleX', 'scaleY', 'other']) for (const value of [1, -1, 0, NaN]) {
    for (const row of [object('A', {x: 0, y: 0, [field]: value}), grid({placement: {x: 0, y: 0, [field]: value}})])
      assert.throws(() => createReader(document([row])).structure, /INVALID_PLACEMENT_FIELDS/);
  }
});

test('placed objects preserve optional per-axis bounds independently of appearance', () => {
  const query=createReader(document([
    {kind:'object',id:'point',placement:{x:10,y:20}},
    {kind:'object',id:'width',placement:{x:30,y:40},bounds:{width:80}},
    {kind:'object',id:'height',placement:{x:50,y:60},bounds:{height:24}},
  ])).structure;
  assert.equal(query.get('point').bounds,undefined);
  assert.deepEqual(query.get('width').bounds,{width:80});
  assert.deepEqual(query.get('height').bounds,{height:24});
});

test('all structural kinds expose optional string labels without inheriting grid labels into cells', () => {
  const rows=[object('A'),grid({label:'same name'}),connection('S',[['A','G.0.0']]),hierarchy('H','A','S')];
  rows[0].label='same name';rows[2].label='';rows[3].label='Membership';
  const map=createReader(document(rows)).structure;
  assert.equal(map.get('A').label,'same name');
  assert.equal(map.get('G').label,'same name');
  assert.equal(map.get('S').label,'');
  assert.equal(map.get('H').label,'Membership');
  assert.equal(Object.hasOwn(map.get('G.0.0'),'label'),false);
  rows[0].label='changed source';map.get('G').label='changed read';
  assert.equal(map.get('A').label,'same name');assert.equal(map.get('G').label,'same name');
  for(const index of [0,1,2,3])for(const label of [null,0,false,[],{}]) {
    const invalid=structuredClone(rows);invalid[index].label=label;
    assert.throws(()=>createReader(document(invalid)).structure,/INVALID_STRUCTURE_LABEL/);
  }
});

test('connection attributes are opaque detached data and validate like object attributes', () => {
  const rows=[object('A'),object('B'),{...connection('S',[['A','B']]),attributes:{display:'string',nested:{value:1}}}];
  const map=createReader(document(rows)).structure;
  assert.equal(map.get('S').attributes.display,'string');
  rows[2].attributes.nested.value=2;map.get('S').attributes.nested.value=3;
  assert.equal(map.get('S').attributes.nested.value,1);
  assert.throws(()=>createReader(document([{...rows[2],attributes:[]},...rows.slice(0,2)])).structure,/ATTRIBUTES_OBJECT_REQUIRED/);
});
