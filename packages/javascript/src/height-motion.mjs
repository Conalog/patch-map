export const heightAnimationMs = 200;
export const minimumGpuHeightDuration = Math.fround(.001);

export function canInterpolateHeightOnGpu(start, duration) {
  // The shader reads both timestamps as Float32. A long-lived clock can round
  // a short interval to zero, even when the JavaScript frame time advances.
  const end = Math.fround(start + duration);
  return Number.isFinite(end) && Math.fround(end - Math.fround(start)) >= minimumGpuHeightDuration;
}

export function gpuHeightProgress(now, start, duration) {
  const start32 = Math.fround(start);
  const elapsed = Math.fround(Math.fround(now) - start32);
  const interval = Math.fround(Math.fround(start + duration) - start32);
  const fraction = Math.max(0, Math.min(1, Math.fround(elapsed / Math.max(interval, minimumGpuHeightDuration))));
  return Math.fround(fraction * Math.fround(2 - fraction));
}

export function heightProgress(now, start, duration) {
  const fraction = Math.max(0, Math.min(1, (now - start) / duration));
  return fraction * (2 - fraction);
}
