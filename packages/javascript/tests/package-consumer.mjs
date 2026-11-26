import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cp, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const root = fileURLToPath(new URL('../', import.meta.url));
const tsc = join(root, 'node_modules/typescript/bin/tsc');
const browserUrl = 'https://patchmap-consumer.test';

function run(file, args, cwd) {
  execFileSync(file, args, {cwd, stdio: 'inherit'});
}

test('installed tarball resolves declarations and runs in Node and Chromium', async t => {
  const consumer = await mkdtemp(join(tmpdir(), 'patch-map-consumer-'));
  t.after(() => rm(consumer, {recursive: true, force: true}));
  const packer = join(root, 'tools/pack-local.mjs');
  run(process.execPath, [packer, consumer], root);
  const archives = (await readdir(consumer)).filter(name => name.endsWith('.tgz'));
  assert.equal(archives.length, 1);

  await writeFile(join(consumer, 'package.json'), JSON.stringify({
    name: 'patch-map-consumer', private: true, type: 'module',
  }));
  run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline',
    join(consumer, archives[0])], consumer);
  await cp(join(root, 'tests/package-consumer'), consumer, {recursive: true});

  const installed = join(consumer, 'node_modules/@conalog/patch-map');
  assert.deepEqual((await readdir(installed)).sort(), ['FiraCode-OFL.txt', 'LICENSE', 'dist', 'package.json', 'types']);
  const fontSource = new URL('../../../shared/assets/fonts/', import.meta.url);
  assert.deepEqual(await readFile(join(installed, 'FiraCode-OFL.txt')), await readFile(new URL('LICENSE.txt', fontSource)));
  const manifest = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest.exports).sort(), ['.', './convert', './diagnostics', './headless']);
  assert.equal(manifest.private, true);
  assert.equal(manifest.devDependencies, undefined);

  await t.test('strict NodeNext consumer without DOM types', () => {
    run(process.execPath, [tsc, '--strict', '--module', 'NodeNext', '--lib', 'ES2022',
      '--outDir', 'out', 'node.mts'], consumer);
    run(process.execPath, ['out/node.mjs'], consumer);
  });

  await t.test('strict browser consumer and WebGL2 viewer from installed package', async () => {
    run(process.execPath, [tsc, '--strict', '--noEmit', '--module', 'ESNext',
      '--moduleResolution', 'Bundler', '--target', 'ES2022', '--lib', 'ES2022,DOM', 'browser.ts', 'invalid.ts'], consumer);
    const {outputFiles: [bundle]} = await build({
      absWorkingDir: consumer, entryPoints: ['browser.ts'], platform: 'browser',
      format: 'esm', target: 'es2022', bundle: true, write: false,
    });
    const browser = await chromium.launch({channel: 'chrome', headless: true,
      args: ['--use-gl=angle', ...(process.platform === 'darwin'
        ? ['--use-angle=metal']
        : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])]});
    try {
      const page = await browser.newPage();
      await page.addInitScript(() => {
        const imageSources = [];
        window.patchMapImageSources = imageSources;
        const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
        Object.defineProperty(HTMLImageElement.prototype, 'src', {
          ...src, set(value) { imageSources.push(value); src.set.call(this, value); },
        });
        const NativeFontFace = window.FontFace;
        window.FontFace = class extends NativeFontFace {
          constructor(family, source, descriptors) {
            super(family, source, descriptors);
            if (family === 'PatchMap Fira Code') window.patchMapFontBytes = source;
          }
        };
      });
      const requests = [];
      page.on('request', request => requests.push(request.url()));
      await page.route(browserUrl + '/', route => route.fulfill({contentType: 'text/html', body:
        '<!doctype html><div id="map" style="width:320px;height:200px"></div><script type="module" src="/app.js"></script>'}));
      await page.route(browserUrl + '/app.js', route => route.fulfill({contentType: 'text/javascript', body: bundle.text}));
      const result = Promise.race([
        page.waitForSelector('#map[data-result="passed"]'),
        page.waitForEvent('pageerror').then(error => { throw error; }),
      ]);
      await Promise.all([page.goto(browserUrl), result]);
      const builtins = ['device', 'loading', 'object', 'warning', 'wifi', 'cloud-alert', 'inverter-frame'];
      await page.waitForFunction(count => new Set(window.patchMapImageSources).size >= count, builtins.length);
      const imageDigests = await page.evaluate(async () => {
        const sources = [...new Set(window.patchMapImageSources)];
        return Promise.all(sources.map(async source => {
          if (!source.startsWith('data:image/svg+xml')) throw new Error(`Unexpected image source: ${source}`);
          const bytes = await (await fetch(source)).arrayBuffer();
          const hash = await crypto.subtle.digest('SHA-256', bytes);
          return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
        }));
      });
      const iconSource = new URL('../../../shared/assets/icons/', import.meta.url);
      const expectedIcons = await Promise.all(builtins.map(async name =>
        createHash('sha256').update(await readFile(new URL(`${name}.svg`, iconSource))).digest('hex')));
      assert.deepEqual(imageDigests.sort(), expectedIcons.sort());
      assert.deepEqual(requests.filter(url => /\/icons\/|\/shared\/.*\.svg(?:[?#]|$)/.test(url)), []);
      const digest = await page.evaluate(async () => {
        const hash = await crypto.subtle.digest('SHA-256', window.patchMapFontBytes);
        return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
      });
      assert.equal(digest, createHash('sha256').update(await readFile(new URL('FiraCode-VF.woff2', fontSource))).digest('hex'));
    } finally {
      await browser.close();
    }
  });
});
