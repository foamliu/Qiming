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
  <a href="#evaluation"><img alt="tests" src="https://img.shields.io/badge/tests-193%20passing-a6e3a1?style=for-the-badge&labelColor=1e1e2e"></a>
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
bun run build:bin             # or: self-contained binaries dist/qiming and dist/qiming-mcp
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

## MCP, without a second tool

Qiming still has one tool: `bash`. MCP servers are reached from the shell through `qiming-mcp`, a small bridge
in `packages/mcp` (stdio and Streamable HTTP) — no agent or prompt changes. `build:bin` and the wheel ship it
beside `qiming`, so one install covers both:

```bash
bun run link:mcp                   # or: cd packages/mcp && bun link, or `bun run mcp --` from the repo root
qiming-mcp --list                  # configured servers from mcp.json
qiming-mcp doctor                  # start each server, handshake, report tools and timing
qiming-mcp files --help            # tools, one line each: name, args, description
qiming-mcp files read_text_file --help
qiming-mcp files read_text_file path=README.md | head -20
qiming-mcp github search_repositories query=qiming --json '{"perPage":5}' --raw | jq .
```

`mcp.json` lives in the working directory, `.qiming/mcp.json` or `~/.qiming/mcp.json` (`QIMING_MCP_CONFIG`
overrides all of them):

```json
{
  "mcpServers": {
    "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"] },
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": { "GITHUB_TOKEN": "${GITHUB_TOKEN}" }
    },
    "remote": {
      "type": "http",
      "url": "https://example.com/mcp",
      "headers": { "Authorization": "Bearer ${REMOTE_TOKEN}" }
    }
  }
}
```

`${VAR}` and `${VAR:-fallback}` in `command`, `args`, `env`, `cwd`, `url` and `headers` are read from the
environment, so tokens stay out of `mcp.json` (a missing variable names the field it came from). A server may
set its own `timeoutSeconds`; `--timeout` on the command line still wins.
`"type": "http"` talks Streamable HTTP instead of spawning a child — JSON or SSE responses, `Mcp-Session-Id`
carried forward, configured headers on every request.

Each call starts the server on demand, speaks MCP and prints the text content (or `--raw` JSON); exit codes
are 0 ok, 1 tool error, 2 usage, config or server error. The model sees an ordinary shell command: tool schemas
never enter the prompt, `--help` is the discovery path, and pipes let the model decide how much context to read.
Every field, recipe and failure mode: [docs/mcp.md](docs/mcp.md).

## Evaluation

<p align="center">
  <img src="docs/benchmarks.svg?v=2" alt="SWE-bench Verified: pass@1 and average tokens per task for Qiming, Pi, OpenCode and Cline on deepseek-v4-pro, kimi-k2.6, deepseek-v4-flash and glm-5.2" width="880">
</p>

SWE-bench Verified, 500 tasks, same base model, all four harnesses on English prompts. The first section is
pass@1 ↑, the second the average tokens each harness spent per task on the same runs, one run per model.
Changing the harness moves the numbers a lot and the gain depends on the model — no single agent loop is
best for every model. Tokens separate the harnesses further than accuracy does: on `kimi-k2.6` and
`glm-5.2` Qiming reaches its pass@1 with 549.1K and 689.9K tokens per task, against 4.2M/4.5M and 4.9M/1.7M
for Cline and OpenCode, while on the two deepseek models it spends slightly more than Cline. Preliminary
results, not repeated runs.

## Develop

```bash
bun test          # kernel, providers (local fake servers), CLI, desktop sidecar
bun run typecheck
bun run build     # CLI bundle + sidecar + webview resources

bun run screenshot   # re-render docs/screenshot.png from the real TUI
bun run chart        # redraw docs/benchmarks.svg from docs/benchmarks.json
```

Architecture: [docs/design.md](docs/design.md) · MCP config: [docs/mcp.md](docs/mcp.md) ·
benchmarks: [docs/benchmarks.md](docs/benchmarks.md) · desktop app: [apps/desktop/README.md](apps/desktop/README.md) ·
PyPI release: [docs/publish-pypi.md](docs/publish-pypi.md)

## License

MIT. Qiming has no sandbox and no approval prompts: commands run with your permissions.
