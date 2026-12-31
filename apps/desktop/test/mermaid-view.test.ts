import { describe, expect, test } from "bun:test";

// @ts-expect-error - the webview is plain JavaScript with no build step, so it ships no types.
import * as mermaid from "../webview/mermaid-view.js";

describe("mermaid view", () => {
  test("recognises the mermaid fence name case-insensitively", () => {
    expect(mermaid.isMermaidLanguage("Mermaid")).toBe(true);
    expect(mermaid.isMermaidLanguage(" mermaid ")).toBe(true);
    expect(mermaid.isMermaidLanguage("js")).toBe(false);
    expect(mermaid.isMermaidLanguage("")).toBe(false);
  });

  test("theme variables follow our CSS tokens, with dark fallbacks", () => {
    const styles = { getPropertyValue: (name: string) => (name === "--accent" ? " #123456 " : "") };
    const light = mermaid.mermaidThemeVariables(styles, false);
    expect(light.darkMode).toBe(false);
    expect(light.primaryBorderColor).toBe("#123456");
    expect(light.textColor).toBe("#1b1d21");

    const dark = mermaid.mermaidThemeVariables({ getPropertyValue: () => "" }, true);
    expect(dark.darkMode).toBe(true);
    expect(dark.primaryBorderColor).toBe("#89dceb");
    expect(dark.textColor).toBe("#cdd6f4");
  });
});
