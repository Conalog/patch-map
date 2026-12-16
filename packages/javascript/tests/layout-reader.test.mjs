import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createEditorSession} from '../src/editor.mjs';

test('detached layout queries match committed queries and isolate both sides', async () => {
  const {createLayoutReader} = await import('../src/index.mjs');
  const input = JSON.parse(readFileSync(new URL('./fixtures/storage-v1.json', import.meta.url), 'utf8'));
  const reader = createLayoutReader(input);
  const editor = createEditorSession(input);
  const cell = 'roof.0.0';
  const expected = editor.appearance.get(cell);
  assert.deepEqual(reader.appearance.get(cell), expected);
  reader.appearance.get(cell).elements.length = 0;
  input.structure[0].placement.x = -1;
  assert.deepEqual(reader.appearance.get(cell), expected);
  assert.equal(reader.structure.get('roof').placement.x, 18);
  assert.equal(reader.appearance.get('missing'), undefined);
  editor.dispose();
});
