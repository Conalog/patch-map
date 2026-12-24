import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {createReader} from '@conalog/patch-map/headless';
import {convertFixture} from '../tools/fixture-conversion.mjs';

const px = value => ({unit: 'px', value});
const percent = value => ({unit: '%', value});
const image = 'https://example.invalid/sample.svg';
const resources = {colors: {'accent': '#3959af'}, images: {[image]: 'icon.svg'}};

function records() {
  const box = {id: 'base', type: 'background', show: true, source: {type: 'rect', fill: 'white'},
    size: {width: percent(100), height: percent(100)}};
  return [
    {id: 'link', type: 'relations', attrs: {}, links: [{source: 'cells.0.1', target: 'node'}],
      style: {width: 2, cap: 'round', join: 'round', color: '#112233'}},
    {id: 'cells', type: 'grid', attrs: {x: 15, y: 20, angle: 0}, gap: {x: 4, y: 4}, cells: [[null, 1, 1]],
      item: {contentOrientation: 'upright', size: {width: 40, height: 80}, components: [
        box, {id: 'bar', type: 'bar', tint: 'accent', show: false, placement: 'bottom',
          source: {type: 'rect', fill: 'white', radius: 3}, margin: {bottom: 3},
          size: {width: percent(100), height: percent(90)}},
      ]}},
    {id: 'node', type: 'item', attrs: {x: 200, y: 30, angle: 0}, size: {width: 40, height: 40},
      components: [box, {id: 'icon', type: 'icon', source: {src: image},
        size: {width: px(32), height: px(32)}, placement: 'center'}]},
  ];
}

test('conversion preserves identity, source and element order, sizes, and link endpoints', () => {
  const {document, initial} = convertFixture(records(), resources);
  const {structure: parsed} = createReader(document);
  assert.equal(parsed.get('cells.0.0'), undefined);
  assert.equal(parsed.get('cells.0.1').placement.x, 59);
  assert.equal(parsed.get('cells.0.2').placement.x, 103);
  assert.deepEqual(parsed.get('link').links, [{source: 'cells.0.1', target: 'node'}]);
  assert.deepEqual(document.appearance.layoutView.scene.map(entry=>entry.ref), ['link', 'cells', 'node']);
  assert.deepEqual(document.appearance.definitions.cells.elements.map(element => element.id), ['base', 'bar']);
  const bar = document.appearance.definitions.cells.elements[1];
  assert.equal(bar.frame.height, '90%');
  assert.equal(bar.frame.y, -3);
  assert.equal(Object.hasOwn(bar.frame, 'margin'), false);
  assert.equal(bar.frame.anchor, 'bottom');
  assert.equal(bar.fill, '#3959af');
  assert.equal(document.appearance.definitions.node.elements[1].frame.width, 32);
  assert.deepEqual(initial,[]);
  assert.equal(bar.visible,false);
  assert.equal(bar.frame.heightFraction,1);
});

test('unsupported conversion details fail with a source ID and field', () => {
  const source = records();
  assert.throws(() => convertFixture(source, {...resources, images: {}}), /node.components.1.source.src/);
  source[0].links[0].target = 'missing';
  assert.throws(() => convertFixture(source, resources), /link.links.0/);
  source[0].links[0].target = 'node';
  source[2].components[0]={...source[2].components[0],attrs:{angle:30}};
  assert.throws(() => convertFixture(source, resources), /node.components.0.attrs.*rotation/);
});

test('CLI emits only v1 documents, external inputs and a reproducible asset manifest', async () => {
  const directory=await mkdtemp(path.join(tmpdir(),'patchmap-v1-'));
  try {
    const source=records();
    const sampleIds = source.map(row => row.id);
    source.push({...source[2], id:'extra'});
    await writeFile(path.join(directory,'source.json'),JSON.stringify(source));
    await writeFile(path.join(directory,'resources.json'),JSON.stringify({...resources, sampleIds}));
    await writeFile(path.join(directory,'icon.svg'),'<svg xmlns="http://www.w3.org/2000/svg"/>');
    const output=path.join(directory,'out');
    await promisify(execFile)(process.execPath,[fileURLToPath(new URL('../tools/convert-fixture.mjs',import.meta.url)),'--source',path.join(directory,'source.json'),
      '--resources',path.join(directory,'resources.json'),'--out',output]);
    assert.deepEqual((await readdir(output)).sort(),['assets','full-v1-initial.json','full-v1.json','manifest-v1.json','sample-v1-initial.json','sample-v1.json']);
    const document=JSON.parse(await readFile(path.join(output,'full-v1.json'),'utf8'));
    const manifest=JSON.parse(await readFile(path.join(output,'manifest-v1.json'),'utf8'));
    assert.deepEqual(Object.keys(document).sort(), ['appearance', 'structure']);
    assert.equal(Object.hasOwn(document,'initial'),false);
    assert.deepEqual(manifest.palette,resources.colors);
    assert.equal(manifest.assets[0].url,image);
    assert.equal(manifest.assets[0].file,path.join(directory,'icon.svg'));
    assert.match(manifest.assets[0].sha256,/^[a-f0-9]{64}$/);
    assert.equal(await readFile(path.join(output,'assets',manifest.assets[0].asset),'utf8'),'<svg xmlns="http://www.w3.org/2000/svg"/>');
    assert.equal(manifest.full.cells,2);
    const sample=JSON.parse(await readFile(path.join(output,'sample-v1.json'),'utf8'));
    assert.deepEqual(sample.structure.map(row => row.id), ['cells','node','link']);
    assert.ok(document.structure.some(row => row.id === 'extra'));
  } finally { await rm(directory,{recursive:true,force:true}); }
});
