export function heightProgress(now, start, duration) {
  const fraction = Math.max(0, Math.min(1, (now - start) / duration));
  return fraction * (2 - fraction);
}
