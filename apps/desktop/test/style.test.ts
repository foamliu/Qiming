import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

const css = readFileSync(join(import.meta.dir, "..", "webview", "style.css"), "utf8");
const html = readFileSync(join(import.meta.dir, "..", "webview", "index.html"), "utf8");

describe("style tokens", () => {
  test("every custom property a rule reads is defined", () => {
    const defined = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((match) => match[1]));
    const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((match) => match[1]));
    const missing = [...used].filter((name) => !defined.has(name));
    expect(missing).toEqual([]);
  });

  test("components use the type scale instead of raw pixel sizes", () => {
    // @font-face declares a weight range ("100 900"), which is not a component style.
    const rules = css.replace(/@font-face\s*\{[^}]*\}/g, "");
    expect(rules).not.toMatch(/font-size:\s*\d/);
    expect(rules).not.toMatch(/font-weight:\s*\d/);
    expect(css).toContain("--text-base:");
    expect(css).toContain("--text-3xl:");
  });

  test("the dark theme drops the font weights a step", () => {
    const start = css.indexOf(':root[data-theme="dark"]');
    const dark = css.slice(start, css.indexOf("}", start));
    expect(dark).toContain("--font-weight-normal: 400;");
    expect(dark).toContain("--font-weight-bold: 600;");
  });

  test("hover-only affordances fall back for touch, and motion is optional", () => {
    expect(css).toContain("@media (hover: none), (pointer: coarse)");
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain(".msg-actions[hidden]");
  });

  test("font size is an integer slider over the type scale", () => {
    expect(html).toContain('id="font-size-slider"');
    expect(html).toContain('min="12"');
    expect(html).toContain('max="20"');
    expect(html).toContain('id="font-size-down"');
    expect(html).toContain('id="font-size-up"');
    expect(html).toContain('id="font-size-value"');
    expect(css).toContain(".font-size-slider");
    expect(css).not.toContain(':root[data-size="small"]');
  });

  test("a running command shows its output in a dark terminal panel", () => {
    expect(css).toContain(".tool-body pre {");
    expect(css).toContain("background: #0b0d10;");
    expect(css).toContain(".tool.running .tool-body pre::after");
    const app = readFileSync(join(import.meta.dir, "..", "webview", "app.js"), "utf8");
    // Live rows open themselves when output arrives; replayed history stays folded.
    expect(app).toContain("function attachToolRow(name, command, live = true)");
    expect(app).toContain("attachToolRow(call.name, command, false)");
    expect(app).toContain('if (live && !userToggled && !root.classList.contains("empty-output")) setOpen(true);');
  });

  test("the thought and work rows of one turn sit close together", () => {
    // The 26px turn gap would read as a hole between "Thought for" and "Worked for".
    expect(css).toContain(".conversation > .msg.assistant + .work");
    expect(css).toContain(".conversation > .work + .msg");
  });

  test("the hint renders the shortcuts as keyboard keys", () => {
    expect(html).toContain("<kbd>Enter</kbd>");
    expect(html).toContain("<kbd>Shift+Enter</kbd>");
    expect(html).toContain('id="attach-button"');
  });

  test("bundled fonts and accent palettes are wired", () => {
    expect(css).toContain('font-family: "Inter Variable"');
    expect(css).toContain('font-family: "Geist Mono Variable"');
    for (const accent of ["violet", "pink", "ember", "graphite"]) {
      expect(css).toContain(`:root[data-accent="${accent}"]`);
      expect(css).toContain(`:root[data-theme="dark"][data-accent="${accent}"]`);
    }
    expect(html).toContain('data-accent="cyan"');
    expect(html).toContain('id="context-window-input"');
  });

  test("the stop button is a round icon-only control that really hides when idle", () => {
    expect(css).toContain(".stop[hidden]");
    expect(css).toContain(".send[hidden]");
    expect(html).toContain('data-icon="circle-stop"');
    expect(html).toContain('aria-label="Stop the turn"');
  });

  test("the composer meta row lives inside the input card", () => {
    expect(css).toContain(".composer-meta");
    expect(css).toContain(".composer-meta kbd");
    expect(html).toContain('class="composer-meta"');
    expect(html).not.toContain('class="statusline"');
    // Cline order: attach first, the model switcher next; no token or turn counters to worry about.
    const meta = html.slice(html.indexOf('class="composer-meta"'), html.indexOf('id="status-hint"'));
    const attach = meta.indexOf('id="attach-button"');
    expect(attach).toBeGreaterThan(-1);
    expect(attach).toBeLessThan(meta.indexOf('id="status-model-button"'));
    expect(html).not.toContain('id="context-button"');
    expect(html).not.toContain('id="status-session"');
  });

  test("mermaid blocks have their own card and source toggle styles", () => {
    expect(css).toContain(".mermaid-block");
    expect(css).toContain(".mermaid-block.show-source .mermaid-canvas");
    expect(css).toContain(".assistant .body .mermaid-source");
  });

  test("the mermaid viewer and the clickable model label are wired", () => {
    expect(html).toContain('id="mermaid-dialog"');
    expect(html).toContain('id="mermaid-download-png"');
    expect(html).toContain('id="mermaid-zoom-in"');
    expect(html).toContain('id="status-model-button"');
    expect(css).toContain(".mermaid-dialog");
    expect(css).toContain(".composer-meta-model:hover");
  });

  test("settings uses the Cline-style row layout with a saving footer", () => {
    expect(css).toContain(".settings-dialog");
    expect(css).toContain(".setting-row");
    expect(css).toContain(".settings-foot");
    expect(html).toContain('class="settings-head"');
    expect(html).toContain('class="settings-foot-note"');
    expect(html).toContain('class="setting-desc"');
  });

  test("the lightbox has zoom, reset and download controls", () => {
    expect(css).toContain(".lightbox-tools");
    expect(html).toContain('id="image-zoom-in"');
    expect(html).toContain('id="image-zoom-out"');
    expect(html).toContain('id="image-reset"');
    expect(html).toContain('id="image-download"');
    expect(css).toContain(".image-dialog img.zoomed");
  });

  test("find in conversation has a floating bar and painted highlights", () => {
    expect(css).toContain(".find-bar");
    expect(css).toContain("::highlight(qiming-find)");
    expect(css).toContain("::highlight(qiming-find-active)");
    expect(html).toContain('id="find-input"');
    expect(html).toContain('id="find-count"');
  });

  test("tool rows drop the shell prompt in favour of the semantic label", () => {
    expect(css).not.toContain('.prompt');
    expect(html).toContain('id="new-button" title="Start a new session (Ctrl+N)"');
  });

  test("the top bar keeps only the session title; model and export buttons are gone", () => {
    // The model switcher lives in the composer meta row; Cline has no export chip either.
    const topbar = html.slice(html.indexOf('<header class="topbar">'), html.indexOf("</header>"));
    expect(topbar).toContain('id="where-title"');
    expect(topbar).not.toContain('id="model-button"');
    expect(topbar).not.toContain('id="export-button"');
    expect(topbar).not.toContain('id="workspace-button"');
    expect(topbar).not.toContain('class="actions"');
    expect(html).not.toContain('id="export-button"');
    expect(css).not.toContain(".chip {");
  });

  test("the workspace chip sits in the composer meta row after the thinking level", () => {
    const meta = html.slice(html.indexOf('class="composer-meta"'), html.indexOf('id="status-hint"'));
    expect(meta).toContain('id="workspace-button"');
    expect(meta).toContain('data-icon="folder"');
    expect(meta).toContain('id="workspace-label"');
    expect(meta.indexOf('id="status-model-button"')).toBeLessThan(meta.indexOf('id="effort-button"'));
    expect(meta.indexOf('id="effort-button"')).toBeLessThan(meta.indexOf('id="workspace-button"'));
    // The menu lives on the composer, like the effort listbox, so the meta overflow cannot clip it.
    expect(meta).not.toContain('id="workspace-menu"');
    expect(html).toContain('id="workspace-menu"');
    expect(css).toContain(".workspace-menu");
    expect(css).toContain(".workspace-menu[hidden]");
    expect(css).toContain(".workspace-option");
  });

  test("tool rows and error cards offer a copy button", () => {
    expect(css).toContain(".tool-cmd-copy");
    expect(css).toContain(".tool-cmd-copy[hidden]");
    expect(css).toContain(".info-copy");
    expect(css).toContain(".info-copy + .info-retry");
  });

  test("the thinking level chip sits beside the model switcher with a brain icon and three levels", () => {
    const meta = html.slice(html.indexOf('class="composer-meta"'), html.indexOf('id="status-hint"'));
    expect(meta).toContain('id="effort-button"');
    expect(meta).toContain('data-icon="brain"');
    expect(meta.indexOf('id="status-model-button"')).toBeLessThan(meta.indexOf('id="effort-button"'));
    expect(meta).toContain('id="effort-label"');
    expect(meta).toContain('aria-haspopup="listbox"');
    // The listbox lives on the composer so the meta row's overflow clip does not swallow it.
    expect(meta).not.toContain('id="effort-menu"');
    for (const level of ["low", "medium", "high"]) expect(html).toContain(`data-effort="${level}"`);
    expect(html).toContain('id="effort-menu"');
    expect(css).toContain(".effort-menu");
    expect(css).toContain('.effort-menu[hidden]');
    expect(css).toContain(".effort-option.active");
  });

  test("the workspace dialog offers a native folder picker button beside the path field", () => {
    expect(html).toContain('id="workspace-browse"');
    expect(html).toContain('class="path-row"');
    expect(css).toContain(".path-row .ghost");
    expect(css).toContain(".path-row input");
  });

  test("the welcome state and the tool badges share the accent tile language", () => {
    expect(css).toContain(".empty-mark");
    expect(css).toContain("background: var(--accent-soft);");
    expect(css).toContain(".empty p.empty-hint");
    expect(html).toContain('class="empty-hint"');
    // The tool icon sits on a tint derived from its own state colour.
    expect(css).toContain("background: color-mix(in srgb, currentColor 12%, transparent);");
    expect(css).toContain(".tool.done .tool-head .tool-icon");
  });
});

