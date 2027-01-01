# Contributing

Thanks for taking a look at Qiming. It is a small harness on purpose, and most pull requests should
stay small too.

## Development

```bash
bun install
bun test            # every test; fakes live in test/, no real model calls
bun run typecheck   # must print nothing
bun run qiming --help
```

Requires Bun 1.3.14+ (OpenTUI loads a native library through FFI).

## The one rule

**Do not add a feature that decides something for the model.** Qiming hands the decisions to the
model: one loop, one `bash` tool, a transcript the model may edit. No plan mode, no todo list, no
sub-agent tool, no approval prompt, no automatic compaction, no forced summaries. A pull request that
adds one of these will be closed — not because it is a bad idea, but because it is a different agent.

## Changes

- Behavior changes come with a test. Never call a real model API from a test; use the `Bun.serve`
  fakes in `packages/core/test/` or `FakeProvider`.
- Keep lines at or under 120 characters. Comments say why, not what.
- Never write credentials, tokens or transcript contents into logs, tests or fixtures.
- `packages/core/src/prompt.ts` is the English version of FreeHand's `prompt.md` and must stay
  structurally identical. Its length is a feature; do not grow it for a feature request.
- MCP stays outside the agent loop: never register MCP tools in `packages/core` or mention MCP in
  `prompt.ts`.

## Pull requests

Open an issue first for anything larger than a bug fix, so the design can be agreed on before the
code. The PR template has the checklist: typecheck clean, tests pass, a test for a behavior change.

## Commits

Short imperative subjects (`fix(cli): ...`, `docs: ...`, `feat(core): ...`), one concern per commit.
