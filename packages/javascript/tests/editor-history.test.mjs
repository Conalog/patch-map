import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createEditorSession} from '../src/editor.mjs';
import {createEditor} from '../src/three-viewer.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/storage-v1.json', import.meta.url)));
const move = x => ({type: 'move', id: 'inv', x, y: 10});
function session() {
  const editor = createEditorSession(fixture);
  let selected = ['inv'];
  const events = [], changes = [], projections = [];
  editor.bindSelection({get: () => selected.slice(), set: ids => { selected = ids; }});
  editor.onHistoryChange(event => events.push(event));
  editor.onChange(event => changes.push(event));
  editor.projectWith((previous, next, rebuild, rows, geometry) => { projections.push(geometry); });
  return {editor, events, changes, projections, selection: () => selected};
}

test('a dependent command is suppressed on unchanged edits and malformed calls never run', () => {
  const {editor, events, selection} = session();
  const commands = [{execute() { assert.fail(); }, undo() {}}];
  for (const history of [true, false, undefined]) {
    assert.throws(() => createEditor(null, fixture, {history}), /INVALID_HISTORY/);
  }
  assert.equal('replay' in editor, false);
  editor.transaction([move(100)]);
  editor.undo();
  for (const edits of [[], [move(2), {...move(2), ...fixture.structure.find(r => r.id === 'inv').placement}]]) {
    assert.equal(editor.transaction({edits, commands, selectionAfter: []}), false);
  }
  assert.throws(() => editor.transaction({commands, edits: undefined}), /OPERATIONS_REQUIRED/);
  assert.throws(() => editor.transaction({commands: []}), /COMMANDS_REQUIRED/);
  assert.throws(() => editor.transaction({commands: [...commands, {}]}), /INVALID_COMMAND/);
  assert.throws(() => editor.transaction({commands}, {}), /INVALID_OPTIONS/);
  assert.throws(() => editor.transaction([], {commands}), /INVALID_OPTIONS/);
  assert.throws(() => editor.transaction({commands, edits: [{type: 'bad'}]}));
  assert.equal(events.length, 2);
  assert.deepEqual(selection(), ['inv']);
  assert.equal(editor.redo(), true);
});

test('host and selection changes do not publish drawing changes', () => {
  const {editor, events, changes, projections, selection} = session();
  class Command {
    value = 0;
    execute() { this.value = 1; }
    undo() { this.value = 0; }
  }
  const command = new Command();
  const start = editor.stateId;
  editor.transaction({commands: [command]});
  assert.equal(command.value, 1);
  assert.equal(editor.transaction([], {selectionAfter: ['inv']}), false);
  editor.transaction([], {selectionAfter: []});
  assert.deepEqual(selection(), []);
  editor.undo();
  assert.deepEqual(selection(), ['inv']);
  editor.undo();
  assert.equal(command.value, 0);
  editor.redo();
  assert.equal(command.value, 1);
  assert.equal(editor.stateId, start);
  assert.equal(changes.length + projections.length, 0);
  assert.deepEqual(events.map(e => e.origin), ['api', 'api', 'undo', 'undo', 'redo']);
  assert.deepEqual(events.at(-1), {origin: 'redo', merged: false, canUndo: true, canRedo: true});
});

test('failed command compensates in reverse including itself and preserves drawing, selection and redo', () => {
  const {editor, events, selection, changes} = session();
  editor.transaction([move(100)]);
  editor.undo();
  const state = editor.stateId;
  const log = [];
  const commands = [1, 2, 3].map(n => ({
    execute() {
      log.push(n);
      if (n === 2) {
        assert.throws(() => editor.records.get('row', 'inv'), /COMMAND_ACCESS/);
        assert.throws(() => editor.undo(), /REENTRANT/);
        throw new Error('host');
      }
    },
    undo() { log.push(-n); },
  }));
  for (const edits of [[move(12)], [{type:'remove', at:'layer', key:'inv'}],
    [{type:'set', at:'metadata', key:'test', value:1}]]) {
    log.length = 0;
    assert.throws(() => editor.transaction({edits, commands, selectionAfter: []}),
      error => error.commandIndex === 1 && error.cause.message === 'host');
    assert.deepEqual(log, [1,2,-2,-1]);
    assert.deepEqual(editor.export(), fixture);
    assert.deepEqual(selection(), ['inv']);
    assert.equal(editor.stateId, state);
  }
  assert.equal(changes.length, 2);
  assert.equal(events.length, 2);
  assert.equal(editor.redo(), true);
});

