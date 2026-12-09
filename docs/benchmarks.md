# Running Qiming on benchmarks

Qiming is one loop, one `bash` tool, and a transcript the model may edit. That is enough for SWE-bench and
Terminal Bench, but the harness does not know about either benchmark: give it the task, a big enough turn
and command budget, and capture the result yourself.

## Configuration for a run

Put this in the working directory's `qiming.json` (or mount it as `~/.qiming/config.json`):

```json
{
  "provider": "openai",
  "model": "deepseek-v4-flash",
  "apiBase": "https://api.deepseek.com/v1",
  "apiKeyEnv": "QIMING_API_KEY",
  "maxOutputTokens": 32000,
  "maxTurns": 400,
  "bashTimeoutMs": 600000,
  "toolOutputMaxChars": 60000,
  "statusLine": true,
  "contextWindow": 1000000
}
```

- `bashTimeoutMs` must cover the project's test suite; the 120 s default is too small for most repos.
- `maxTurns` counts model calls. 200–400 is a reasonable range for a 30-minute task.
- There is no automatic compaction. If a model overruns the window the turn ends with an error; the model
  is told it may edit `transcript.json` to shorten its context. Give a frontier model room.
- Use the same model for every harness you compare; otherwise the numbers measure the model, not the harness.

Environment (no Cline on the benchmark machine):

```bash
export QIMING_API_KEY=...
export QIMING_HOME=/tmp/qiming         # sessions live outside the repo
export QIMING_CWD=/testbed             # or pass --cwd
```

## SWE-bench Verified

Run Qiming inside the instance container (the image has the repo at `/testbed` and the base commit checked
out). Per instance:

```bash
cat > /tmp/issue.txt <<'EOF'
<problem_statement from the dataset>
EOF

timeout 1800 qiming -p "$(cat /tmp/issue.txt)" --cwd /testbed --json > /tmp/events.jsonl 2> /tmp/qiming.err
```

After it exits, produce the patch (includes new files; `QIMING_HOME` is outside `/testbed` so it does not
pollute the diff):

```bash
git -C /testbed add -A
git -C /testbed diff --cached --binary > /tmp/patch.diff
```

Write one prediction per line:

```json
{"instance_id": "django__django-11099", "model_name_or_path": "qiming+MODEL", "model_patch": "<patch.diff>"}
```

Then run the official SWE-bench evaluation with `--predictions_path`. Keep the per-instance `events.jsonl`,
`qiming.err`, and the session transcript (`/tmp/qiming/sessions/<id>/`) for failure analysis.

Notes:

- The agent runs tests itself; a failing test run is normal and its output stays in the transcript.
- Patch capture must happen even when `timeout` kills the agent: files already written are still a patch.
- Run one container per instance and remove `/tmp/qiming` between instances unless you want to resume.

## Terminal Bench

Terminal Bench gives the agent a shell in a container and judges the terminal state. Qiming fits directly:

```bash
# once, in the image (Bun 1.3+)
curl -fsSL https://bun.sh/install | bash

export QIMING_HOME=/tmp/qiming
export QIMING_API_KEY=...
qiming -p "$(cat /tmp/task.txt)" --cwd /app --json
```

If the benchmark drives an interactive terminal, run `qiming` (the TUI) under its session instead of `-p`;
both use the same loop and write the same session files. Raise `bashTimeoutMs` and the task wall-clock limit,
and make sure the container can reach `apiBase` (or point `apiBase` at a reachable gateway).

## Failure checklist

| Symptom | Check |
|---|---|
| 401 from the provider | key/base URL; Cline's `providers.json` keys may only be valid inside Cline's hub |
| turn ends with a context error | model did not trim `transcript.json`; use a larger-window model or a stronger one |
| commands killed early | `bashTimeoutMs` too small |
| empty patch | model stopped without editing; read the final assistant message in `transcript.json` |
| sidecar/desktop artifacts in the diff | `QIMING_HOME` must be outside the repo |
