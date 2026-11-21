import {execFileSync} from 'node:child_process';
import {copyFile, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(process.argv[2] ?? join(root, 'artifacts/packages'));
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const staging = await mkdtemp(join(tmpdir(), 'patch-map-pack-'));
try {
  const entries = Object.values(pkg.exports);
  await build({
    absWorkingDir: root, entryPoints: entries, outdir: join(staging, 'dist'),
    bundle: true, splitting: true, format: 'esm', target: 'es2022',
    packages: 'external', outExtension: {'.js': '.mjs'},
  });
  const exports = Object.fromEntries(Object.entries(pkg.exports).map(([key, path]) =>
    [key, path.replace('./src/', './dist/')]));
  const manifest = {name: pkg.name, version: pkg.version, private: true, type: pkg.type,
    exports, dependencies: pkg.dependencies, engines: pkg.engines};
  await writeFile(join(staging, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
  await copyFile(join(root, '../../LICENSE'), join(staging, 'LICENSE'));
  await mkdir(output, {recursive: true});
  execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', output],
    {cwd: staging, stdio: 'inherit'});
} finally {
  await rm(staging, {recursive: true, force: true});
}
