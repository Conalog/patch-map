// Subscribers added during delivery start with the next event. Unsubscribing
// takes effect immediately, even from another listener on this signal.
export function createViewerSignal() {
  let entries = [];
  return {
    get observed() { return entries.length > 0; },
    subscribe(listener) {
      let entry = entries.find(item => item.listener === listener);
      if (!entry) {
        entry = {listener, active: true};
        entries = [...entries, entry];
      }
      return () => {
        if (!entry.active) return false;
        entry.active = false;
        entries = entries.filter(item => item !== entry);
        return true;
      };
    },
    emit(event) {
      let failures;
      for (const entry of entries) {
        if (!entry.active) continue;
        const {listener} = entry;
        try { listener(event); } catch (error) { (failures ??= []).push(error); }
      }
      if (failures?.length === 1) throw failures[0];
      if (failures) throw new AggregateError(failures, 'VIEWER_EVENT_ERRORS');
    },
    clear() {
      for (const entry of entries) entry.active = false;
      entries = [];
    },
  };
}

// Keep public observer failures outside the SDK commands that publish events.
export function createViewerListenerBoundary() {
  const failures = createViewerSignal();
  const wrappers = new WeakMap();

  function report(event, error) {
    if (event !== 'listenererror' && failures.observed) {
      failures.emit(Object.freeze({event, error}));
      return;
    }
    try { console.error(`PatchMap viewer listener failed: ${event}`, error); } catch { /* Reporting is best effort. */ }
  }

  return {
    subscribe: failures.subscribe,
    clear: failures.clear,
    wrap(event, listener) {
      let byEvent = wrappers.get(listener);
      if (!byEvent) wrappers.set(listener, byEvent = new Map());
      if (!byEvent.has(event)) byEvent.set(event, value => {
        try {
          const result = listener(value);
          if (typeof result?.then === 'function') Promise.resolve(result).catch(error => report(event, error));
        } catch (error) { report(event, error); }
      });
      return byEvent.get(event);
    },
  };
}
