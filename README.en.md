# Qiming

**English** · [简体中文](README.md)

**A minimal agent harness that leaves the decisions to the model.**

Qiming is a TypeScript agent kernel in the shape of [cline-core](https://github.com/cline/cline): a loop, a
provider layer, a session on disk, and one tool. Its system prompt is a few hundred tokens. Like
[Freehand](https://github.com/microsoft/FreeHand), it hands the model a shell and control of its own context
instead of prescribing a plan, a todo list or an approval flow.

```
one loop  ·  one tool (bash)  ·  the transcript is the model's to edit
```

## Why it is small

| Thing | Qiming |
|---|---|
| System prompt | ~400 tokens (532 Chinese characters), no per-feature instructions |
| Tools | `bash` only |
| Context management | the model edits `transcript.json`; the harness adopts its version |
| Planning / todos / sub-agents | none — the model decides |
| Approval prompts | none — commands run with your permissions |
| Automatic compaction | none — the model can shorten its own context |

The harness appends one status line after each tool turn (turn number, context size, tokens, cost, elapsed
time) and stops when the model replies without calling a tool. That is the whole protocol.

## Layout

```
packages/core/       @qiming/core — the kernel
  PROMPT.md            the system prompt template (diff this against Freehand's prompt.md)
  src/agent.ts         the loop: model call → tool calls → results → status line
  src/session.ts       transcript.json, meta.json, log, full tool outputs
  src/prompt.ts        the system prompt and the first-message context block
  src/providers/       openai (Chat Completions) and anthropic (Messages), both streamed
  src/tools/bash.ts    the one tool: timeout, process-group kill, middle truncation
packages/cli/        @qiming/cli — an OpenCode-style terminal interface
apps/desktop/        @qiming/desktop — local sidecar + webview + Tauri shell
```

## Quick start

Requirements: [Bun](https://bun.sh) 1.3+ and a shell (`bash`; on Windows, Git Bash or PowerShell).

```bash
git clone <this repo> Qiming
cd Qiming
bun install

# OpenAI (or any compatible gateway)
export OPENAI_API_KEY=sk-...
bun run qiming

# Anthropic, or a compatible gateway such as DeepSeek
export ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic
export ANTHROPIC_API_KEY=sk-...
export ANTHROPIC_MODEL=deepseek-v4-pro
bun run qiming
```

Qiming also finds `qiming.json` in the working directory, then `.qiming/config.json`, then `~/.qiming/config.json`.
`bun packages/cli/src/index.ts init` writes a starter file.

```json
{
  "provider": "anthropic",
  "model": "claude-sonnet-4-5",
  "apiBase": "https://api.anthropic.com",
  "apiKeyEnv": "ANTHROPIC_API_KEY",
  "maxOutputTokens": 16000,
  "bashTimeoutMs": 120000,
  "toolOutputMaxChars": 40000,
  "maxTurns": 200,
  "statusLine": true,
  "pricing": { "inputPerMTok": 3, "outputPerMTok": 15 }
}
```

Environment variables (`QIMING_PROVIDER`, `QIMING_MODEL`, `QIMING_API_BASE`, `QIMING_API_KEY`,
`ANTHROPIC_BASE_URL`, `ANTHROPIC_MODEL`, …) override the file; `qiming.json` may only use the keys above, so a
typo fails loudly instead of silently doing nothing.

### Reusing Cline's provider settings

When no `qiming.json` and no `QIMING_*` provider is set, Qiming reads the provider Cline last used from
`~/.cline/data/settings/providers.json` (override the path with `QIMING_CLINE_PROVIDERS`). The provider id,
`baseUrl`, `apiKey`, `model` and extra `headers` are used exactly as Cline stores them, so `deepseek` /
`openai-compatible` configurations work without copying keys:

```json
"providers": {
  "deepseek": {
    "settings": {
      "provider": "deepseek",
      "apiKey": "sk-...",
      "model": "deepseek-flash",
      "baseUrl": "https://api.deepseek.com/v1"
    }
  }
}
```

Precedence: CLI flags → `QIMING_*` → `qiming.json` → Cline `providers.json` → `ANTHROPIC_*` → defaults.


## Terminal interface

```bash
bun run qiming                  # OpenCode-style full screen: transcript, input, status bar
bun run qiming "fix the tests"  # one task, then exit
bun run qiming -p "..." --json  # every event as NDJSON
bun run qiming --resume         # continue the latest session for this directory
```

Keys: `enter` send · `ctrl+j` newline · `esc` stop the turn · `ctrl+c` exit · `↑/↓` history · `pageup/pagedown`
scroll. Slash commands: `/help`, `/model`, `/context`, `/session`, `/config`, `/init`, `/new`, `/clear`, `/exit`.

Every session lives under `~/.qiming/sessions/<id>/` (override with `QIMING_HOME`):

```
transcript.json   the model's context; editable, and the harness adopts your version
meta.json         turn count, usage, cost
session.log       harness log
outputs/          full text of tool outputs too long to inline
```

Inside the terminal, `/context` prints the transcript path and its size. Inside a session, the model can read or
edit that same file with `bash`; the next request sends its version.

## Desktop application

The desktop app follows `cline/apps/examples/desktop-app`: a local sidecar owns the agent, a static webview
renders it, and a Tauri shell is just a window. The window starts in `QIMING_CWD` (or your home) and the
workspace/model buttons switch directory and model; closing the window stops the sidecar it started.

```bash
cd apps/desktop
bun run dev        # sidecar on http://127.0.0.1:3210 (open it in a browser too)
bun run start      # sidecar and open the system browser
bun run dev:app    # native window (Tauri dev)
bun run build:assets
bun run build:app  # debug app without an installer
bun run build      # release build + installer under src-tauri/target/release/bundle
```

HTTP + SSE protocol: `GET /api/state`, `GET /api/events`, `POST /api/message`, `POST /api/abort`,
`POST /api/new`, `POST /api/model`, `POST /api/workspace`. See [docs/design.md](docs/design.md).

## Tests

```bash
bun test            # kernel, providers (against local fake servers), CLI, desktop sidecar
bun run typecheck
```

No test calls a real model: provider tests use a local `Bun.serve` that speaks SSE, and agent tests inject a
scripted provider.

Benchmark setup (timeouts, patch capture, container configuration) is in [docs/benchmarks.md](docs/benchmarks.md).

## Security

Qiming has no sandbox and no approval prompts: commands run with your permissions. Use a container or VM for
code you do not trust. The desktop sidecar binds to `127.0.0.1` only, serves a fixed webview directory, and
never exposes the API key to the page.

## License

MIT.
