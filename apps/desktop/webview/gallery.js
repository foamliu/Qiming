/** Index math for stepping through a list of images, wrapping at both ends. */
export function stepIndex(index, delta, count) {
  if (!count || count < 1) return 0;
  return (((index + delta) % count) + count) % count;
}

/** Clamp a zoom factor to a usable range and round it to whole percent. */
export function clampZoom(scale, min = 0.5, max = 3) {
  const value = Number.isFinite(scale) ? scale : 1;
  return Math.min(max, Math.max(min, Math.round(value * 100) / 100));
}
