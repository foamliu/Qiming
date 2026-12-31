# Qiming

**English** · [简体中文](README.zh.md)

<p align="center">
  <b>The open-source coding agent that lets the model decide.</b>
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="Qiming terminal interface" width="880">
</p>

<p align="center">
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-fab387?style=for-the-badge&labelColor=1e1e2e"></a>
  <a href="#evaluation"><img alt="tests" src="https://img.shields.io/badge/tests-77%20passing-a6e3a1?style=for-the-badge&labelColor=1e1e2e"></a>
  <a href="#install"><img alt="runtime" src="https://img.shields.io/badge/runtime-bundled-89b4fa?style=for-the-badge&labelColor=1e1e2e"></a>
  <a href="https://opentui.com"><img alt="TUI" src="https://img.shields.io/badge/TUI-OpenTUI-cba6f7?style=for-the-badge&labelColor=1e1e2e"></a>
  <a href="#install"><img alt="python" src="https://img.shields.io/badge/python-3.9%2B-f9e2af?style=for-the-badge&labelColor=1e1e2e"></a>
  <img alt="stars" src="https://img.shields.io/github/stars/foamliu/Qiming?style=for-the-badge&labelColor=1e1e2e&color=fab387&logo=github&logoColor=cdd6f4">
</p>

Qiming is one loop, one `bash` tool and a transcript the model may edit. No plan mode, no todo list, no
sub-agents, no approval prompts, no automatic compaction. The system prompt is ~400 tokens.

## Install

```bash
pip install qiming-agent      # installs the `qiming` command; nothing else to install
```

From a checkout:

```bash
git clone <this repo> Qiming && cd Qiming
bun install
./qiming                      # run from source; `qiming.cmd` on Windows
cd packages/cli && bun link   # or: put `qiming` on your PATH through ~/.bun/bin
bun run build:bin             # or: one self-contained binary at dist/qiming[.exe], nothing else needed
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
