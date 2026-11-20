const operations = new Set(['replace', 'add', 'remove', 'toggle']);
const gestures = new Set(['point', 'box', 'paint']);

// Selection membership is already committed when these independent channels run.
export function deliverNotifications(...channels) {
  const errors = [];
  for (const deliver of channels) {
    try { deliver(); } catch (error) { errors.push(error); }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'SELECTION_NOTIFICATION_ERRORS');
}

// Selection owns logical IDs only. Geometry and submitted-frame filtering belong
// to the pointer caller; hidden but bound IDs remain valid for API selection.
export function createSelectionModel({isSelectableId, invalidate}) {
  if (typeof isSelectableId !== 'function' || typeof invalidate !== 'function') {
    throw new Error('INVALID_SELECTION_OPTIONS');
  }
  let selected = new Set();
  let primary = null;
  let subscriptions = [];
  const notifications = [];
  let dispatching = false;
  let disposed = false;

  function alive() {
    if (disposed) throw new Error('DISPOSED');
  }

  function subscribe(listener, pointerOnly) {
    alive();
    if (typeof listener !== 'function') throw new Error('INVALID_SELECTION_LISTENER');
    let subscription = subscriptions.find(entry => entry.listener === listener && entry.pointerOnly === pointerOnly);
    if (!subscription) {
      subscription = {listener, pointerOnly, active: true};
      subscriptions = [...subscriptions, subscription];
    }
    return () => {
      if (!subscription.active) return false;
      subscription.active = false;
      subscriptions = subscriptions.filter(entry => entry !== subscription);
      return true;
    };
  }

  function dispatch() {
    if (dispatching) return;
    dispatching = true;
    let failures;
    try {
      for (let index = 0; index < notifications.length && !disposed; index++) {
        const {event, recipients} = notifications[index];
        try {
          invalidate(event.added, event.removed);
        } catch (error) {
          (failures ??= []).push(error);
        }
        for (const subscription of recipients) {
          if (disposed) break;
          if (!subscription.active || (subscription.pointerOnly && event.source !== 'pointer')) continue;
          try {
            subscription.listener(event);
          } catch (error) {
            (failures ??= []).push(error);
          }
        }
      }
    } finally {
      notifications.length = 0;
      dispatching = false;
    }
    if (failures?.length === 1) throw failures[0];
    if (failures) throw new AggregateError(failures, 'SELECTION_SUBSCRIPTION_ERRORS');
  }

  function change(ids, operation, gesture, source, afterCommit) {
    alive();
    if (!operations.has(operation)) throw new Error('INVALID_SELECTION_OPERATION');
    if (source === 'pointer' && !gestures.has(gesture)) throw new Error('INVALID_SELECTION_GESTURE');
    if (!Array.isArray(ids)) throw new Error('SELECTION_IDS_ARRAY_REQUIRED');
    const unique = new Set();
    for (const id of ids) {
      if (typeof id !== 'string' || !id.length) throw new Error('INVALID_SELECTION_ID');
      if (unique.has(id)) continue;
      if (!isSelectableId(id)) throw new Error(`INVALID_SELECTION_ID:${id}`);
      unique.add(id);
    }
    const added = [];
    const removed = [];
    if (operation === 'replace') {
      for (const id of unique) if (!selected.has(id)) added.push(id);
      for (const id of selected) if (!unique.has(id)) removed.push(id);
    } else {
      for (const id of unique) {
        const present = selected.has(id);
        if (operation === 'add' && !present) added.push(id);
        if (operation === 'remove' && present) removed.push(id);
        if (operation === 'toggle') (present ? removed : added).push(id);
      }
    }
    // Reordering the same membership is not a selection change.
    if (!added.length && !removed.length) {
      afterCommit?.();
      return false;
    }
    if (operation === 'replace') selected = unique;
    else {
      for (const id of removed) selected.delete(id);
      for (const id of added) selected.add(id);
    }
    const snapshot = Object.freeze([...selected]);
    primary = snapshot.at(-1) ?? null;
    const event = Object.freeze({
      selected: snapshot, added: Object.freeze(added), removed: Object.freeze(removed), source, gesture,
    });
    notifications.push({event, recipients: subscriptions});
    if (afterCommit) deliverNotifications(dispatch, afterCommit);
    else dispatch();
    return true;
  }

  const api = Object.freeze({
    get() { alive(); return [...selected]; },
    set(ids) { return change(ids, 'replace', null, 'api'); },
    add(ids) { return change(ids, 'add', null, 'api'); },
    remove(ids) { return change(ids, 'remove', null, 'api'); },
    toggle(ids) { return change(ids, 'toggle', null, 'api'); },
    clear() { return change([], 'replace', null, 'api'); },
    onChange(listener) { return subscribe(listener, false); },
    onPointerChange(listener) { return subscribe(listener, true); },
  });

  return {
    api,
    has(id) { alive(); return selected.has(id); },
    primary() { alive(); return primary; },
    commit(ids, operation, gesture, afterCommit) { return change(ids, operation, gesture, 'pointer', afterCommit); },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const subscription of subscriptions) subscription.active = false;
      subscriptions = [];
      notifications.length = 0;
      selected.clear();
      primary = null;
      isSelectableId = null;
      invalidate = null;
    },
  };
}
