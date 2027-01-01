# Security

Qiming runs commands with your permissions: no sandbox, no approval prompt. A session is as powerful
as your shell, so treat a prompt the way you would treat a script you found online.

## In scope

- Anything that lets a repository file, a web page or an MCP server take over the agent loop, the
  transcript or the credentials on disk.
- `apps/desktop/sidecar/`: it must keep binding to `127.0.0.1`, serving only the webview and image
  files inside the agent's working directory.
- `qiming-mcp`: a request that escapes its per-server timeout, or `${VAR}` expansion that reads the
  environment outside the configured entry.
- Anything that writes a token into a log, a test or a fixture.

## Out of scope

- What the model does with a prompt you gave it. It is supposed to run commands, and it does.
- Secrets you put in a prompt, a transcript or `qiming.json`. Transcripts are plain files under
  `.qiming/sessions/`, and the model may edit them.

## Reporting

Use GitHub's private vulnerability reporting: **Security → Report a vulnerability** on
<https://github.com/foamliu/Qiming/security/advisories/new>. Please do not open a public issue for an
exploitable problem. Expect an answer within a week.
