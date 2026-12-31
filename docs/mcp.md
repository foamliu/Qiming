# MCP with Qiming

Qiming has one tool: `bash`. MCP servers are therefore not registered as tools — they are reached through
`qiming-mcp`, a small CLI in `packages/mcp` that the model calls from the shell. Tool schemas never enter the
prompt, `--help` is the discovery path, and pipes decide how much context is read.

This page is the reference for configuring `mcp.json`: every field, working recipes, the command tree, and
what to do when a server misbehaves.

- [Quick start](#quick-start)
- [Where mcp.json is found](#where-mcpjson-is-found)
- [File format](#file-format)
- [Environment references](#environment-references)
- [Recipes](#recipes)
- [Command reference](#command-reference)
- [Doctor and troubleshooting](#doctor-and-troubleshooting)
- [Security](#security)

## Quick start

```bash
bun run link:mcp            # once, so `qiming-mcp` is on PATH (or: cd packages/mcp && bun link)
cd your-workspace
cat > mcp.json <<'JSON'
{
  "mcpServers": {
    "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "."] }
  }
}
JSON

qiming-mcp --list           # the server shows up
qiming-mcp doctor           # it starts, handshakes and reports its tools
qiming-mcp files --help     # one line per tool: name, arguments, description
```

Then just tell the agent what you want; it runs `qiming-mcp files read_text_file path=README.md` like any
other command. `build:bin` and the GitHub release ship `qiming-mcp` beside `qiming`; the PyPI wheel carries
`qiming` only, because PyPI caps a new project at 100 MB per file.

## Where mcp.json is found

First match wins:

1. `QIMING_MCP_CONFIG` — an explicit path, replaces every candidate below (also `--config <path>`)
2. `mcp.json` in the working directory
3. `.qiming/mcp.json` in the working directory
4. `mcp.json` in `$QIMING_HOME`, default `~/.qiming/mcp.json`

The working directory is wherever the shell command runs: the CLI's `--cwd`, or for the desktop app the
session's workspace. A file saved with a UTF-8 BOM is accepted; other JSON errors name the file.

Keep machine-specific servers and tokens out of the workspace file by putting them in `~/.qiming/mcp.json`.

## File format

```json
{
  "mcpServers": {
    "<name>": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": { "GITHUB_TOKEN": "${GITHUB_TOKEN}" },
      "cwd": "/path/to/project",
      "timeoutSeconds": 30
    },
    "<remote-name>": {
      "type": "http",
      "url": "https://example.com/mcp",
      "headers": { "Authorization": "Bearer ${REMOTE_TOKEN}" }
    }
  }
}
```

A server without `type` is a **stdio** server: `qiming-mcp` spawns `command`, speaks newline-delimited
JSON-RPC over its stdin/stdout and kills the whole process tree when the call ends. `"type": "http"` is a
**Streamable HTTP** server instead (see below).

| Field | Transport | Type | Meaning |
|---|---|---|---|
| `command` | stdio | string, required | Executable to start. Resolved through `PATH`; `npx`, `bun`, `uvx` all work |
| `args` | stdio | string[] | Arguments passed to `command` |
| `env` | stdio | object of strings | Extra environment variables for the child; merged over the caller's |
| `cwd` | stdio | string | Working directory for the child (default: the caller's) |
| `type` | both | `"http"` | Switches the transport; omit or `"stdio"` for a child process |
| `url` | http | string, required | Endpoint that accepts JSON-RPC POSTs (`http://` or `https://`) |
| `headers` | http | object of strings | Sent on every request, e.g. `Authorization` |
| `timeoutSeconds` | both | number, > 0 | Per-request timeout for this server (default 60) |

Notes:

- Anything else in a server entry is ignored, so a config copied from another client (`disabled`,
  `autoApprove`, …) still loads.
- `"disabled": true` is not a thing here; delete the entry or keep it in a separate file.
- On Windows a bare `npx` is resolved by Bun itself; an explicit `npx.cmd` or a `.bat` wrapper is run through
  `cmd.exe`, which is what CreateProcess needs.
- Unknown `type` values, non-string `args`/`env`/`headers` and a missing `command` or `url` are config errors
  (exit code 2) that name the field.

### Streamable HTTP details

- Every request is `POST ≤url` with `Content-Type: application/json` and
  `Accept: application/json, text/event-stream`; `MCP-Protocol-Version: 2025-06-18` is sent.
- The server may answer with plain JSON **or** with an SSE stream; both are understood, and server-initiated
  notifications in the stream are skipped while the matching response is picked by `id`.
- If the `initialize` response carries `Mcp-Session-Id`, it is sent on every later request.
- Notifications (no `id`) are acknowledged with 202 and ignored.
- `--timeout` and `timeoutSeconds` apply to each request, not to a whole session.

## Environment references

`${VAR}` and `${VAR:-fallback}` are expanded when the config is loaded, in `command`, `args`, `env` values,
`cwd`, `url` and `headers`:

```json
{ "env": { "GITHUB_TOKEN": "${GITHUB_TOKEN}" } }
{ "headers": { "Authorization": "Bearer ${REMOTE_TOKEN}" } }
{ "args": ["--root", "${WORKSPACE:-/tmp}"] }
```

- A set, non-empty variable wins; otherwise the `:-fallback` is used; otherwise loading fails with
  `<path>: mcpServers.<name>.<field>: environment variable NAME is not set`.
- Expansion happens in the process that runs `qiming-mcp` — for the desktop app that is the sidecar, so the
  variable must be in the environment that started it (or in the shell command: `GITHUB_TOKEN=…`).
- Credentials therefore never need to be written into `mcp.json`.

## Recipes

**Filesystem access** (Node, via npx):

```json
{
  "mcpServers": {
    "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "."] }
  }
}
```

**GitHub** with a token from the environment:

```json
{
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": { "GITHUB_TOKEN": "${GITHUB_TOKEN}" }
    }
  }
}
```

**A server you wrote** (any language, as long as it speaks MCP over stdio); a TypeScript one in a checkout:

```json
{
  "mcpServers": {
    "mine": {
      "command": "bun",
      "args": ["run", "packages/mcp-server/src/index.ts"],
      "cwd": "${HOME}/src/mine"
    }
  }
}
```

**A remote server** with a bearer token:

```json
{
  "mcpServers": {
    "remote": {
      "type": "http",
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer ${REMOTE_TOKEN}" }
    }
  }
}
```

**A slow server** that needs longer than the default 60 seconds per call:

```json
{ "mcpServers": { "bigquery": { "command": "uvx", "args": ["mcp-server-bigquery"], "timeoutSeconds": 180 } } }
```

## Command reference

```
qiming-mcp --list                          configured servers (never starts them)
qiming-mcp doctor [server]                 start, handshake, report tools and timing
qiming-mcp <server> --help                 the server's tools, one line each
qiming-mcp <server> <tool> --help          one tool's description and JSON schema
qiming-mcp <server> <tool> key=value …     call it
qiming-mcp <server> <tool> --json '{…}'    call it with one JSON object
```

Flags: `--json <object>`, `--raw`, `--timeout <seconds>`, `--config <path>`, `--doctor`, `-v/--version`,
`-h/--help`.

### Arguments

- `key=value` pairs are typed by parsing the value as JSON: `a=2` is a number, `b=true` a boolean,
  `c=[1,2]` an array, `d={"k":1}` an object; anything else stays a string (`e=hello`, `f=` → `""`).
- `--json` takes one object and may be combined with pairs (pairs win).
- Values are not expanded by `qiming-mcp`; your shell does that before the command runs, so quote carefully:
  `qiming-mcp github create_issue --json '{"title":"bug"}'`.

### Output

- Text content parts are printed in order, separated by newlines.
- An image part prints as `[image image/png]`; a resource part prints its text or `[resource <uri>]`.
- When there is no text but a `structuredContent`, that object is printed as JSON.
- `--raw` prints the whole MCP result as JSON, for `jq`.
- A tool that reports `isError` writes its text to **stderr** and exits 1; Qiming's shell tool collects
  stderr, so the model sees the failure and can react.

Exit codes: `0` ok, `1` tool error, `2` usage, config, transport or server error.

### In the agent

The model discovers a server like any command:

```bash
qiming-mcp --list
qiming-mcp files --help | grep -i write
qiming-mcp files read_text_file path=README.md | head -20
qiming-mcp github search_repositories query=qiming --json '{"perPage":5}' --raw | jq '.[0:3]'
```

Nothing about MCP is added to the system prompt or the tool list; the model sees an ordinary shell command
and decides how much of the output to read.

## Doctor and troubleshooting

Run `qiming-mcp doctor` first: it starts each configured server, performs the handshake, lists the tools and
prints how long it took. Failures print the reason and make the exit code 2.

| Message | Cause | Fix |
|---|---|---|
| `no mcp.json found (looked in …)` | no config in any candidate location | create one, or set `QIMING_MCP_CONFIG` / pass `--config` |
| `mcpServers.<name>.<field>: environment variable X is not set` | a `${VAR}` reference has no value | export it where `qiming-mcp` runs, or add `:-fallback` |
| `cannot start <command>: spawn … ENOENT` | the executable is not on `PATH` | install it, give an absolute path, or use `npx`/`bunx`/`uvx` |
| `server exited with code 1: <stderr tail>` | the server crashed during startup | run the `command` by hand; the last stderr lines are in the message |
| `initialize timed out after Ns` | the server never answered the handshake | raise `--timeout` / `timeoutSeconds`; check that it speaks MCP |
| `tools/call failed: … (code -32602)` | the server rejected the arguments | `qiming-mcp <server> <tool> --help` for the schema |
| `cannot reach <url>: …` | HTTP server not listening / DNS / TLS | check the URL; `curl -sS <url>` should answer |
| `HTTP 401: …` | missing or wrong `headers` | add `Authorization` with `${VAR}` |
| `HTTP 404: …` | wrong `url` path | many servers want `/mcp`, others `/` |
| `server sent no response for the request` | the reply carried no matching `id` | `qiming-mcp doctor <server> --raw` and inspect; it may not speak Streamable HTTP |
| `unknown server "<name>"` | typo in the name | `qiming-mcp --list` shows the configured names |
| `argument must look like key=value` | a bare positional after the tool name | use `key=value`, or `--json '{…}'` |

Useful checks:

```bash
qiming-mcp --list                                  # names and how each server starts
qiming-mcp doctor                                  # every server at once
qiming-mcp doctor github                           # just one, with its failure reason
qiming-mcp github --help                           # what tools it exposes
qiming-mcp github <tool> --help                    # the exact schema
qiming-mcp github <tool> key=value --raw | jq .    # the full result
```

## Security

- `qiming-mcp` runs with your permissions and starts whatever `command` the config names; it is as
  trustworthy as the file that configures it. Review `mcp.json` like any script.
- Calling an MCP server through bash means the model can call every tool of that server. Qiming has no
  approval prompts and no sandbox; grant servers the narrowest credentials that get the job done (read-only
  tokens, one scoped directory, …).
- Tokens belong in environment variables referenced as `${VAR}`, not in `mcp.json`.
- On the desktop app the shell runs in the session's workspace, so an `mcp.json` dropped into that directory
  is picked up automatically — the same rule as in the terminal.
- `packages/core` never imports `packages/mcp` and `prompt.ts` never mentions MCP: the bridge stays a CLI so
  the agent loop and the system prompt stay as small as they are.
