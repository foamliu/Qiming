# Qiming

**English** · [简体中文](README.zh.md)

**The open-source coding agent that lets the model decide.**

![qiming terminal](docs/screenshot.png)

Qiming is one loop, one `bash` tool and a transcript the model may edit. No plan mode, no todo list, no
sub-agents, no approval prompts, no automatic compaction. The system prompt is ~400 tokens.

## Install

```bash
pip install qiming-agent      # installs the `qiming` command (needs Node.js 18+ or Bun)

# or from a checkout
git clone <this repo> Qiming && cd Qiming
bun install && bun link       # puts `qiming` on your PATH
```

## Use

```bash
qiming                  # terminal UI
qiming "fix the tests"  # one task, then exit
qiming -p "..." --json  # NDJSON events
qiming --resume         # resume this directory's latest session
qiming --lang zh        # Chinese system prompt (English by default)
```

Set a key and go:

```bash
export OPENAI_API_KEY=sk-...                                            # OpenAI
export ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic            # or a gateway
export ANTHROPIC_API_KEY=sk-... ANTHROPIC_MODEL=deepseek-v4-pro
```

`qiming init` writes a `qiming.json`; it also reuses the provider Cline last used.

## Evaluation

SWE-bench Verified, 500 tasks, same base model, all four harnesses on English prompts.

### deepseek-v4-pro

```
Cline    ██████████████████████         74.4%
Qiming   ███████████████████████████    89.4%
OpenCode ███████████████████████        76.4%
Pi       ████████████████████████       79.2%
```

### kimi-k2.6

```
Cline    ██████████████████████         74.2%
Qiming   ██████████████████████████     85.4%
OpenCode ████████████████████████       78.6%
Pi       █████████████████████████      82.0%
```

### deepseek-v4-flash

```
Cline    ████████████████████           67.4%
Qiming   █████████████████████          71.2%
OpenCode ██████████████████             60.8%
Pi       ████████████████████           67.0%
```

### glm-5.2

```
Cline    ██████████████████████         73.0%
Qiming   █████████████████████          71.4%
OpenCode ██████████████████████         72.8%
Pi       ████████████████████           67.4%
```

Pass@1 ↑. Changing the harness moves the numbers a lot, and the gain depends on the model — no single agent
loop is best for every model. Preliminary results, not repeated runs.

## Develop

```bash
bun test          # kernel, providers (local fake servers), CLI, desktop sidecar
bun run typecheck
bun run build     # CLI bundle + sidecar + webview resources
```

Architecture: [docs/design.md](docs/design.md) · benchmarks: [docs/benchmarks.md](docs/benchmarks.md) ·
desktop app: [apps/desktop/README.md](apps/desktop/README.md) · PyPI release: [docs/publish-pypi.md](docs/publish-pypi.md)

## License

MIT. Qiming has no sandbox and no approval prompts: commands run with your permissions.
