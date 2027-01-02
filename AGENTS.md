# Rules for coding agents in this repository

Qiming itself loads this file into the first message of a session started here (see
`buildContextBlock`), and other agents that read `AGENTS.md` do the same.

## Commands

```bash
bun install                                  # link the workspace; the CLI's only runtime dependency is OpenTUI
bun test                                     # all tests; fakes live in test/, no real model calls
bun test packages/core/test/agent.test.ts    # one file while iterating
bun run typecheck                            # tsc --noEmit, must print nothing
bun run qiming --help                        # the CLI from source
bun run build:bin                            # standalone executable in dist/ (Bun + OpenTUI embedded)
bun run screenshot                           # docs/screenshot.png, rendered by the real TUI
bun run screenshot:desktop                   # apps/desktop/screenshot.png, rendered by the real webview
bun run chart                                # docs/benchmarks.svg from docs/benchmarks.json
cd apps/desktop && bun run dev               # sidecar + webview on :3126
```

## Layout

- `packages/core/src/agent.ts`: the loop. Keep it a loop: model call → tool calls → results → status line.
- `packages/core/src/session.ts`: the transcript on disk. Its JSON is the model's editable context; changes
  must preserve atomic writes and the "adopt external edits, keep our copy when invalid" rule.
- `packages/core/src/prompt.ts`: the system prompt and the `<context>` block. It is the English version of
  FreeHand's `prompt.md` and must stay structurally identical; do not add task advice or grow it for a
  feature. Ask first. `--lang zh` selects the Chinese variant; `packages/core/src/text.ts` holds the
  harness text (tool results, status lines) for both languages.
- `packages/core/src/config.ts`: resolution order is flags → `QIMING_*` → `qiming.json` → Cline
  `providers.json` → `ANTHROPIC_*` → defaults. Do not let a test read the developer's real Cline file; set
  `QIMING_CLINE_PROVIDERS` to a missing path (see `testEnv`).
- `packages/core/src/providers/`: OpenAI Chat Completions and Anthropic Messages, both streaming. Reasoning
  text is display-only and is never sent back.
- `packages/core/src/tools/`: one tool, `bash`. Timeout, process-group kill, middle truncation, no approvals.
- `packages/cli/src/tui.ts`: the OpenTUI renderer. `text.ts` owns sanitizing and the `Style` names;
  `theme.ts` holds the desktop palette (Mocha for dark, the white page with neutral borders for light)
  and maps every `Style` to the `RGBA` and attributes OpenTUI draws with, plus the tree-sitter scopes the
  Markdown renderable
  highlights with. The TUI follows the terminal's light/dark mode (`renderer.themeMode`, the `theme_mode`
  event) unless `QIMING_THEME=dark|light` pins one; a switch rebuilds the view tree. The TUI never writes
  ANSI: it updates retained renderables (`BoxRenderable`, `ScrollBoxRenderable`, `TextRenderable`,
  `MarkdownRenderable`, `TextareaRenderable`), and `refresh()` pushes the block model into them.
  Assistant text is a `MarkdownRenderable` with `getTreeSitterClient()`: code fences are highlighted,
  and without grammar assets they simply render plain. Tests mount the same tree in
  `createTestRenderer` from `@opentui/core/testing`, so `bun test` needs no TTY. OpenTUI 0.9.x loads a
  native Zig library through FFI: `bun test` and the interactive interface need Bun 1.3.14+ (or Node
  26.4+ with `--experimental-ffi` and the `@opentui/core-*` packages installed).
- `apps/desktop/sidecar/`: local HTTP + SSE only. No provider or agent logic belongs here. Default port is
  3210 (`QIMING_PORT` overrides it); Cline's desktop uses 3126, so do not move back.
- `apps/desktop/webview/`: plain HTML/CSS/JS, no build step, no dependencies. `markdown.js` renders GFM
  (tables, fenced code with the built-in highlighter, images, mermaid blocks); small pure modules
  (`icons.js`, `tools.js`, `thinking.js`, `i18n.js`, `scroll.js`, `queue.js`, `gallery.js`,
  `transcript.js`, `search.js`) hold the logic `app.js` composes. `mermaid-view.js` lazy-loads
  `vendor/mermaid.min.js` only when a diagram appears; `fonts/` holds the bundled Inter and Geist Mono;
  `vendor/README.md` records their versions and licenses.
- `packages/mcp/`: the standalone `qiming-mcp` CLI bridge (stdio and Streamable HTTP MCP client, `mcp.json`
  discovery, `${VAR}` expansion, `--help`/`key=value`/`--json` arguments). It exists so MCP stays outside the
  agent loop: never register MCP tools in `packages/core` or mention MCP in `prompt.ts`. `build:bin` ships
  it beside `qiming`, and the npm package installs it as the `qiming-mcp` bin.
- The npm distribution is `qiming` plus one prebuilt binary package per platform
  (`qiming-<os>-<arch>`, an `optionalDependency`), the shape opencode and cline ship. `qiming` itself
  contains only the Node launchers in `packages/cli/bin/`, which spawn the binary; the binary embeds Bun,
  OpenTUI's native library and the tree-sitter assets, so the install runs on any Node. Do not go back to
  publishing a JavaScript bundle: it would need `node:ffi` (Node 26.4+) to load the renderer, which is
  exactly the "installed but will not start" failure. `scripts/build-npm.ts` stages `dist/npm/` and
  `dist/npm-platforms/` (`--all` builds every platform, each needing its own `@opentui/core-*` package);
  `scripts/upload-npm.ts` publishes the platform packages before `qiming`. `packages/cli/package.json`
  stays the dev manifest (`bun link`, `bun run qiming`).
- `apps/desktop/src-tauri/src/main.rs`: window and sidecar lifecycle only. Keep the child kill on exit, the
  `QIMING_WEBVIEW`/`QIMING_CWD` environment, and the resource/`externalBin` paths in sync with
  `scripts/build.ts` (triple-suffixed sidecar plus `resources/webview`).

## Rules

- Do not add a feature that decides something for the model: no plan mode, todo tool, sub-agent tool,
  automatic compaction, approval prompt, or forced summaries.
- Behavior changes come with a test. Never call a real model API from a test; use `Bun.serve` fakes or
  `FakeProvider`.
- The version lives in `packages/cli/src/version.ts`, every `package.json` (root, `packages/core`,
  `packages/cli`, `packages/mcp`, `apps/desktop`), `apps/desktop/sidecar/server.ts` and
  `apps/desktop/src-tauri/Cargo.toml` / `tauri.conf.json`; keep them equal.
- Lines are at most 120 characters. Comments say why, not what.
- Never write credentials, tokens or transcript contents into logs, tests or fixtures.
- The sidecar binds to `127.0.0.1` and serves only `apps/desktop/webview`, plus `/api/file` for image
  files (fixed extension list, inside the agent's cwd, size-capped, SVG sandboxed); do not weaken that.
- Commit only your own changes; do not push or tag unless asked.
