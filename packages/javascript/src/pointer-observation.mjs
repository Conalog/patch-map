function snapshot(sample) {
  if (!sample || (sample.objectId !== null && (typeof sample.objectId !== 'string' || !sample.objectId.length)) ||
      !Number.isFinite(sample.screen?.x) || !Number.isFinite(sample.screen?.y) ||
      !Number.isFinite(sample.world?.x) || !Number.isFinite(sample.world?.y) ||
      !Number.isInteger(sample.pointerId) || typeof sample.pointerType !== 'string' ||
      !['ctrl', 'meta', 'shift', 'alt'].every(key => typeof sample.modifiers?.[key] === 'boolean')) {
    throw new Error('INVALID_POINTER_SAMPLE');
  }
  return Object.freeze({
    objectId: sample.objectId,
    screen: Object.freeze({x: sample.screen.x, y: sample.screen.y}),
    world: Object.freeze({x: sample.world.x, y: sample.world.y}),
    pointerId: sample.pointerId, pointerType: sample.pointerType,
    modifiers: Object.freeze({ctrl: sample.modifiers.ctrl, meta: sample.modifiers.meta,
      shift: sample.modifiers.shift, alt: sample.modifiers.alt}),
  });
}

function same(a, b) {
  return a?.objectId === b.objectId && a.screen.x === b.screen.x && a.screen.y === b.screen.y &&
    a.world.x === b.world.x && a.world.y === b.world.y &&
    a.pointerId === b.pointerId && a.pointerType === b.pointerType &&
    a.modifiers.ctrl === b.modifiers.ctrl && a.modifiers.meta === b.modifiers.meta &&
    a.modifiers.shift === b.modifiers.shift && a.modifiers.alt === b.modifiers.alt;
}

// Observational state only: the viewer owns hit testing, input listeners and UI.
export function createPointerObservation() {
  let hoverSubscriptions = [], tooltipSubscriptions = [], gestureSubscriptions = [];
  let hovered = null, tooltip = null, pinned = false;
  let disposed = false, dispatching = false;
  const notifications = [];

  function alive() {
    if (disposed) throw new Error('DISPOSED');
  }

  function subscribe(listener, channel) {
    alive();
    if (typeof listener !== 'function') throw new Error('INVALID_POINTER_LISTENER');
    const current = channel === 'hover' ? hoverSubscriptions
      : channel === 'tooltip' ? tooltipSubscriptions : gestureSubscriptions;
    let subscription = current.find(entry => entry.listener === listener);
    if (!subscription) {
      subscription = {listener, active: true};
      if (channel === 'hover') hoverSubscriptions = [...current, subscription];
      else if (channel === 'tooltip') tooltipSubscriptions = [...current, subscription];
      else gestureSubscriptions = [...current, subscription];
    }
    return () => {
      if (!subscription.active) return false;
      subscription.active = false;
      if (channel === 'hover') {
        hoverSubscriptions = hoverSubscriptions.filter(entry => entry !== subscription);
        if (!hoverSubscriptions.length) hovered = null;
      } else if (channel === 'tooltip') {
        tooltipSubscriptions = tooltipSubscriptions.filter(entry => entry !== subscription);
        if (!tooltipSubscriptions.length) { tooltip = null; pinned = false; }
      } else gestureSubscriptions = gestureSubscriptions.filter(entry => entry !== subscription);
      return true;
    };
  }

  function emit(sample, phase, channel, isPinned = false) {
    const event = Object.freeze({...sample, phase, ...(channel === 'tooltip' ? {pinned: isPinned} : {})});
    notifications.push({event, recipients: channel === 'hover' ? hoverSubscriptions : tooltipSubscriptions});
  }

  function dispatch() {
    if (dispatching) return;
    dispatching = true;
    let failures;
    try {
      for (let index = 0; index < notifications.length && !disposed; index++) {
        const {event, recipients} = notifications[index];
        for (const subscription of recipients) {
          if (disposed) break;
          if (!subscription.active) continue;
          const {listener} = subscription;
          try { listener(event); }
          catch (error) { (failures ??= []).push(error); }
        }
      }
    } finally {
      notifications.length = 0;
      dispatching = false;
    }
    if (failures?.length === 1) throw failures[0];
    if (failures) throw new AggregateError(failures, 'POINTER_SUBSCRIPTION_ERRORS');
  }

  function updateTooltip(sample) {
    if (!tooltipSubscriptions.length) return;
    const wasPinned = pinned;
    pinned = false;
    if (sample.objectId === null) {
      if (tooltip) emit(tooltip, 'hide', 'tooltip');
      tooltip = null;
    } else {
      if (!same(tooltip, sample) || wasPinned) {
        emit(sample, !tooltip || tooltip.objectId !== sample.objectId || wasPinned ? 'show' : 'move', 'tooltip');
      }
      tooltip = sample;
    }
  }

  return {
    api: Object.freeze({
      onGesture(listener) { return subscribe(listener, 'gesture'); },
      onHover(listener) { return subscribe(listener, 'hover'); },
      onTooltip(listener) { return subscribe(listener, 'tooltip'); },
    }),
    hasGestureSubscribers() { return !!gestureSubscriptions.length; },
    gesture(event) {
      alive();
      notifications.push({event, recipients: gestureSubscriptions});
      dispatch();
    },
    hasSubscribers() { alive(); return !!(hoverSubscriptions.length || tooltipSubscriptions.length); },
    move(sample) {
      alive();
      if (!hoverSubscriptions.length && (!tooltipSubscriptions.length || pinned)) return;
      const current = snapshot(sample);
      if (hoverSubscriptions.length) {
        if (hovered && hovered.objectId !== current.objectId) emit(hovered, 'leave', 'hover');
        if (current.objectId !== null && !same(hovered, current)) {
          emit(current, hovered?.objectId === current.objectId ? 'move' : 'hover', 'hover');
        }
        hovered = current.objectId === null ? null : current;
      }
      if (!pinned) updateTooltip(current);
      dispatch();
    },
    leave(pointerId) {
      alive();
      if (hovered && (pointerId === undefined || hovered.pointerId === pointerId)) {
        emit(hovered, 'leave', 'hover');
        hovered = null;
      }
      if (!pinned && tooltip && (pointerId === undefined || tooltip.pointerId === pointerId)) {
        emit(tooltip, 'hide', 'tooltip');
        tooltip = null;
      }
      dispatch();
    },
    pin(sample) {
      alive();
      if (!tooltipSubscriptions.length) return false;
      const current = snapshot(sample);
      if (current.objectId === null) return false;
      if (!pinned || !same(tooltip, current)) emit(current, 'pin', 'tooltip', true);
      tooltip = current;
      pinned = true;
      dispatch();
      return true;
    },
    point(sample) {
      alive();
      if (!tooltipSubscriptions.length) return;
      updateTooltip(snapshot(sample));
      dispatch();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const subscription of [...hoverSubscriptions, ...tooltipSubscriptions, ...gestureSubscriptions]) subscription.active = false;
      hoverSubscriptions = []; tooltipSubscriptions = []; gestureSubscriptions = [];
      hovered = null; tooltip = null; pinned = false;
      notifications.length = 0;
    },
  };
}
