const historyLimit = 50;

export function validateCommands(commands) {
  if (!Array.isArray(commands) || !commands.length) throw new TypeError('EDITOR_COMMANDS_REQUIRED');
  return Array.from(commands, command => {
    for (const method of ['execute', 'undo']) {
      const fn = command?.[method];
      if (typeof fn !== 'function' || fn.constructor?.name === 'AsyncFunction') {
        throw new TypeError('EDITOR_INVALID_COMMAND');
      }
    }
    return command;
  });
}

// Only reversible, synchronous assignments to private host state are allowed.
// The throwing command may already have changed its target.
export function runCommands(commands, direction, invalidate) {
  const undo = direction === 'undo';
  const step = undo ? -1 : 1;
  const first = undo ? commands.length - 1 : 0;
  let index = first;
  function invoke(reverse) {
    const result = reverse ? commands[index].undo() : commands[index].execute();
    if (typeof result?.then === 'function') {
      invalidate();
      Promise.resolve(result).catch(() => {});
      throw new TypeError('EDITOR_ASYNC_COMMAND');
    }
    if (result !== undefined) throw new TypeError('EDITOR_INVALID_COMMAND_RESULT');
  }
  try {
    for (; index >= 0 && index < commands.length; index += step) invoke(undo);
  } catch (cause) {
    const commandIndex = index;
    const failures = [];
    for (; index !== first - step; index -= step) {
      try { invoke(!undo); } catch (error) { failures.push(error); invalidate(); }
    }
    throw Object.assign(new Error('EDITOR_COMMAND_FAILED', {cause}), {direction, commandIndex, failures});
  }
}

export function sameSelection(a, b) {
  return a === b || (a?.length === b?.length && a.every((id, index) => id === b[index]));
}

function compatible(a, b) {
  if (!a || !b || a.rows.size !== b.rows.size) return false;
  for (const id of a.rows.keys()) if (!b.rows.has(id)) return false;
  return true;
}

export function createHistory() {
  const past = [];
  const future = [];
  let open;
  return {
    clear() {
      past.length = future.length = 0;
      open = undefined;
    },
    seal() { open = undefined; },
    flags() { return {canUndo: past.length > 0, canRedo: future.length > 0}; },
    peek(undo) { return (undo ? past : future).at(-1); },
    advance(undo) {
      open = undefined;
      if (undo) future.push(past.pop());
      else past.push(future.pop());
    },
    record(historyId, before, after, selected, final, result, commands) {
      const merged = historyId !== undefined && open === historyId;
      const entry = merged ? past.at(-1) : {before, selected, steps: [], commands: []};
      const last = entry.steps.at(-1);
      const geometry = result?.geometry;
      const pure = geometry && !commands && sameSelection(selected, final);
      if (pure && entry.compactable && sameSelection(entry.final, selected) && compatible(last.geometry, geometry)) {
        last.geometry.rows = geometry.rows;
      } else if (result) {
        entry.steps.push({geometry, journal: result.journal});
      }
      entry.compactable = Boolean(pure);
      if (commands) for (const command of commands) entry.commands.push(command);
      entry.after = after;
      entry.final = final;
      if (!merged) past.push(entry);
      if (past.length > historyLimit) past.shift();
      future.length = 0;
      open = historyId;
      return merged;
    },
  };
}

export function replayRecords(draft, steps, undo) {
  if (steps.length === 1 && steps[0].geometry) {
    const {rows, previous} = steps[0].geometry;
    return undo ? {rows: previous, previous: rows} : {rows, previous};
  }
  for (let n = 0; n < steps.length; n++) {
    const {geometry, journal} = steps[undo ? steps.length - n - 1 : n];
    if (geometry) {
      for (const [id, row] of undo ? geometry.previous : geometry.rows) draft.set('row', id, row);
    } else if (undo) {
      for (let i = journal.length - 1; i >= 0; i--) draft.replay(journal[i].backward);
    } else for (const item of journal) draft.replay(item.forward);
  }
}
