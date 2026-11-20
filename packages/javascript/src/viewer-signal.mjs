/**
 * @typedef {{center: [number, number], zoom: number, rotation: number}} CameraState
 * @typedef {Readonly<{x: number, y: number}>} Point
 * @typedef {Readonly<{ctrl: boolean, meta: boolean, shift: boolean, alt: boolean}>} Modifiers
 * @typedef {Readonly<{objectId: string | null, screen: Point, world: Point,
 *   pointerId: number, pointerType: string, modifiers: Modifiers}>} PointerSample
 * @typedef {'replace'|'add'|'remove'|'toggle'} SelectionOperation
 * @typedef {{
 *   click: Readonly<{objectId: string | null}>,
 *   selectionchange: Readonly<{selected: readonly string[], added: readonly string[], removed: readonly string[],
 *     source: 'api'|'pointer', gesture: 'point'|'box'|'paint'|null}>,
 *   objectschange: Readonly<{revision: number, ids: readonly string[]}>,
 *   gesture: PointerSample & Readonly<{gesture: 'box'|'paint', phase: 'start'|'update'|'end'|'cancel',
 *     ids: readonly string[], operation: SelectionOperation}>,
 *   hover: PointerSample & Readonly<{phase: 'hover'|'move'|'leave'}>,
 *   tooltip: PointerSample & Readonly<{phase: 'show'|'move'|'hide'|'pin', pinned: boolean}>,
 *   camerasettled: {camera: CameraState, screenBounds: [number, number, number, number]},
 *   error: Error
 * }} ViewerEvents
 */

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
