import { describe, expect, test } from "bun:test";

// @ts-expect-error - the webview is plain JavaScript with no build step, so it ships no types.
import * as usage from "../webview/usage.js";

describe("context usage", () => {
  test("reports nothing when no usable window is configured", () => {
    expect(usage.contextUsage(120, null)).toBeNull();
    expect(usage.contextUsage(120, undefined)).toBeNull();
    expect(usage.contextUsage(120, 0)).toBeNull();
    expect(usage.contextUsage(120, -1)).toBeNull();
  });

  test("computes the ratio, percent and tone", () => {
    expect(usage.contextUsage(1000, 100000)).toMatchObject({
      used: 1000,
      window: 100000,
      percent: 1,
      tone: "normal",
    });
    expect(usage.contextUsage(50000, 100000).tone).toBe("warning");
    expect(usage.contextUsage(75000, 100000).tone).toBe("error");
    // A number larger than the window stops at one full ring instead of overflowing it.
    expect(usage.contextUsage(200000, 100000).ratio).toBe(1);
  });

  test("ring dash is empty at zero and closed at one", () => {
    const empty = usage.ringDash(0);
    const full = usage.ringDash(1);
    expect(empty.offset).toBeCloseTo(empty.circumference);
    expect(full.offset).toBeCloseTo(0);
    expect(empty.circumference).toBeGreaterThan(50);
  });

  test("splits token traffic into uncached, cached and output shares", () => {
    const parts = usage.usageSegments({ inputTokens: 1000, cachedTokens: 400, outputTokens: 600 });
    // 600 uncached, 400 cached, 600 output of 1600 total.
    expect(parts.total).toBe(1600);
    expect(parts.uncached).toBeCloseTo(37.5);
    expect(parts.cached).toBeCloseTo(25);
    expect(parts.output).toBeCloseTo(37.5);

    // Cached tokens can never exceed the input tokens they belong to.
    const clamped = usage.usageSegments({ inputTokens: 100, cachedTokens: 500, outputTokens: 0 });
    expect(clamped.cached).toBeCloseTo(100);
    expect(clamped.uncached).toBe(0);
    expect(usage.usageSegments(null)).toEqual({ uncached: 0, cached: 0, output: 0, total: 0 });
  });
});
