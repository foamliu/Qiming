# Qiming

**English** · [简体中文](README.zh.md)

**A minimal agent harness that leaves the decisions to the model.**

Qiming is a TypeScript agent kernel in the shape of [cline-core](https://github.com/cline/cline): a loop, a
provider layer, a session on disk, and one tool. Its system prompt is a few hundred tokens. Like
[FreeHand](https://github.com/microsoft/FreeHand), it hands the model a shell and control of its own context
instead of prescribing a plan, a todo list or an approval flow.

```
one loop  ·  one tool (bash)  ·  the transcript is the model's to edit
```

## Why it is small

| Thing | Qiming |
|---|---|
| System prompt | ~400 tokens, no per-feature instructions |
| Tools | `bash` only |
| Context management | the model edits `transcript.json`; the harness adopts its version |
| Planning / todos / sub-agents | none — the model decides |
| Approval prompts | none — commands run with your permissions |
| Automatic compaction | none — the model can shorten its own context |

The harness appends one status line after each tool turn (turn number, context size, tokens, cost, elapsed
time) and stops when the model replies without calling a tool. That is the whole protocol.

## Evaluation

Same task, same base model: SWE-bench Verified, a fixed 500 tasks, four harnesses, all driven by English
prompts (data from section 5 of EDA_Agent_Specializing_Harness_V9):

| SWE-bench Verified (N=500) | Cline | **Qiming** | OpenCode | Pi |
|---|---|---|---|---|
| deepseek-v4-pro · Pass@1 | 74.4% | **89.4%** | 76.4% | 79.2% |
| kimi-k2.6 · Pass@1 | 74.2% | **85.4%** | 78.6% | 82.0% |
| deepseek-v4-flash · Pass@1 | 67.4% | **71.2%** | 60.8% | 67.0% |
| glm-5.2 · Pass@1 | **73.0%** | 71.4% | 72.8% | 67.4% |
| deepseek-v4-pro · mean tokens / task | **3.7M** | 4.6M | 3.8M | 4.6M |
| kimi-k2.6 · mean tokens / task | 4.2M | **549.1K** | 4.5M | 1.6M |
| deepseek-v4-flash · mean tokens / task | **2.3M** | 3.1M | 3.0M | 7.0M |
| glm-5.2 · mean tokens / task | 4.9M | **689.9K** | 1.7M | 1.6M |

With the base model fixed, changing the harness moves the numbers a lot, and the gain depends on the model:
there is no single agent loop that is best for every model. These are preliminary results, not repeated runs.

## Quick start

Requirements: [Bun](https://bun.sh) 1.3+ and a shell (`bash`; on Windows, Git Bash or PowerShell).

```bash
pip install qiming-agent          # installs the `qiming` command; needs Node.js 18+ or Bun
```

From a checkout:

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

Qiming looks for `qiming.json` in the working directory, then `.qiming/config.json`, then
`~/.qiming/config.json`; `qiming init` writes a starter file.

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

Environment variables override the file, and `qiming.json` accepts only the keys above, so a typo fails
loudly. Precedence: CLI flags → `QIMING_*` → `qiming.json` → Cline `providers.json` → `ANTHROPIC_*` →
defaults (see [docs/design.md](docs/design.md)). With no `qiming.json`, Qiming reuses the provider Cline last
used (`~/.cline/data/settings/providers.json`; override the path with `QIMING_CLINE_PROVIDERS`).

## Usage

```bash
bun run qiming                  # OpenCode-style full screen: transcript, input, status bar
bun run qiming "fix the tests"  # one task, then exit
bun run qiming -p "..." --json  # every event as NDJSON
bun run qiming --resume         # continue the latest session for this directory
bun run qiming --lang zh        # system prompt in Chinese (English by default)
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

The desktop app (Tauri shell + local sidecar) is in [apps/desktop/README.md](apps/desktop/README.md).

## Development

```bash
bun test                # kernel, providers (local fake SSE), CLI, desktop sidecar
bun run typecheck
bun run build           # CLI bundle + sidecar binary + webview resources
bun run release 0.2.0   # bump every version, run the tests, commit, tag
```

No test calls a real model. Benchmark setup is in [docs/benchmarks.md](docs/benchmarks.md); the architecture
is in [docs/design.md](docs/design.md).

```
packages/core/       @qiming/core — the kernel
  PROMPT.md            the system prompt template (diff this against Freehand's prompt.md)
  src/agent.ts         the loop: model call → tool calls → results → status line
  src/session.ts       transcript.json, meta.json, log, full tool outputs
  src/prompt.ts        the system prompt and the first-message context block
  src/text.ts          the English / Chinese harness text (tool results, status lines)
  src/providers/       openai (Chat Completions) and anthropic (Messages), both streamed
  src/tools/bash.ts    the one tool: timeout, process-group kill, middle truncation
packages/cli/        @qiming/cli — an OpenCode-style terminal interface
apps/desktop/        @qiming/desktop — local sidecar + webview + Tauri shell
```

## Security

Qiming has no sandbox and no approval prompts: commands run with your permissions. Use a container or VM for
code you do not trust. The desktop sidecar binds to `127.0.0.1` only, serves a fixed webview directory, and
never exposes the API key to the page.

## License

MIT.
