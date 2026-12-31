import { describe, expect, test } from "bun:test";

// @ts-expect-error - the webview is plain JavaScript with no build step, so it ships no types.
import { stepIndex } from "../webview/gallery.js";

describe("lightbox stepping", () => {
  test("wraps at both ends", () => {
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(1, 1, 3)).toBe(2);
  });

  test("stays at zero with no images", () => {
    expect(stepIndex(4, 1, 0)).toBe(0);
  });
});
