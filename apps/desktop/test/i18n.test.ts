import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

// @ts-expect-error - the webview is plain JavaScript with no build step, so it ships no types.
import { PHRASES, currentLanguage, setLanguage, t, tHtml } from "../webview/i18n.js";
// @ts-expect-error - same for the pure helper modules.
import { formatThoughtLabel } from "../webview/thinking.js";
// @ts-expect-error - same.
import { toolMetaLabel, workSummaryLabel } from "../webview/tools.js";

describe("interface language", () => {
  test("english is the default and doubles as the source text", () => {
    setLanguage("en");
    expect(currentLanguage()).toBe("en");
    expect(t("Settings")).toBe("Settings");
    expect(tHtml("status-hint", "<kbd>Enter</kbd> send")).toBe("<kbd>Enter</kbd> send");
  });

  test("chinese maps known phrases and leaves unknown ones alone", () => {
    setLanguage("zh");
    expect(currentLanguage()).toBe("zh");
    expect(t("Settings")).toBe("设置");
    expect(t("something nobody translated")).toBe("something nobody translated");
    expect(tHtml("hint-stop", "<kbd>Esc</kbd> stop the turn")).toBe("<kbd>Esc</kbd> 停止本轮");
    setLanguage("en");
    expect(t("Settings")).toBe("Settings");
  });

  test("the chinese table covers the whole interface and every entry has text", () => {
    const entries = Object.entries(PHRASES.zh) as Array<[string, string]>;
    expect(entries.length).toBeGreaterThan(100);
    for (const [key, value] of entries) {
      expect(key.trim().length).toBeGreaterThan(0);
      expect(value.length).toBeGreaterThan(0);
    }
  });

  test("labels the page builds at run time go through the table instead of being hardcoded", () => {
    const webview = join(import.meta.dir, "..", "webview");
    const sources = ["app.js", "markdown.js", "mermaid-view.js"]
      .map((file) => readFileSync(join(webview, file), "utf8"))
      .join("\n");
    const phrases = [
      "No sessions in this workspace",
      "No matching sessions",
      "New session",
      "Retry",
      "Copy",
      "Source",
      "Diagram",
      "Show diagram",
      "Show source",
      "Could not save the theme",
      "Could not save the accent",
      "Low",
      "Medium",
      "High",
      "Mermaid could not render this diagram: {reason}",
    ];
    for (const phrase of phrases) {
      expect(PHRASES.zh[phrase]).toBeTruthy();
      expect(sources.includes(`t("${phrase}")`)).toBe(true);
    }
  });

  test("tool rows and thinking labels follow the language", () => {
    expect(formatThoughtLabel(1200, "zh")).toBe("思考了 1 秒");
    expect(formatThoughtLabel(null, "zh")).toBe("思考中");
    expect(formatThoughtLabel(1200, "en")).toBe("Thought for 1s");
    expect(toolMetaLabel(0, 300, "zh")).toBe("退出码 0 · 300ms");
    expect(toolMetaLabel(null, null, "zh")).toBe("无退出码");
    expect(workSummaryLabel({ count: 2, durationMs: 3000, lang: "zh" })).toBe("耗时 3s，2 次工具调用");
    expect(workSummaryLabel({ count: 2, durationMs: 3000 })).toBe("Worked for 3s and made 2 tool calls");
  });
});
