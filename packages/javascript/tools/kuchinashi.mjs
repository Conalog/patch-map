import {createHash} from 'node:crypto';
import {copyFile, mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {convertKuchinashiV1} from './kuchinashi-v1.mjs';

export {convertKuchinashiV1} from './kuchinashi-v1.mjs';

const sampleIds = ['HXuYYJMgaZG2xy9', 'ib4yQzD9I1HYrVN', 'C29ZwIFD7KB7VO9'];

export function representative(records) {
  return records.filter(record => sampleIds.includes(record.id));
}

async function main([sourceFlag, sourcePath, resourceFlag, resourcePath, outFlag, output, ...extra]) {
  if (sourceFlag !== '--source' || resourceFlag !== '--resources' || outFlag !== '--out' || !output || extra.length) {
    throw new Error('Usage: node tools/kuchinashi.mjs --source FILE --resources FILE --out DIRECTORY');
  }
  const input = await readFile(sourcePath);
  const records = JSON.parse(input);
  const resources = JSON.parse(await readFile(resourcePath, 'utf8'));
  if (representative(records).length !== sampleIds.length) throw new Error('Representative records are missing');
  const outputAssets = path.join(output, 'assets');
  const assetPrefix = `/${path.relative(process.cwd(), outputAssets).split(path.sep).join('/')}/`;
  const fullV1 = convertKuchinashiV1(records, resources, {assetPrefix});
  const sampleV1 = convertKuchinashiV1(records, resources, {only: sampleIds, assetPrefix});
  const assets = [];
  for (const [url, asset] of fullV1.resources) {
    const file = path.resolve(path.dirname(resourcePath), resources.images[url]);
    const bytes = await readFile(file);
    if (!/<svg[\s>]/i.test(bytes.toString('utf8'))) throw new Error(`Invalid SVG for ${asset}`);
    assets.push({url, file, asset, sha256: createHash('sha256').update(bytes).digest('hex')});
    for (const result of [fullV1, sampleV1]) {
      const key = result.resources.get(url);
      if (key) result.document.appearance.assets[key].source = assetPrefix + asset;
    }
  }
  await mkdir(outputAssets, {recursive: true});
  for (const {file, asset} of assets) await copyFile(file, path.join(outputAssets, asset));
  const manifestV1 = {
    source: path.resolve(sourcePath), sha256: createHash('sha256').update(input).digest('hex'),
    palette: resources.colors, assets, full: fullV1.inventory, sample: sampleV1.inventory,
    losses: {full: fullV1.losses, sample: sampleV1.losses},
  };
  for (const [name, data] of [['full-v1', fullV1.document], ['sample-v1', sampleV1.document], ['manifest-v1', manifestV1],
    ['full-v1-initial', fullV1.initial], ['sample-v1-initial', sampleV1.initial]]) {
    await writeFile(path.join(output, `${name}.json`), JSON.stringify(data));
  }
  console.log(JSON.stringify({source: manifestV1.sha256, ...fullV1.inventory,
    assets: assets.length, samplePanels: sampleV1.inventory.panels, sampleLinks: sampleV1.inventory.links}));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