test('group replay failure preserves the cursor and compensates every attempted write', () => {
  const {editor, events} = session();
  let value = 0, fail;
  for (const n of [1, 2]) {
    editor.transaction({edits:[move(n)], historyId:'batch', commands:[{
      execute() { value = n; if (fail === n) throw new Error(); },
      undo() { value = n - 1; if (fail === -n) throw new Error(); },
    }]});
  }
  const after = editor.export();
  fail = -1;
  assert.throws(() => editor.undo(), /COMMAND_FAILED/);
  assert.deepEqual(editor.export(), after);
  assert.equal(value, 2);
  assert.equal(events.length, 2);
  fail = 2;
  editor.undo();
  assert.throws(() => editor.redo(), /COMMAND_FAILED/);
  assert.equal(value, 0);
  assert.deepEqual(editor.export(), fixture);
  fail = null;
  assert.equal(editor.redo(), true);
  assert.equal(value, 2);
  assert.deepEqual(editor.export(), after);
});

test('a compacted group uses one geometry replay, keeps both endpoints and seals after traversal', () => {
  const {editor, projections, events} = session();
  const start = editor.stateId;
  for (let x = 1; x <= 300; x++) editor.transaction([move(x)], {historyId:'nudge'});
  const end = editor.stateId;
  const after = editor.export();
  assert.ok(events.slice(1).every(e => e.merged));
  editor.undo();
  assert.equal(editor.stateId, start);
  assert.deepEqual(editor.export(), fixture);
  editor.redo();
  assert.equal(editor.stateId, end);
  assert.deepEqual(editor.export(), after);
  assert.deepEqual(projections.slice(300), [true, true]);
  editor.transaction([move(400)], {historyId:'nudge'});
  assert.equal(events.at(-1).merged, false);
  editor.undo();
  assert.equal(editor.stateId, end);
});

test('uncertain command effects require reload before export or further editing', () => {
  for (const command of [
    {execute() { return Promise.reject(new Error()); }, undo() {}},
    {execute() { throw new Error(); }, undo() { throw new Error(); }},
  ]) {
    const {editor} = session();
    assert.throws(() => editor.transaction({commands:[command]}), /RELOAD_REQUIRED/);
    for (const action of [editor.export, editor.undo, editor.redo, () => editor.transaction([move(10)])]) {
      assert.throws(action, /RELOAD_REQUIRED/);
    }
    editor.dispose();
  }
});

test('host commands survive a group with no net drawing delta, even across a selection change', () => {
  const {editor, selection} = session();
  const start = editor.stateId;
  let local = false;
  editor.transaction({historyId:'group', edits:[move(100)], selectionAfter:[], commands:[{
    execute() { local = true; }, undo() { local = false; },
  }]});
  editor.transaction([{...move(186), y:40}], {historyId:'group'});
  const end = editor.stateId;
  assert.deepEqual(editor.export(), fixture);
  editor.undo();
  assert.equal(local, false);
  assert.equal(editor.stateId, start);
  assert.deepEqual(selection(), ['inv']);
  editor.redo();
  assert.equal(local, true);
  assert.equal(editor.stateId, end);
  assert.deepEqual(selection(), []);
});

test('eviction counts complete groups and success after undo clears the previous branch', () => {
  const {editor} = session();
  for (let i = 0; i < 51; i++) {
    for (let n = 0; n < 2; n++) editor.transaction([move(2*i+n)], {historyId: String(i)});
  }
  for (let i = 0; i < 50; i++) assert.equal(editor.undo(), true);
  assert.equal(editor.records.get('row', 'inv').placement.x, 1);
  assert.equal(editor.undo(), false);
  editor.transaction([], {selectionAfter: []});
  assert.equal(editor.redo(), false);
});

test('selectionBefore is an owned undo snapshot, not a live write or a group boundary', () => {
  const {editor, events, selection} = session();
  const ids = ['free'];
  assert.throws(() => editor.transaction([move(20)], {selectionBefore: ['']}), /INVALID_SELECTION/);
  assert.throws(() => editor.transaction([{type: 'bad'}], {selectionBefore: ids}));
  assert.equal(events.length, 0);
  assert.deepEqual(selection(), ['inv']);
  editor.transaction([move(20)], {selectionBefore: ids, historyId: 'text'});
  ids.length = 0;
  assert.deepEqual(selection(), ['inv']);
  editor.transaction([], {selectionAfter: [], historyId: 'text'});
  assert.equal(editor.undo(), true);
  assert.deepEqual(selection(), ['free']);
  assert.equal(editor.undo(), false);
  assert.equal(editor.redo(), true);
  assert.deepEqual(selection(), []);
});
