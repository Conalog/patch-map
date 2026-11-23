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
