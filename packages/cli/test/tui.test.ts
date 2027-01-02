import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { parseColor } from "@opentui/core";
import { createTestRenderer, type TestRendererSetup } from "@opentui/core/testing";
import { createAgent, type Agent } from "@qiming/core";

import { Tui } from "../src/tui.ts";
import { theme } from "../src/theme.ts";
import { FakeProvider, tempWorkdir, testEnv } from "../../core/test/helpers.ts";

function makeAgent(reply = "unused"): Agent {
  const { cwd, home } = tempWorkdir();
  mkdirSync(cwd, { recursive: true });
  return createAgent({
    cwd,
    env: testEnv(home),
    providerImpl: new FakeProvider([{ text: reply }]),
  });
}

interface Mounted extends TestRendererSetup {
  tui: Tui;
  agent: Agent;
}

/** Mount the interface in a headless renderer: no TTY, no native terminal, same renderables. */
async function mount(options: { agent?: Agent; width?: number; height?: number } = {}): Promise<Mounted> {
  const agent = options.agent ?? makeAgent();
  const setup = await createTestRenderer({ width: options.width ?? 80, height: options.height ?? 30 });
  const tui = new Tui({ agent, version: "0.1.0", renderer: setup.renderer });
  tui.attach(setup.renderer);
  await setup.renderOnce();
  return { tui, agent, ...setup };
}

function emit(tui: Tui, event: unknown): void {
  (tui as unknown as { onEvent: (event: unknown) => void }).onEvent(event);
}

function paint(tui: Tui): void {
  (tui as unknown as { refresh: () => void }).refresh();
}

function frame(setup: Mounted): string {
  return setup.captureCharFrame();
}

function colors(setup: Mounted): Set<string> {
  const found = new Set<string>();
  for (const line of setup.captureSpans().lines) {
    for (const span of line.spans) found.add(span.fg.toString());
  }
  return found;
}