describe("workspace picker and thinking level wiring", () => {
  const webview = join(import.meta.dir, "..", "webview");
  const app = readFileSync(join(webview, "app.js"), "utf8");
  const rust = readFileSync(join(import.meta.dir, "..", "src-tauri", "src", "main.rs"), "utf8");

  test("the desktop shell opens the native folder picker for the workspace", () => {
    expect(rust).toContain("fn pick_workspace_directory");
    expect(rust).toContain(".pick_folder()");
    expect(rust).toContain("rfd::FileDialog::new()");
    expect(rust).toContain("pick_workspace_directory]");
    expect(app).toContain('invoke("pick_workspace_directory"');
    expect(app).toContain("function tauriInvoke()");
  });

  test("the sidecar-served page is allowed to invoke the shell's own commands", () => {
    // The page comes from http://127.0.0.1:<port>, a remote origin for Tauri's ACL, so the shell
    // declares its commands (build.rs) and the capability grants them to that origin.
    const tauri = join(import.meta.dir, "..", "src-tauri");
    const build = readFileSync(join(tauri, "build.rs"), "utf8");
    expect(build).toContain("AppManifest::new().commands");
    expect(build).toContain('"pick_workspace_directory"');
    expect(build).toContain('"set_window_title"');
    const capability = JSON.parse(
      readFileSync(join(tauri, "capabilities", "default.json"), "utf8"),
    ) as { windows: string[]; remote?: { urls: string[] }; permissions: string[] };
    expect(capability.windows).toContain("main");
    expect(capability.remote?.urls.some((url) => url.startsWith("http://127.0.0.1"))).toBe(true);
    expect(capability.permissions).toContain("allow-pick-workspace-directory");
    expect(capability.permissions).toContain("allow-set-window-title");
  });

  test("thinking level is saved to the sidecar settings", () => {
    expect(app).toContain('requestJson("PUT", "/api/settings", { reasoningEffort: value })');
    expect(app).toContain('const REASONING_EFFORTS = ["low", "medium", "high"]');
    expect(app).toContain("applyReasoningEffort(state.reasoningEffort");
  });

  test("the workspace chip names the directory and opens a recent-folders menu", () => {
    // The label is the directory name (Cline's workspaceName), the tooltip the full path.
    expect(app).toContain("function workspaceLabelOf(path)");
    expect(app).toContain("function renderWorkspaceMenu()");
    expect(app).toContain('const WORKSPACES_KEY = "qiming.workspaces"');
    expect(app).toContain('t("Open folder…")');
    // Picking "Open folder…" uses the native picker on desktop and the path dialog otherwise.
    expect(app).toContain("if (tauriInvoke()) void pickWorkspace();");
    expect(app).toContain("openWorkspaceDialog();");
    // The chip no longer fires the picker on click; it opens the menu.
    expect(app).toContain('setWorkspaceMenu(els.workspaceMenu.hidden)');
  });
});
