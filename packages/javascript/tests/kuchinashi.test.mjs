import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {createStructure} from '../src/core.mjs';
import {convertKuchinashi, duplicateScene} from '../tools/kuchinashi.mjs';

const px = value => ({unit: 'px', value});
const percent = value => ({unit: '%', value});
const image = 'https://example.invalid/sample.svg';
const resources = {colors: {'primary.default': '#0c73bf'}, images: {[image]: 'icon.svg'}};

function records() {
  const box = {id: 'base', type: 'background', show: true, source: {type: 'rect', fill: 'white'},
    size: {width: percent(100), height: percent(100)}};
  return [
    {id: 'link', type: 'relations', attrs: {}, links: [{source: 'cells.0.1', target: 'device'}],
      style: {width: 2, cap: 'round', join: 'round', color: '#112233'}},
    {id: 'cells', type: 'grid', attrs: {x: 15, y: 20, angle: 0}, gap: {x: 4, y: 4}, cells: [[null, 1, 1]],
      item: {contentOrientation: 'upright', size: {width: 40, height: 80}, components: [
        box, {id: 'bar', type: 'bar', tint: 'primary.default', show: false, placement: 'bottom',
          source: {type: 'rect', fill: 'white', radius: 3}, margin: {bottom: 3},
          size: {width: percent(100), height: percent(90)}},
      ]}},
    {id: 'device', type: 'item', attrs: {x: 200, y: 30, angle: 0}, size: {width: 40, height: 40},
      components: [box, {id: 'icon', type: 'icon', source: {src: image},
        size: {width: px(32), height: px(32)}, placement: 'center'}]},
  ];
}

test('conversion preserves identity, source and element order, sizes, and link endpoints', () => {
  const {scene, inventory} = convertKuchinashi(records(), resources);
  const parsed = createStructure(scene.structure);
  assert.equal(parsed.object('cells.0.0'), undefined);
  assert.equal(parsed.object('cells.0.1').x, 59);
  assert.equal(parsed.object('cells.0.2').x, 103);
  assert.deepEqual(parsed.relation('link').links, [{source: 'cells.0.1', target: 'device'}]);
  assert.deepEqual(inventory.sceneOrder, ['link', 'cells', 'device']);
  assert.deepEqual(scene.appearance.definitions.cells.elements.map(element => element.id), ['base', 'bar']);
  const bar = scene.appearance.definitions.cells.elements[1];
  assert.equal(bar.frame.height, '90%');
  assert.equal(bar.frame.margin.bottom, 3);
  assert.equal(bar.frame.anchor, 'bottom');
  assert.equal(bar.tint, '#0c73bf');
  assert.equal(scene.appearance.definitions.device.elements[1].frame.width, 32);
  assert.deepEqual(scene.initial[0], {objectId: 'cells.0.1', inputs: {level: 1, barVisible: false}});
});

test('unsupported conversion details fail with a source ID and field', () => {
  const source = records();
  assert.throws(() => convertKuchinashi(source, {...resources, images: {}}), /device.components.1.source.src/);
  source[0].links[0].target = 'missing';
  assert.throws(() => convertKuchinashi(source, resources), /link.links.0/);
  source[2].zIndex = 1;
  assert.throws(() => convertKuchinashi(source, resources), /device.record.*numeric order/);
});

if (process.env.PATCHMAP_KUCHINASHI_SOURCE) {
  test('full source and representative output preserve every ID and endpoint in source order', async () => {
    const load = async path => JSON.parse(await readFile(path, 'utf8'));
    const [input, converted, sample, manifest] = await Promise.all([
      load(process.env.PATCHMAP_KUCHINASHI_SOURCE), load('artifacts/kuchinashi/full.json'),
      load('artifacts/kuchinashi/sample.json'), load('artifacts/kuchinashi/manifest.json'),
    ]);
    const expectedCellIds = input.filter(record => record.type === 'grid').flatMap(record =>
      record.cells.flatMap((row, r) => row.flatMap((cell, c) => cell === 1 ? [record.id + '.' + r + '.' + c] : [])));
    assert.equal(expectedCellIds.length, 9336);
    assert.deepEqual(converted.structure.grids.flatMap(grid => grid.cells.flat().filter(Boolean)), expectedCellIds);
    assert.deepEqual(converted.structure.objects.map(record => record.id), input.filter(record => record.type === 'item').map(record => record.id));
    assert.deepEqual(converted.structure.relations, input.filter(record => record.type === 'relations').map(({id, links}) => ({id, links})));
    assert.deepEqual(converted.appearance.scene.map(entry => entry.objectId ?? entry.gridId ?? entry.relationId), input.map(entry => entry.id));
    assert.deepEqual([manifest.full.grids, manifest.full.items, manifest.full.relations, manifest.full.links], [40, 29, 389, 8947]);
    assert.equal(manifest.assets.length, 2);
    assert.equal(sample.structure.grids[0].cells.flat().length, 12);
    const sampleIds = new Set([...sample.structure.grids[0].cells.flat(), ...sample.structure.objects.map(object => object.id)]);
    const reference = input.find(record => record.id === sample.structure.relations[0].id);
    assert.equal(reference.links.length, 23);
    assert.deepEqual(sample.structure.relations[0].links, reference.links.filter(link => sampleIds.has(link.source) && sampleIds.has(link.target)));
    assert.equal(sample.structure.relations[0].links.length, 11);
  });
}

test('the second benchmark copy shifts the map and namespaces cells and relation references', () => {
  const {scene} = convertKuchinashi(records(), resources);
  const doubled = duplicateScene(scene);
  const result = createStructure(doubled.structure);
  assert.deepEqual(result.object('cells.0.1'), createStructure(scene.structure).object('cells.0.1'));
  assert.ok(result.object('copy2/cells.0.1').x > result.object('device').x);
  assert.deepEqual(result.relation('copy2/link').links, [{source: 'copy2/cells.0.1', target: 'copy2/device'}]);
  assert.equal(doubled.initial.at(-1).objectId, 'copy2/cells.0.2');
  assert.equal(doubled.appearance.scene[4].children[0].definition, 'cells');
});
