import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { inventoryLegacyPublicApi, inventoryPublicApi } from './inventory.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('current inventory follows typed package exports and includes viewer and headless members', () => {
  const inventory = inventoryPublicApi(root);
  const ids = new Set(inventory.map(entry => entry.id));
  for (const id of ['api.root.createViewer', 'api.root.Viewer.objects', 'api.root.ViewerCamera.fit',
    'api.headless.createStructure', 'api.headless.StructureQueries.serialMembersOf', 'api.convert.convertBlueprint']) {
    assert.ok(ids.has(id), id);
  }
  assert.equal(ids.size, inventory.length);
  assert.ok(inventory.every(entry => entry.source.startsWith('packages/javascript/types/')));
  assert.ok(inventory.every(entry => !JSON.stringify(entry).includes(root)));
  const command = execFileSync(process.execPath, ['verification/conformance/inventory.mjs'], {cwd: root, encoding: 'utf8'});
  assert.deepEqual(JSON.parse(command), inventory);
  assert.throws(() => inventoryLegacyPublicApi(root), /Legacy Pixi inventory requires a source checkout/);
  assert.throws(() => execFileSync(process.execPath, ['verification/conformance/inventory.mjs', '--write'],
    {cwd: root, stdio: 'pipe'}), /--write requires --legacy-root/);
});

test('legacy inventory keeps its original IDs and checks the explicitly selected source checkout', async (t) => {
  const directory = await mkdtemp(resolve(tmpdir(), 'patch-map-api-inventory-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  await mkdir(resolve(directory, 'packages/javascript/src'), {recursive: true});
  await mkdir(resolve(directory, 'conformance'), {recursive: true});
  await writeFile(resolve(directory, 'packages/javascript/tsconfig.json'), '{"compilerOptions":{"strict":true}}');
  await writeFile(resolve(directory, 'packages/javascript/src/index.ts'),
    'export interface Base { id: string }\nexport interface Entity extends Base { name?: string }\n');
  const inventory = inventoryLegacyPublicApi(directory);
  assert.deepEqual(inventory.map(entry => entry.id), ['api.Base', 'api.Base.id', 'api.Entity', 'api.Entity.id', 'api.Entity.name']);
  assert.equal(inventory.find(entry => entry.id === 'api.Entity.name').optional, true);
  await writeFile(resolve(directory, 'conformance/public-api.json'), JSON.stringify(inventory));
  const script = resolve(root, 'verification/conformance/inventory.mjs');
  const command = execFileSync(process.execPath, [script, '--legacy-root', directory], {cwd: root, encoding: 'utf8'});
  assert.match(command, /Legacy Pixi API inventory verified: 5 entries/);
  await writeFile(resolve(directory, 'packages/javascript/src/index.ts'), 'export interface Base { changed: number }\n');
  assert.throws(() => execFileSync(process.execPath, [script, '--legacy-root', directory], {cwd: root, stdio: 'pipe'}),
    /Public API inventory drift/);
});
