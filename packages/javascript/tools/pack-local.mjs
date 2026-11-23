import {execFileSync} from 'node:child_process';
import {copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {builtinImageAlias, builtinImageNames} from '../src/builtin-images.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const fontDirectory = join(root, '../../shared/assets/fonts');
const iconDirectory = join(root, '../../shared/assets/icons');
const output = resolve(process.argv[2] ?? join(root, 'artifacts/packages'));
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const staging = await mkdtemp(join(tmpdir(), 'patch-map-pack-'));
try {
  const entries = Object.values(pkg.exports).map(entry => typeof entry === 'string' ? entry : entry.default);
  await build({
    absWorkingDir: root, entryPoints: entries, outdir: join(staging, 'dist'),
    bundle: true, splitting: true, format: 'esm', target: 'es2022',
    packages: 'external', outExtension: {'.js': '.mjs'},
    loader: {'.woff2': 'binary'},
    plugins: [{
      name: 'pack-builtin-assets',
      setup(build) {
        // Binary payloads remain reachable when consumer tools relocate the module.
        build.onLoad({filter: /default-font-source\.mjs$/}, () => ({
          contents: `import bytes from ${JSON.stringify(join(fontDirectory, 'FiraCode-VF.woff2'))};
            export function loadFontBytes() { return bytes; }`,
          resolveDir: root,
        }));
        build.onLoad({filter: /builtin-image-source\.mjs$/}, async () => {
          const sources = await Promise.all(builtinImageNames.map(async name => {
            const bytes = await readFile(join(iconDirectory, name + '.svg'), 'base64');
            return [builtinImageAlias(name), `data:image/svg+xml;base64,${bytes}`];
          }));
          return {contents: `const sources = ${JSON.stringify(Object.fromEntries(sources))};
            export function builtinImageSource(reference) {
              return Object.hasOwn(sources, reference) ? sources[reference] : undefined;
            }`};
        });
      },
    }],
  });
  const bundlePath = path => path.replace('./src/', './dist/');
  const exports = Object.fromEntries(Object.entries(pkg.exports).map(([key, entry]) =>
    [key, typeof entry === 'string' ? bundlePath(entry) : {...entry, default: bundlePath(entry.default)}]));
  const manifest = {name: pkg.name, version: pkg.version, private: true, type: pkg.type,
    exports, dependencies: pkg.dependencies, engines: pkg.engines};
  await writeFile(join(staging, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
  await cp(join(root, 'types'), join(staging, 'types'), {recursive: true});
  await copyFile(join(root, '../../LICENSE'), join(staging, 'LICENSE'));
  await copyFile(join(fontDirectory, 'LICENSE.txt'), join(staging, 'FiraCode-OFL.txt'));
  await mkdir(output, {recursive: true});
  execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', output],
    {cwd: staging, stdio: 'inherit'});
} finally {
  await rm(staging, {recursive: true, force: true});
}
