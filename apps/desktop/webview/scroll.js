/**
 * Transcript scroll anchoring: sticking to the bottom is an intent, not a position.
 * Content growing under a pinned viewport briefly widens the distance, so only a real
 * upward scroll releases the pin; reaching the bottom always restores it. The same rule
 * Cline's chat conversation uses.
 */

export const STICK_THRESHOLD_PX = 24;
export const SCROLL_BUTTON_THRESHOLD_PX = 120;

/** Next stick state after a scroll event. */
export function nextSticky({ distance, scrolledUp, sticky }) {
  if (distance <= STICK_THRESHOLD_PX) return true;
  if (scrolledUp) return false;
  return sticky;
}

/** Whether the floating "scroll to the latest" button should be showing. */
export function shouldShowScrollButton(distance) {
  return distance > SCROLL_BUTTON_THRESHOLD_PX;
}
