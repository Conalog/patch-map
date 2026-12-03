self.onmessage = ({data: {seed, count, periodMs, partialRatio, fullTick, scoreMs, startAt}}) => {
  let state = seed >>> 0;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  }
  const order = Array.from({length: count}, (_, index) => index);
  for (let index = count - 1; index > 0; index--) {
    const other = random() % (index + 1);
    [order[index], order[other]] = [order[other], order[index]];
  }

  const last = new Uint16Array(count).fill(500);
  const total = Math.ceil(scoreMs / periodMs);
  const partial = Math.ceil(count * partialRatio);
  let tick = 0;
  function schedule() {
    const scheduled = startAt + tick * periodMs;
    setTimeout(() => {
      const n = tick + 1 === fullTick ? count : partial;
      const updates = new Uint32Array(n * 2);
      for (let offset = 0; offset < n; offset++) {
        const index = order[(tick * partial + offset) % count];
        let value = (random() >>> 8) % 1001;
        if (value === last[index]) value = (value + 1) % 1001;
        last[index] = value;
        updates[offset * 2] = index;
        updates[offset * 2 + 1] = value;
      }
      self.postMessage({scheduled, updates}, [updates.buffer]);
      if (++tick < total) schedule();
      else self.postMessage({done: true});
    }, Math.max(0, scheduled - performance.timeOrigin - performance.now()));
  }
  schedule();
};
