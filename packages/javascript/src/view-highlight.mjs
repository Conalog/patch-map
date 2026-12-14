// Membership is logical and local to one view. Publish only the last request
// when its frame is drawn, so superseded sets never touch the render batches.
export function createViewHighlight({request, setTarget, setDimMultiplier}) {
  const inactive = {ids: new Set(), multiplier: 1};
  let submitted = inactive;
  let desired = inactive;
  let disposed = false;

  function replace(ids, multiplier) {
    if (desired.multiplier === multiplier && desired.ids.size === ids.size &&
        ids.isSubsetOf(desired.ids)) return;
    desired = ids.size ? {ids, multiplier} : inactive;
    request();
  }

  function set(ids, options) {
    if (disposed) throw new Error('DISPOSED');
    if (!Array.isArray(ids)) throw new Error('HIGHLIGHT_IDS_ARRAY_REQUIRED');
    const multiplier = options?.dimMultiplier;
    if ((ids.length || multiplier !== undefined) &&
        (!Number.isFinite(multiplier) || multiplier < 0 || multiplier > 1)) {
      throw new Error('INVALID_DIM_MULTIPLIER');
    }
    const unique = new Set();
    for (const id of ids) {
      if (typeof id !== 'string' || !id.length) throw new Error('INVALID_HIGHLIGHT_ID');
      unique.add(id);
    }
    replace(unique, unique.size ? multiplier : 1);
  }

  function clear() {
    if (disposed) throw new Error('DISPOSED');
    replace(inactive.ids, 1);
  }

  return {
    api: Object.freeze({set, clear}),
    get active() { return desired !== inactive || submitted !== inactive; },
    resetProjection() { submitted = inactive; },
    apply() {
      if (desired === submitted) return;
      for (const id of submitted.ids) if (!desired.ids.has(id)) setTarget(id, false);
      for (const id of desired.ids) if (!submitted.ids.has(id)) setTarget(id, true);
      setDimMultiplier(desired.multiplier);
      submitted = desired;
    },
    dispose() {
      submitted = desired = inactive;
      disposed = true;
    },
  };
}
