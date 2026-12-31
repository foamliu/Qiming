import { describe, expect, test } from "bun:test";

// @ts-expect-error - the webview is plain JavaScript with no build step, so it ships no types.
import { clampZoom, imageFileName, stepIndex, zoomBy } from "../webview/gallery.js";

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

describe("lightbox zoom and download", () => {
  test("one step keeps panning only while enlarged", () => {
    expect(zoomBy(1, 0.25)).toEqual({ scale: 1.25, panning: true });
    expect(zoomBy(1.25, -0.25)).toEqual({ scale: 1, panning: false });
    // The floor stops at the clamp, and the pan flag follows the clamped value.
    expect(zoomBy(0.5, -0.25)).toEqual({ scale: 0.5, panning: false });
    expect(zoomBy(3, 0.25)).toEqual({ scale: 3, panning: true });
  });

  test("a download name comes from the workspace path, else the alt text", () => {
    expect(imageFileName("/api/file?path=D%3A%5Cwork%5Cshot.png", "ignored")).toBe("shot.png");
    expect(imageFileName("/api/file?path=/tmp/diagram.svg")).toBe("diagram.svg");
    expect(imageFileName("data:image/png;base64,AAAA", "Login screen")).toBe("Login-screen.png");
    expect(imageFileName("data:image/png;base64,AAAA", "already.png")).toBe("already.png");
    expect(imageFileName("", "")).toBe("image.png");
  });
});
