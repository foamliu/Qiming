import { describe, expect, test } from "bun:test";

import { displayPath, sanitize } from "../src/text.ts";

describe("sanitize", () => {
  test("removes escape sequences and control characters", () => {
    expect(sanitize("\x1b[31mred\x1b[0m")).toBe("red");
    expect(sanitize("a\r\nb")).toBe("a\nb");
    expect(sanitize("progress 10%\rprogress 100%\n")).toBe("progress 10%progress 100%\n");
    expect(sanitize("bell\x07")).toBe("bell");
  });
});

describe("displayPath", () => {
  test("shortens the home directory to a tilde and leaves other paths alone", () => {
    expect(displayPath("/Users/you/project", "/Users/you")).toBe("~/project");
    expect(displayPath("C:\\Users\\you\\project", "C:\\Users\\you")).toBe("~\\project");
    expect(displayPath("/Users/you", "/Users/you")).toBe("~");
    expect(displayPath("/opt/work", "/Users/you")).toBe("/opt/work");
    // A shared prefix is not a home directory: /Users/you2 must stay untouched.
    expect(displayPath("/Users/you2/project", "/Users/you")).toBe("/Users/you2/project");
    expect(displayPath("/anything", "")).toBe("/anything");
  });
});
