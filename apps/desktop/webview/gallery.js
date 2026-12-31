/** Index math for stepping through a list of images, wrapping at both ends. */
export function stepIndex(index, delta, count) {
  if (!count || count < 1) return 0;
  return (((index + delta) % count) + count) % count;
}
