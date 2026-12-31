import { existsSync, readFileSync, statSync } from "node:fs";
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

describe("app icon", () => {
  const tauri = join(import.meta.dir, "..", "src-tauri");

  test("every icon the bundle lists exists and the vector twin is kept", () => {
    const conf = JSON.parse(readFileSync(join(tauri, "tauri.conf.json"), "utf8")) as {
      bundle: { icon: string[] };
    };
    expect(conf.bundle.icon.length).toBeGreaterThan(0);
    for (const rel of conf.bundle.icon) {
      const path = join(tauri, rel);
      expect(existsSync(path)).toBe(true);
      expect(statSync(path).size).toBeGreaterThan(0);
    }
    const svg = readFileSync(join(tauri, "icons", "icon.svg"), "utf8");
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"');
    expect(svg).toContain('aria-label="Qiming"');
  });

  test("the sidebar mark and the favicon show the robot head", () => {
    const html = readFileSync(join(import.meta.dir, "..", "webview", "index.html"), "utf8");
    expect(html).toContain('class="mark" data-icon="bot"');
    expect(html).toContain('class="empty-mark" data-icon="bot"');
    // The favicon is the head drawing in compact form: the silhouette mask and the teal ink.
    const favicon = /href="(data:image\/svg\+xml,[^"]+)"/.exec(html)?.[1] ?? "";
    expect(favicon).toContain("%230d2748"); // the teal ink
    expect(favicon).toContain("mask='url(%23m)'"); // the silhouette
    expect(favicon).toContain("rx='46'"); // the head
  });
});
