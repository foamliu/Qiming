<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/banner-en-dark.svg">
    <img src="docs/banner-en-light.svg" alt="Qiming — the open source AI coding agent" width="680">
  </picture>
</p>

<p align="center"><sub><b>English</b> · <a href="README.zh.md">简体中文</a></sub></p>

<p align="center">
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-fab387?style=flat-square"></a>
  <a href="https://www.npmjs.com/package/qiming"><img alt="npm" src="https://img.shields.io/npm/v/qiming?style=flat-square&color=89b4fa"></a>
  <a href="https://github.com/foamliu/Qiming/actions/workflows/ci.yml"><img alt="tests" src="https://img.shields.io/github/actions/workflow/status/foamliu/Qiming/ci.yml?style=flat-square&label=tests"></a>
  <a href="#install"><img alt="runtime" src="https://img.shields.io/badge/runtime-node%2026.4%2B-89b4fa?style=flat-square"></a>
  <a href="https://opentui.com"><img alt="TUI" src="https://img.shields.io/badge/tui-OpenTUI-cba6f7?style=flat-square"></a>
  <img alt="stars" src="https://img.shields.io/github/stars/foamliu/Qiming?style=flat-square&color=fab387&logo=github&logoColor=white">
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="Qiming terminal interface" width="880">
</p>

---

Qiming is one loop, one `bash` tool and a transcript the model may edit. No plan mode, no todo list, no
sub-agents, no approval prompts, no automatic compaction. The system prompt is ~400 tokens.

## Install

```bash
npm install -g qiming         # installs `qiming` and `qiming-mcp` (needs Node.js 26.4+)
```

Or from a checkout: `bun install`, then `./qiming` (`qiming.cmd` on Windows) — or
`cd packages/cli && bun link` to put it on your `PATH`, or `bun run build:bin` for self-contained binaries.

## Use

```bash
qiming                  # terminal UI
qiming "fix the tests"  # one task, then exit
qiming --resume         # resume this directory's latest session
qiming --help           # every flag, model and provider
```

Set `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` and go. `qiming init` writes a `qiming.json` and reuses the
provider Cline last used.

## MCP

One tool stays one tool: MCP servers are reached through `qiming-mcp`, a small shell bridge (stdio and
Streamable HTTP) that ships with `qiming`. Drop an `mcp.json` in the workspace and the model runs
`qiming-mcp files --help` like any other command — tool schemas never enter the prompt, and pipes decide how
much of an answer to read.

Configuration, recipes and troubleshooting: [docs/mcp.md](docs/mcp.md).

## Evaluation

<p align="center">
  <img src="docs/benchmarks.svg?v=2" alt="SWE-bench Verified: pass@1 and average tokens per task for Qiming, Pi, OpenCode and Cline on deepseek-v4-pro, kimi-k2.6, deepseek-v4-flash and glm-5.2" width="880">
</p>

SWE-bench Verified, 500 tasks, same base models, four harnesses: pass@1 is close, tokens are not. On
`kimi-k2.6` and `glm-5.2` Qiming reaches its score with 549K and 690K tokens per task against 4.2M–4.9M for
Cline and OpenCode. Setup and caveats: [docs/benchmarks.md](docs/benchmarks.md).

## Develop

```bash
bun test            # core, providers (local fakes), CLI, desktop sidecar
bun run typecheck
bun run build       # CLI bundle + sidecar + webview assets
```

Architecture: [docs/design.md](docs/design.md) · desktop app: [apps/desktop/README.md](apps/desktop/README.md) ·
release: [docs/publish-npm.md](docs/publish-npm.md)

## License

MIT. Qiming has no sandbox and no approval prompts: commands run with your permissions.
