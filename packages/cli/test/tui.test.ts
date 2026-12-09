import { mkdirSync } from "node:fs";
import { describe, expect, test } from "bun:test";

import { createAgent, type Agent } from "@qiming/core";

import { sanitize, stringWidth } from "../src/text.ts";
import { Tui } from "../src/tui.ts";
import { FakeProvider, tempWorkdir, testEnv } from "../../core/test/helpers.ts";

function makeAgent(): Agent {
  const { cwd, home } = tempWorkdir();
  mkdirSync(cwd, { recursive: true });
  return createAgent({
    cwd,
    env: testEnv(home),
    providerImpl: new FakeProvider([{ text: "unused" }]),
  });
}

function frame(tui: Tui, width = 80, rows = 30): string[] {
  return (tui as unknown as { buildFrame: (w: number, r: number) => string[] }).buildFrame(width, rows);
}

describe("TUI frame", () => {
  test("renders the header, the empty state and the footer", () => {
    const tui = new Tui({ agent: makeAgent(), version: "0.1.0" });
    const lines = frame(tui).map(sanitize);
    expect(lines[0]).toContain("qiming");
    expect(lines[0]).toContain("0.1.0");
    expect(lines[0]).toContain("fake-model");
    expect(lines.join("\n")).toContain("Ask for a change");
    expect(lines.join("\n")).toContain("enter send");
    expect(lines.join("\n")).toContain("fake-model · openai");
  });

  test("renders a streamed assistant message and a tool card", () => {
    const tui = new Tui({ agent: makeAgent(), version: "0.1.0" });
    const internal = tui as unknown as { onEvent: (event: unknown) => void; busy: boolean; stopSpinner: () => void };
    internal.busy = true;
    internal.onEvent({ type: "turn-start", turn: 1 });
    internal.onEvent({ type: "text-delta", delta: "Checking the tree.\n\n" });
    internal.onEvent({ type: "tool-start", name: "bash", args: { command: "ls -la" } });
    internal.onEvent({ type: "tool-output", delta: "file.txt\n" });
    internal.onEvent({ type: "tool-end", name: "bash", exitCode: 0, durationMs: 1200, result: "file.txt\n\n[exit 0]" });
    internal.onEvent({ type: "text-delta", delta: "Found `file.txt`." });
    internal.onEvent({ type: "done", text: "Found `file.txt`.", status: "done" });

    const raw = frame(tui);
    const lines = raw.map(sanitize);
    const text = lines.join("\n");
    expect(text).toContain("Checking the tree.");
    expect(text).toContain("bash");
    expect(text).toContain("ls -la");
    expect(text).toContain("file.txt");
    expect(text).toContain("Found file.txt.");
    for (const line of raw) expect(stringWidth(sanitize(line))).toBeLessThanOrEqual(80);
  });

  test("shows the input with a caret and honors the width", () => {
    const tui = new Tui({ agent: makeAgent(), version: "0.1.0" });
    const internal = tui as unknown as { input: string; caret: number };
    internal.input = "a long request that should wrap when the terminal is narrow";
    internal.caret = 7;
    const raw = frame(tui, 40, 20);
    const text = raw.map(sanitize).join("\n");
    expect(text).toContain("a long ");
    expect(text).toContain("request that should wrap");
    expect(text).toContain("▌");
    for (const line of raw) {
      // 40 is the frame width; a caret is one cell.
      expect(stringWidth(sanitize(line))).toBeLessThanOrEqual(40);
    }
  });

  test("renders an error as an info block", () => {
    const tui = new Tui({ agent: makeAgent(), version: "0.1.0" });
    const internal = tui as unknown as { onEvent: (event: unknown) => void };
    internal.onEvent({ type: "error", message: "401 unauthorized: bad key" });
    const text = frame(tui).map(sanitize).join("\n");
    expect(text).toContain("401 unauthorized");
  });

  test("replays a resumed session without the context block or status lines", () => {
    const agent = makeAgent();
    agent.session.messages.push(
      { role: "user", content: "<context>\nsecret environment\n</context>\n\nfix the bug" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "bash", arguments: '{"command":"ls"}' }] },
      { role: "tool", toolCallId: "c1", content: "a.txt\n\n[exit 0]" },
      { role: "user", content: "[harness] turn 1 | context 1k tokens" },
      { role: "assistant", content: "Finished." },
    );
    const tui = new Tui({ agent, version: "0.1.0" });
    (tui as unknown as { replayHistory: () => void }).replayHistory();
    const text = frame(tui, 100, 40).map(sanitize).join("\n");
    expect(text).toContain("fix the bug");
    expect(text).toContain("a.txt");
    expect(text).toContain("Finished.");
    expect(text).not.toContain("secret environment");
    expect(text).not.toContain("[harness]");
  });
});