describe("TUI frame", () => {
  test("renders the header, the empty state and the footer", async () => {
    const setup = await mount();
    const text = frame(setup);
    expect(text).toContain("qiming");
    expect(text).toContain("0.1.0");
    expect(text).toContain("fake-model");
    expect(text).toContain("Ask for a change");
    expect(text).toContain("enter send");
    expect(text).toContain("0 ctx");
    await setup.dispose();
  });

  test("renders a streamed assistant message and a tool card", async () => {
    const setup = await mount();
    const { tui } = setup;
    emit(tui, { type: "turn-start", turn: 1 });
    emit(tui, { type: "text-delta", delta: "Checking the tree.\n\n" });
    emit(tui, { type: "tool-start", name: "bash", args: { command: "ls -la" } });
    emit(tui, { type: "tool-output", delta: "file.txt\n" });
    emit(tui, { type: "tool-end", name: "bash", exitCode: 0, durationMs: 1200, result: "file.txt\n\n[exit 0]" });
    emit(tui, { type: "text-delta", delta: "Found `file.txt`." });
    emit(tui, { type: "done", text: "Found `file.txt`.", status: "done" });
    paint(tui);
    await setup.renderOnce();

    const text = frame(setup);
    expect(text).toContain("Checking the tree.");
    expect(text).toContain("bash");
    expect(text).toContain("ls -la");
    expect(text).toContain("file.txt");
    expect(text).toContain("Found file.txt.");
    await setup.dispose();
  });

  test("fits the frame to the terminal width", async () => {
    const setup = await mount({ width: 40, height: 20 });
    const lines = frame(setup).replace(/\n$/, "").split("\n");
    expect(lines.length).toBeLessThanOrEqual(20);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(40);
    await setup.dispose();
  });

  test("renders an error as an info block", async () => {
    const setup = await mount();
    emit(setup.tui, { type: "error", message: "401 unauthorized: bad key" });
    paint(setup.tui);
    await setup.renderOnce();
    expect(frame(setup)).toContain("401 unauthorized");
    await setup.dispose();
  });

  test("a failed turn says it once, and a turn cap explains itself", async () => {
    const setup = await mount({ width: 100, height: 30 });
    const { tui } = setup;
    // The agent emits its error event and then done/error; the ending must not repeat it.
    emit(tui, { type: "turn-start", turn: 1 });
    emit(tui, { type: "error", message: "401 unauthorized: bad key" });
    emit(tui, { type: "done", text: "401 unauthorized: bad key", status: "error" });
    paint(tui);
    await setup.renderOnce();
    expect(frame(setup).match(/401 unauthorized/g)?.length).toBe(1);

    // The turn cap arrives only as a done event, so it needs its own line.
    emit(tui, { type: "turn-start", turn: 2 });
    emit(tui, { type: "done", text: "reached max_turns=1", status: "max-turns" });
    paint(tui);
    await setup.renderOnce();
    expect(frame(setup)).toContain("reached max_turns=1");
    await setup.dispose();
  });

  test("replays a resumed session without the context block or status lines", async () => {
    const agent = makeAgent();
    agent.session.messages.push(
      { role: "user", content: "<context>\nsecret environment\n</context>\n\nfix the bug" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "bash", arguments: '{"command":"ls"}' }] },
      { role: "tool", toolCallId: "c1", content: "a.txt\n\n[exit 0]" },
      { role: "user", content: "[harness] turn 1 | context 1k tokens" },
      { role: "assistant", content: "Finished." },
    );
    const setup = await mount({ agent, width: 100, height: 40 });
    const text = frame(setup);
    expect(text).toContain("fix the bug");
    expect(text).toContain("a.txt");
    expect(text).toContain("Finished.");
    expect(text).not.toContain("secret environment");
    expect(text).not.toContain("[harness]");
    await setup.dispose();
  });

  test("sends what the user typed when enter is pressed", async () => {
    const agent = makeAgent("All done.");
    const setup = await mount({ agent });
    await setup.mockInput.typeText("fix the tests");
    setup.mockInput.pressEnter();
    await setup.waitFor(() => frame(setup).includes("All done."));
    const text = frame(setup);
    expect(text).toContain("fix the tests");
    expect(text).toContain("All done.");
    await setup.dispose();
  });

  test("ctrl+j adds a line instead of sending the draft", async () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    const provider = new FakeProvider([{ text: "Got both lines." }]);
    const agent = createAgent({ cwd, env: testEnv(home), providerImpl: provider });
    const setup = await mount({ agent });
    await setup.mockInput.typeText("first line");
    // Ctrl+J is the linefeed byte, which is how a terminal reports it; there is no "j" with ctrl.
    setup.mockInput.pressKey("\n");
    await setup.mockInput.typeText("second line");
    await setup.renderOnce();
    expect(frame(setup)).toContain("second line");
    expect(provider.requests.length).toBe(0);
    setup.mockInput.pressEnter();
    await setup.waitFor(() => provider.requests.length === 1);
    expect(provider.requests[0]?.at(-1)?.content).toEndWith("first line\nsecond line");
    await setup.dispose();
  });

  test("runs a slash command without sending it to the model", async () => {
    const setup = await mount();
    await setup.mockInput.typeText("/help");
    setup.mockInput.pressEnter();
    paint(setup.tui);
    await setup.renderOnce();
    const text = frame(setup);
    expect(text).toContain("qiming commands");
    expect(text).toContain("/context");
    await setup.dispose();
  });

  test("/new keeps the start options the first agent was created with", async () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    const agent = createAgent({
      cwd,
      env: testEnv(home),
      providerImpl: new FakeProvider([{ text: "unused" }]),
      lang: "zh",
      maxTurns: 7,
    });
    const setup = await mount({ agent });
    // /new resolves its agent from process.env, so point that at the same throwaway home.
    const saved = { home: process.env.QIMING_HOME, cline: process.env.QIMING_CLINE_PROVIDERS };
    process.env.QIMING_HOME = home;
    process.env.QIMING_CLINE_PROVIDERS = join(home, "no-cline.json");
    try {
      await setup.mockInput.typeText("/new");
      setup.mockInput.pressEnter();
      paint(setup.tui);
      await setup.renderOnce();
      const next = (setup.tui as unknown as { agent: Agent }).agent;
      expect(next.session.id).not.toBe(agent.session.id);
      expect(next.lang).toBe("zh");
      expect(next.systemPrompt).toContain("你是一个编程智能体");
      expect(next.config.maxTurns).toBe(7);
      expect(frame(setup)).toContain(`new session ${next.session.id}`);
    } finally {
      if (saved.home === undefined) delete process.env.QIMING_HOME;
      else process.env.QIMING_HOME = saved.home;
      if (saved.cline === undefined) delete process.env.QIMING_CLINE_PROVIDERS;
      else process.env.QIMING_CLINE_PROVIDERS = saved.cline;
      await setup.dispose();
    }
  });

  test("shows the provider and model from /config", async () => {
    const setup = await mount();
    await setup.mockInput.typeText("/config");
    setup.mockInput.pressEnter();
    paint(setup.tui);
    await setup.renderOnce();
    const text = frame(setup);
    expect(text).toContain("provider: openai");
    expect(text).toContain("model: fake-model");
    await setup.dispose();
  });

  test("paints the dark palette by default and the light one when QIMING_THEME pins it", async () => {
    const accent = (mode: "dark" | "light") => parseColor(theme(mode).palette.accent).toString();
    const dark = await mount();
    expect(colors(dark)).toContain(accent("dark"));
    await dark.dispose();

    process.env.QIMING_THEME = "light";
    try {
      const light = await mount();
      const painted = colors(light);
      expect(painted).toContain(accent("light"));
      expect(painted).not.toContain(accent("dark"));
      await light.dispose();
    } finally {
      delete process.env.QIMING_THEME;
    }
  });

  test("a reasoning trace collapses to a timed one-liner once the answer starts", async () => {
    const setup = await mount();
    const { tui } = setup;
    emit(tui, { type: "turn-start", turn: 1 });
    emit(tui, { type: "reasoning-delta", delta: "weighing the options" });
    paint(tui);
    await setup.renderOnce();
    expect(frame(setup)).toContain("thinking");

    emit(tui, { type: "text-delta", delta: "Done.\n" });
    emit(tui, { type: "done", text: "Done.", status: "done" });
    paint(tui);
    await setup.renderOnce();
    const text = frame(setup);
    expect(text).toContain("thought for");
    expect(text).not.toContain("weighing the options");
    await setup.dispose();
  });

  test("no clock ticks while thinking or running; the duration lands when it stops", async () => {
    const setup = await mount({ width: 100, height: 40 });
    const { tui } = setup;
    emit(tui, { type: "turn-start", turn: 1 });
    emit(tui, { type: "reasoning-delta", delta: "weighing the options" });
    paint(tui);
    await setup.renderOnce();
    expect(frame(setup)).toContain("thinking");
    expect(frame(setup)).not.toMatch(/thinking\s+\d/);

    emit(tui, { type: "tool-start", name: "bash", args: { command: "sleep 5" } });
    paint(tui);
    await Bun.sleep(50);
    paint(tui);
    await setup.renderOnce();
    expect(frame(setup)).toContain("running");
    expect(frame(setup)).not.toMatch(/running\s+\d/);

    emit(tui, { type: "tool-end", name: "bash", exitCode: 0, durationMs: 4200, result: "done" });
    emit(tui, { type: "text-delta", delta: "Finished.\n" });
    emit(tui, { type: "done", text: "Finished.", status: "done" });
    paint(tui);
    await setup.renderOnce();
    const text = frame(setup);
    expect(text).toMatch(/4\.2s · exit 0/);
    expect(text).toContain("thought for");
    await setup.dispose();
  });

  test("the header keeps the session on the right and shows a tool output rail", async () => {
    const setup = await mount({ width: 100, height: 30 });
    const { tui } = setup;
    emit(tui, { type: "tool-start", name: "bash", args: { command: "ls" } });
    emit(tui, { type: "tool-output", delta: "a.txt\nb.txt\n" });
    emit(tui, { type: "tool-end", name: "bash", exitCode: 0, durationMs: 20, result: "a.txt\nb.txt\n" });
    paint(tui);
    await setup.renderOnce();
    const text = frame(setup);
    expect(text).toContain("session ");
    expect(text).toContain("│ a.txt");
    expect(text).toContain("│ b.txt");
    await setup.dispose();
  });

  test("a table in command output stays readable: tabs line up and wrapped rows keep the rail", async () => {
    const setup = await mount({ width: 80, height: 40 });
    const { tui } = setup;
    // Tab-separated columns: a tab advances to its stop, as in a terminal.
    emit(tui, { type: "tool-start", name: "bash", args: { command: "column -t report.txt" } });
    emit(tui, { type: "tool-output", delta: "NAME\tAGE\nalice\t30\nbob\t7\n" });
    emit(tui, { type: "tool-end", name: "bash", exitCode: 0, durationMs: 10, result: "x" });
    // A long row: every visual line hangs off the same rail.
    emit(tui, { type: "tool-start", name: "bash", args: { command: "cat report.md" } });
    emit(tui, { type: "tool-output", delta: `| name | note |\n| --- | --- |\n| a | ${"x".repeat(120)} |\n` });
    emit(tui, { type: "tool-end", name: "bash", exitCode: 0, durationMs: 10, result: "x" });
    paint(tui);
    await setup.renderOnce();

    const text = frame(setup);
    expect(text).toContain("NAME    AGE");
    expect(text).toContain("alice   30");
    expect(text).toContain("bob     7");
    // The long row is spread over two lines that both hang off the rail, so the columns stay put.
    const rows = text.split("\n").filter((line) => line.includes("│ │ "));
    const wrapped = rows.filter((line) => /x{20,}/.test(line));
    expect(wrapped).toHaveLength(2);
    expect(rows.length).toBeGreaterThanOrEqual(7);
    await setup.dispose();
  });
});
