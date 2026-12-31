import { describe, expect, test } from "bun:test";

// @ts-expect-error - the webview is plain JavaScript with no build step, so it ships no types.
import * as scroll from "../webview/scroll.js";

describe("scroll anchoring", () => {
  test("sticking to the bottom is an intent, not a position", () => {
    // Content growing under a pinned viewport widens the distance without an upward scroll.
    expect(scroll.nextSticky({ distance: 300, scrolledUp: false, sticky: true })).toBe(true);
    // Only a real upward scroll releases the pin.
    expect(scroll.nextSticky({ distance: 300, scrolledUp: true, sticky: true })).toBe(false);
  });

  test("reaching the bottom restores the pin, a stray scroll does not", () => {
    const near = scroll.STICK_THRESHOLD_PX;
    expect(scroll.nextSticky({ distance: near, scrolledUp: true, sticky: false })).toBe(true);
    expect(scroll.nextSticky({ distance: near + 1, scrolledUp: false, sticky: false })).toBe(false);
  });

  test("the floating button waits until the reader is clearly away", () => {
    const away = scroll.SCROLL_BUTTON_THRESHOLD_PX;
    expect(scroll.shouldShowScrollButton(away)).toBe(false);
    expect(scroll.shouldShowScrollButton(away + 1)).toBe(true);
  });
});

