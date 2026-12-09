# Qiming desktop

The desktop app is a local sidecar plus a static webview, wrapped in a Tauri window — the same arrangement as
`cline/apps/examples/desktop-app`, without the Hub, the Next.js build or the plugin surface.

```
webview/         static HTML/CSS/JS (no build step)
sidecar/         Bun HTTP + SSE server that owns the agent (@qiming/core)
src-tauri/       Rust shell: start the sidecar if needed, open the window at :3126
```

## Run it

```bash
# in this directory
bun run dev        # sidecar only; open http://127.0.0.1:3126 in a browser
bun run start      # sidecar and the system browser
```

Native window:

```bash
bun run build:sidecar            # writes src-tauri/binaries/qiming-sidecar[.exe] + webview/
cd src-tauri
cargo run                        # starts the sidecar binary if the port is closed
```

`cargo run` needs a Rust toolchain (Tauri 2.13 requires Rust 1.92+) and downloads crates on the first build.
Without Rust, the browser view is the same UI. The shell passes `QIMING_WEBVIEW` to the sidecar when it can
find `webview/index.html` (next to the binary, or `../webview` in this checkout); the sidecar also accepts
that variable directly.

The sidecar binds to `127.0.0.1` and only serves files inside its webview directory. It needs the workspace
`qiming.json` or environment variables exactly like the CLI, and starts in `QIMING_CWD` (default: its own
working directory).

## Protocol

| Route | Method | Purpose |
|---|---|---|
| `/` `/app.js` `/style.css` | GET | the webview |
| `/api/state` | GET | session id, cwd, model, busy, usage, cost, context tokens, messages |
| `/api/events` | GET | SSE: `event: state` snapshots and `event: agent` AgentEvents |
| `/api/message` | POST `{text}` | start a turn (202; 409 while running) |
| `/api/abort` | POST | stop the running turn |
| `/api/new` | POST | start a fresh session for the same directory |
| `/api/model` | POST `{model}` | switch model for this session |
| `/api/health` | GET | liveness |

The sidecar resumes the latest session for its working directory (`QIMING_CWD` or the process cwd) on start;
`POST /api/new` creates a new one. It binds to `127.0.0.1` and only serves files inside `webview/`.

## Configuration

The sidecar uses the same `qiming.json` / environment configuration as the CLI. Start it from the directory
you want the agent to work in, or set `QIMING_CWD`.

```bash
cd D:\code\some-project
QIMING_CWD=D:\code\some-project bun run dev
```

## Tests

```bash
bun test        # starts the sidecar with a scripted provider on an ephemeral port
```

The test drives the real HTTP API and SSE stream; no model is called.
