# Qiming design

## The loop

```
send(text)
  ├─ first message: prepend <context> (environment + AGENTS.md/QIMING.md files)
  ├─ append the user message; save transcript.json
  └─ repeat:
       ├─ adopt transcript.json if someone edited it
       ├─ flush queued harness notes (bad edit, output limit)
       ├─ turn += 1
       ├─ provider.complete({system, messages, tools, signal})
       │     streaming text / reasoning into AgentEvents
       ├─ record usage and cost; append the assistant message
       ├─ no tool calls?  → emit done, return
       ├─ run each bash call in order, append tool results
       ├─ adopt transcript.json again (the model may have edited it during bash)
       ├─ append one status line, save
       └─ loop (bounded by maxTurns)
```

The only harness decisions are the ones the API forces: a turn limit, a retry for an empty reply, and a
continuation when the model was cut off by the output limit. Everything else is the model's.

## The prompt

`packages/core/PROMPT.md` is the template, kept structurally identical to FreeHand's `prompt.md` and written in
English: the loop, the one tool, the editable transcript, and the stop condition. `buildSystemPrompt` fills in
the transcript path and the image-part example. It is ~300 tokens. There are no per-feature instructions and
no tool docs beyond the tool schema. `--lang zh` selects the Chinese variant (`systemPromptZh` in
`prompt.ts`, `zh` in `text.ts`), and the harness text — tool results, status lines, notices, validation
errors — follows the same flag. `buildContextBlock` adds the working directory, platform, date, shell,
session path and any `AGENTS.md` / `QIMING.md`, once, to the first user message.

## Transcript

`~/.qiming/sessions/<id>/transcript.json` (`QIMING_HOME` overrides `~/.qiming`):

```json
{
  "version": 1,
  "sessionId": "20261209-101500-1a2b3c",
  "cwd": "D:\\code\\Qiming",
  "updatedAt": "...",
  "items": [
    { "role": "user", "content": "<context>…</context>\n\ntask" },
    { "role": "assistant", "content": "", "toolCalls": [{ "id": "call_1", "name": "bash", "arguments": "{\"command\":\"ls\"}" }] },
    { "role": "tool", "toolCallId": "call_1", "content": "…\n\n[exit 0]" },
    { "role": "user", "content": "[harness] turn 1 | context 1.2k tokens | …" },
    { "role": "assistant", "content": "done" }
  ]
}
```

- The harness writes it atomically and remembers the hash of its own write.
- Before every request (and again after tools) it hashes the file. A different hash is parsed and adopted if
  it is an array of valid `user` / `assistant` / `tool` messages; otherwise the harness keeps its copy and
  queues a note telling the model why.
- `reasoning` on assistant messages is display-only. It is never sent back to a provider.
- Long tool outputs are written to `outputs/` and truncated in the middle in the transcript, with the path.

`meta.json` holds turn count, cumulative usage and cost; `session.log` is for humans and never enters context.

## Providers

Both providers stream and return the same `ModelResult`:

Extra `headers` from `qiming.json` or Cline's `providers.json` are sent with every request (authentication
headers are added last). When no `qiming.json` and no `QIMING_*` provider is configured, the provider Cline
last used is the source of `provider`/`model`/`baseUrl`/`apiKey`/`headers`.

- **OpenAI** (`openai`): `POST {apiBase}/chat/completions`, tools as `type: "function"`, deltas from
  `choices[0].delta`, `stream_options.include_usage` for usage, `reasoning_content` / `reasoning` captured for
  display. `max_completion_tokens` is used for `gpt-5`/`o*` models.
- **Anthropic** (`anthropic`): `POST {apiBase}/v1/messages` (or `{apiBase}/messages` if the base ends in `/v1`),
  `x-api-key` + `anthropic-version`, tools as `input_schema`, SSE `content_block_*` / `message_delta` events.
  Consecutive same-role messages are merged, tool results become `tool_result` blocks, images become base64
  source blocks.

