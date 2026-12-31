import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

// @ts-expect-error - the webview is plain JavaScript with no build step, so it ships no types.
import { ICON_NAMES, icon } from "../webview/icons.js";

describe("icons", () => {
  test("renders an inline svg that inherits the text colour", () => {
    const svg = icon("copy", 13);
    expect(svg).toContain('<svg class="icon" width="13" height="13" viewBox="0 0 24 24"');
    expect(svg).toContain('stroke="currentColor"');
    expect(svg.endsWith("</svg>")).toBe(true);
  });

  test("an unknown name renders nothing instead of a broken box", () => {
    expect(icon("nope")).toBe("");
  });

  test("every data-icon in the page names a real icon", () => {
    const html = readFileSync(join(import.meta.dir, "..", "webview", "index.html"), "utf8");
    const names = [...html.matchAll(/data-icon="([a-z-]+)"/g)].map((match) => match[1]);
    expect(names.length).toBeGreaterThan(10);
    for (const name of names) expect(ICON_NAMES).toContain(name);
  });
});
