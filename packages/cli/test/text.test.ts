import { describe, expect, test } from "bun:test";

import { sanitize } from "../src/text.ts";

describe("sanitize", () => {
  test("removes escape sequences and control characters", () => {
    expect(sanitize("\x1b[31mred\x1b[0m")).toBe("red");
    expect(sanitize("a\r\nb")).toBe("a\nb");
    expect(sanitize("progress 10%\rprogress 100%\n")).toBe("progress 10%progress 100%\n");
    expect(sanitize("bell\x07")).toBe("bell");
  });
});
