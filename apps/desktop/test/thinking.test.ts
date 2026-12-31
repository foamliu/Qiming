import { describe, expect, test } from "bun:test";

// @ts-expect-error - the webview is plain JavaScript with no build step, so it ships no types.
import { formatThoughtLabel } from "../webview/thinking.js";

describe("thinking label", () => {
  test("says Thinking until a duration is known", () => {
    expect(formatThoughtLabel(null)).toBe("Thinking");
    expect(formatThoughtLabel(undefined)).toBe("Thinking");
  });

  test("rounds to whole seconds and never drops below one", () => {
    expect(formatThoughtLabel(0)).toBe("Thought for 0s");
    expect(formatThoughtLabel(300)).toBe("Thought for 1s");
    expect(formatThoughtLabel(1400)).toBe("Thought for 1s");
    expect(formatThoughtLabel(1600)).toBe("Thought for 2s");
    expect(formatThoughtLabel(12000)).toBe("Thought for 12s");
  });
});
