import { describe, expect, test } from "bun:test";

// @ts-expect-error - the webview is plain JavaScript with no build step, so it ships no types.
import { clampZoom, stepIndex } from "../webview/gallery.js";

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

describe("diagram zoom", () => {
  test("clamps the factor and rounds to whole percent", () => {
    expect(clampZoom(1.25)).toBe(1.25);
    expect(clampZoom(9)).toBe(3);
    expect(clampZoom(0.1)).toBe(0.5);
    expect(clampZoom(1.333333)).toBe(1.33);
    expect(clampZoom(Number.NaN)).toBe(1);
  });
});