HTTP failures retry on 429 and 5xx (honouring `retry-after`) with exponential backoff; a stream that stops
sending is cut after `streamIdleTimeoutMs`; an aborted signal cuts the request and kills the running command.

## Events

`Agent.on` emits:

| Event | Meaning |
|---|---|
| `turn-start` | a model call is about to be sent |
| `text-delta`, `reasoning-delta` | streamed output |
| `tool-start` | a bash call is about to run (`args`) |
| `tool-output` | streamed stdout/stderr |
| `tool-end` | exit code, duration, full (possibly truncated) result, output path |
| `note` | a harness note (context adopted, output dropped) |
| `turn-end` | usage, context tokens, cost, elapsed |
| `done` | the turn is over; `status` is done / error / aborted / max-turns / empty-reply |
| `error` | a model or network error |

The CLI renders these into a scrolling frame; the desktop broadcasts them over SSE as `event: agent`.

## Tools

`bash` runs `bash -lc` (Git Bash on Windows, verified so the WSL stub is not picked), else PowerShell
(`-NoProfile -NonInteractive`, UTF-8 output), else `/bin/sh`. It combines stdout and stderr, kills the whole
process group on timeout (`taskkill /T /F` on Windows), streams output, and writes the full text to
`outputs/` when it exceeds `toolOutputMaxChars`. The result always ends with `[exit N]`.

## Desktop

```
Tauri window ──HTTP/SSE──> sidecar (Bun) ──> @qiming/core
webview/ (plain HTML/CSS/JS, no build step)   same loop, same session files as the CLI
```

The webview is `index.html`, `style.css` and `app.js` plus small pure modules (`icons.js`, `tools.js`,
`thinking.js`, `usage.js`, `scroll.js`, `queue.js`, `gallery.js`, `export.js`, `transcript.js`) and
`markdown.js`. `fonts/` ships Inter Variable and Geist Mono; `mermaid-view.js` lazy-loads
`vendor/mermaid.min.js` only when a diagram appears.

The sidecar owns one agent and resumes the latest session for its working directory on start. It binds to
`127.0.0.1`, serves only the webview directory, and exposes:

- `GET /api/state` — session id, cwd, model, busy, usage, cost, context tokens and window, messages
- `GET /api/events` — SSE (`event: state`, `event: agent`), with a heartbeat comment every 15 s
- `GET /api/sessions` — the workspace's sessions (id, title, created, turns, model, cost, tokens)
- `POST /api/message` `{text, images?}` — 202 when accepted, 409 while a turn runs; images become
  user content parts for the provider
- `POST /api/retry` — drop the turns after the last user message and run it again
- `POST /api/abort`, `POST /api/new`, `POST /api/model` `{model}`
- `POST /api/session` `{id}` (switch), `PATCH /api/session` `{id, title}` (rename metadata only),
  `DELETE /api/session` `{id}` (refuses the open session)
- `POST /api/workspace` `{cwd}` — switch workspace and start a fresh session (400 for a bad path)
- `GET /api/settings`, `PUT /api/settings` `{theme?, accent?, contextWindow?}` — partial updates;
  `theme` is `auto`/`light`/`dark`, `contextWindow` changes apply to the running agent
- `GET /api/file?path=` — size-capped images inside the workspace
- `GET /api/health`

The Tauri shell starts the sidecar binary (`QIMING_SIDECAR`, next to the app, or
`src-tauri/binaries/qiming-sidecar`), waits for the port, and loads `http://127.0.0.1:3210` (or
`QIMING_PORT`). It passes `QIMING_CWD` (default: the user's home) and the webview directory, logs sidecar
output to the temp directory, and kills the child when the window exits. A sidecar that was already running
is reused and left alone. The page never sees the API key.

`bun run build` in `apps/desktop` builds the CLI bundle, a triple-suffixed sidecar for Tauri's `externalBin`,
a plain copy for `cargo run`, and the webview under `src-tauri/resources/`, then produces the installer.
