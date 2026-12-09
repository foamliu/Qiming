# Qiming desktop

A local sidecar plus a static webview in a Tauri window — the same arrangement as
`cline/apps/examples/desktop-app`, without the Hub, the Next.js build or the plugin surface.

```
webview/          static HTML/CSS/JS (no build step)
sidecar/          Bun HTTP + SSE server that owns the agent (@qiming/core)
src-tauri/        Rust shell: start the sidecar if needed, open the window
src-tauri/binaries/   generated: qiming-sidecar[-<triple>][.exe] + webview/
src-tauri/resources/  generated: webview/ for the installer
```

## Run it

```bash
cd apps/desktop
bun run dev          # sidecar only; open http://127.0.0.1:3210 in a browser
bun run start        # sidecar and the system browser
bun run dev:app      # build assets, then `tauri dev` (native window)
```

The native window starts the sidecar itself if the port is closed. Closing the window stops the sidecar it
started; a sidecar that was already running is reused and left alone. Its log:
`%TEMP%\qiming-sidecar.log` (`$TMPDIR/qiming-sidecar.log` on Linux/macOS).

## Build and package

```bash
bun run build:assets   # CLI bundle + sidecar binary + webview resources
bun run build:app      # debug app, no installer: src-tauri/target/debug/qiming-desktop.exe
bun run build          # release build + installer (Tauri bundles for the host OS)
```

`build:assets` produces the triple-suffixed sidecar Tauri's `externalBin` expects
(`qiming-sidecar-x86_64-pc-windows-msvc.exe` on this machine) plus the plain name used by `cargo run`.
Installers land under `src-tauri/target/release/bundle/` (`nsis`/`msi` on Windows, `deb`/`rpm`/`appimage`
on Linux). Native builds need Rust 1.92+.

The sidecar binary is a compiled Bun program (≈118 MB); the webview is copied next to it for development
and into `resources/webview` for the installer. The Rust shell passes `QIMING_WEBVIEW` when it finds
`webview/index.html`, and `QIMING_CWD` for the starting workspace.

## Workspace and model

- **workspace** starts a new session in the directory you type (`POST /api/workspace`). The sidecar
  validates the path and loads that directory's `qiming.json`/`AGENTS.md`.
- **model** changes the model for the next turn of this session (`POST /api/model`); it is not written back
  to `qiming.json`.
- **new session** starts another session in the same workspace.
- The window starts in `QIMING_CWD` when set, otherwise the user's home directory.

Configuration is the same as the CLI (`qiming.json`, `QIMING_*`, or Cline's `providers.json`). Start the
sidecar from the directory you want, or set `QIMING_CWD`:

```bash
QIMING_CWD=/home/me/project bun run dev
```

## Protocol

| Route | Method | Purpose |
|---|---|---|
| `/` `/app.js` `/style.css` | GET | the webview |
| `/api/state` | GET | session id, cwd, model, busy, usage, cost, context tokens, messages |
| `/api/events` | GET | SSE: `event: state` snapshots and `event: agent` AgentEvents |
| `/api/message` | POST `{text}` | start a turn (202; 409 while running) |
| `/api/abort` | POST | stop the running turn |
| `/api/new` | POST | start a fresh session in the current workspace |
| `/api/model` | POST `{model}` | switch model for this session |
| `/api/workspace` | POST `{cwd}` | switch workspace and start a fresh session (400 for a bad path) |
| `/api/health` | GET | liveness |

The sidecar binds to `127.0.0.1` (port `QIMING_PORT`, default 3210; Cline's desktop uses 3126) and only
serves files inside its webview directory. The page never sees the API key. It resumes the latest session
for its working directory on start; `POST /api/new` and `POST /api/workspace` create a new one.

## Linux dependencies

```bash
sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

## Tests

```bash
bun test        # starts the sidecar with a scripted provider on an ephemeral port
```

The test drives the real HTTP API and SSE stream, including workspace/model switching; no model is called.
