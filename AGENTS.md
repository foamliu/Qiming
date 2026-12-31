# Rules for coding agents in this repository

Qiming itself loads this file into the first message of a session started here (see
`buildContextBlock`), and other agents that read `AGENTS.md` do the same.

## Commands

```bash
bun install                                  # link the workspace (no runtime dependencies)
bun test                                     # all tests; fakes live in test/, no real model calls
bun test packages/core/test/agent.test.ts    # one file while iterating
bun run typecheck                            # tsc --noEmit, must print nothing
bun run qiming --help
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
- `packages/cli/src/tui.ts`: the frame renderer and key handling. All text goes through `text.ts` spans so
  CJK widths and styles stay correct; do not print raw ANSI from event handlers.
- `apps/desktop/sidecar/`: local HTTP + SSE only. No provider or agent logic belongs here. Default port is
  3210 (`QIMING_PORT` overrides it); Cline's desktop uses 3126, so do not move back.
- `apps/desktop/webview/`: plain HTML/CSS/JS, no build step, no dependencies.
- `apps/desktop/src-tauri/src/main.rs`: window and sidecar lifecycle only. Keep the child kill on exit, the
  `QIMING_WEBVIEW`/`QIMING_CWD` environment, and the resource/`externalBin` paths in sync with
  `scripts/build.ts` (triple-suffixed sidecar plus `resources/webview`).

## Rules

- Do not add a feature that decides something for the model: no plan mode, todo tool, sub-agent tool,
  automatic compaction, approval prompt, or forced summaries.
- Behavior changes come with a test. Never call a real model API from a test; use `Bun.serve` fakes or
  `FakeProvider`.
- The version lives in `packages/cli/src/version.ts`, both `package.json` files, `apps/desktop/package.json`,
  `apps/desktop/sidecar/server.ts` and `apps/desktop/src-tauri/Cargo.toml` / `tauri.conf.json`; keep them equal.
- Lines are at most 120 characters. Comments say why, not what.
- Never write credentials, tokens or transcript contents into logs, tests or fixtures.
- The sidecar binds to `127.0.0.1` and serves only `apps/desktop/webview`; do not weaken that.
- Commit only your own changes; do not push or tag unless asked.
