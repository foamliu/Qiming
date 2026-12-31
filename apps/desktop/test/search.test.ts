import { describe, expect, test } from "bun:test";

// @ts-expect-error - the webview is plain JavaScript with no build step, so it ships no types.
import { findOccurrences, matchLabel } from "../webview/search.js";

describe("in-conversation find", () => {
  test("finds every case-insensitive, non-overlapping occurrence", () => {
    expect(findOccurrences("Run run RUN again", "run")).toEqual([0, 4, 8]);
    expect(findOccurrences("aaaa", "aa")).toEqual([0, 2]);
    expect(findOccurrences("nothing here", "zzz")).toEqual([]);
    expect(findOccurrences("anything", "")).toEqual([]);
    expect(findOccurrences(undefined, "x")).toEqual([]);
  });

  test("the counter reads 1-based and explains an empty result", () => {
    expect(matchLabel(0, 3)).toBe("1 / 3");
    expect(matchLabel(2, 3)).toBe("3 / 3");
    // A stale index is clamped rather than printed out of range.
    expect(matchLabel(9, 3)).toBe("3 / 3");
    expect(matchLabel(0, 0)).toBe("No matches");
  });
});
