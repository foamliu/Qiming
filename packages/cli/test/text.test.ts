import { describe, expect, test } from "bun:test";

import { displayPath, displayWidth, expandTabs, sanitize, wrapCells } from "../src/text.ts";

describe("sanitize", () => {
  test("removes escape sequences and control characters", () => {
    expect(sanitize("\x1b[31mred\x1b[0m")).toBe("red");
    expect(sanitize("a\r\nb")).toBe("a\nb");
    expect(sanitize("progress 10%\rprogress 100%\n")).toBe("progress 10%progress 100%\n");
    expect(sanitize("bell\x07")).toBe("bell");
  });
});

describe("display width", () => {
  test("counts a CJK character as two cells and a combining mark as none", () => {
    expect(displayWidth("abc")).toBe(3);
    expect(displayWidth("中文")).toBe(4);
    expect(displayWidth("a中b")).toBe(4);
    expect(displayWidth("e\u0301")).toBe(1);
  });
});

describe("expandTabs", () => {
  test("advances to the next tab stop so tab-separated columns line up", () => {
    expect(expandTabs("NAME\tAGE\tCITY")).toBe("NAME    AGE     CITY");
    expect(expandTabs("alice\t30\tBeijing")).toBe("alice   30      Beijing");
    // A tab after a double-wide character counts the cells the terminal drew, not the code units.
    expect(expandTabs("中文\tx")).toBe("中文    x");
    expect(expandTabs("no tabs here")).toBe("no tabs here");
    expect(expandTabs("a\tb\nc\td")).toBe("a       b\nc       d");
  });
});

describe("wrapCells", () => {
  test("splits a long line into chunks that fit the width, dropping nothing", () => {
    expect(wrapCells("abc", 10)).toEqual(["abc"]);
    expect(wrapCells("abcdef", 4)).toEqual(["abcd", "ef"]);
    expect(wrapCells("中文中文", 4)).toEqual(["中文", "中文"]);
    expect(wrapCells("中文a", 4)).toEqual(["中文", "a"]);
    expect(wrapCells("abcdef", 4).join("")).toBe("abcdef");
    expect(wrapCells("abc", 0)).toEqual(["abc"]);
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
