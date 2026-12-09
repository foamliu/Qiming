import { describe, expect, test } from "bun:test";

import { blockHeader, clip, markdownSpans, oneLine, sanitize, span, stringWidth, wrapSpans } from "../src/text.ts";

function plain(lines: Array<Array<{ text: string }>>): string[] {
  return lines.map((line) => line.map((piece) => piece.text).join(""));
}

describe("wrapSpans", () => {
  test("wraps ascii at the given width", () => {
    const lines = wrapSpans([span("abcdefghij", "text")], 4);
    expect(plain(lines)).toEqual(["abcd", "efgh", "ij"]);
  });

  test("counts CJK characters as two cells", () => {
    expect(stringWidth("你好a")).toBe(5);
    const lines = wrapSpans([span("你好世界", "text")], 4);
    expect(plain(lines)).toEqual(["你好", "世界"]);
  });

  test("keeps styles and splits explicit newlines", () => {
    const lines = wrapSpans([span("a", "text"), span("b\nc", "code")], 10);
    expect(lines).toHaveLength(2);
    expect(lines[0]!.map((piece) => piece.style)).toEqual(["text", "code"]);
    expect(lines[1]!.map((piece) => piece.text)).toEqual(["c"]);
  });

  test("does not leave an empty leading line for a break", () => {
    const lines = wrapSpans([span("abcdef", "text")], 3);
    expect(plain(lines)).toEqual(["abc", "def"]);
  });
});

describe("markdownSpans", () => {
  test("styles headings, inline code and bold", () => {
    const spans = markdownSpans("# Title\nUse `npm test` and **bold**.");
    expect(spans[0]).toEqual({ text: "Title", style: "heading" });
    const text = spans.map((piece) => piece.text).join("");
    expect(text).toContain("npm test");
    const styles = spans.map((piece) => piece.style);
    expect(styles).toContain("code");
    expect(styles.filter((style) => style === "heading").length).toBeGreaterThan(1);
  });

  test("styles fenced code blocks", () => {
    const spans = markdownSpans("before\n```ts\nconst x = 1;\n```\nafter");
    const codeLines = spans.filter((piece) => piece.style === "code").map((piece) => piece.text.trim());
    expect(codeLines).toContain("const x = 1;");
    expect(spans.some((piece) => piece.style === "text" && piece.text.includes("before"))).toBe(true);
  });
});

describe("sanitize", () => {
  test("removes escape sequences and control characters", () => {
    expect(sanitize("\x1b[31mred\x1b[0m")).toBe("red");
    expect(sanitize("a\r\nb")).toBe("a\nb");
    expect(sanitize("progress 10%\rprogress 100%\n")).toBe("progress 10%progress 100%\n");
    expect(sanitize("bell\x07")).toBe("bell");
  });
});

describe("clip", () => {
  test("cuts to the width and marks the cut", () => {
    expect(clip("abcdef", 4)).toBe("abc…");
    expect(clip("abc", 4)).toBe("abc");
    expect(clip("你好世界", 5)).toBe("你好…");
  });

  test("collapses whitespace for one-line summaries", () => {
    expect(oneLine("  a \n  b  ", 10)).toBe("a b");
  });
});

describe("blockHeader", () => {
  test("fills the remaining width with a rule", () => {
    const header = blockHeader("bash", "1.2s", 40);
    const text = header.map((piece) => piece.text).join("");
    expect(text.startsWith("╭─ bash · 1.2s ")).toBe(true);
    expect(stringWidth(text)).toBeLessThanOrEqual(40);
    expect(text).toContain("─");
  });
});
