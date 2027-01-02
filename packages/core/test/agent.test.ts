import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { createAgent, type AgentEvent, type Provider, type TurnResult } from "../src/index.ts";
import { FakeProvider, tempWorkdir, testEnv, writeConfig } from "./helpers.ts";

function setup(
  turns: ConstructorParameters<typeof FakeProvider>[0],
  options: { config?: Record<string, unknown>; agents?: string } = {},
) {
  const { cwd, home } = tempWorkdir();
  mkdirSync(cwd, { recursive: true });
  if (options.config) writeConfig(cwd, options.config);
  if (options.agents) writeFileSync(join(cwd, "AGENTS.md"), options.agents);
  const provider = new FakeProvider(turns);
  const agent = createAgent({ cwd, env: testEnv(home), providerImpl: provider });
  return { agent, provider, cwd, home };
}

function collect(agent: ReturnType<typeof createAgent>): AgentEvent[] {
  const events: AgentEvent[] = [];
  agent.on((event) => events.push(event));
  return events;
}

describe("Agent", () => {
  test("runs a tool call, feeds the result back, and stops on a reply without tools", async () => {
    const { agent, provider } = setup(
      [{ toolCalls: [{ name: "bash", args: { command: "echo hello" } }] }, { text: "All done." }],
      { agents: "Project rule: be terse." },
    );
    const events = collect(agent);
    const result = await agent.send("Run a command.");

    expect(result.status).toBe("done");
    expect(result.text).toBe("All done.");
    expect(agent.messages.map((message) => message.role)).toEqual(["user", "assistant", "tool", "user", "assistant"]);

    const first = agent.messages[0]!;
    const firstText = typeof first.content === "string" ? first.content : "";
    expect(firstText).toContain("<context>");
    expect(firstText).toContain("Run a command.");
    expect(firstText).toContain("be terse");

    const tool = agent.messages[2]!;
    expect(tool.role === "tool" && tool.content).toContain("hello");
    expect(tool.role === "tool" && tool.content).toMatch(/\[exit code 0, [\d.]+s\]/);

    const status = agent.messages[3]!;
    expect(status.role === "user" && status.content).toMatch(/^\[harness\] turn 1/);

    expect(provider.systems[0]).toContain(agent.session.transcriptPath);
    expect(provider.requests[1]!.some((message) => message.role === "tool")).toBe(true);
    expect(events.some((event) => event.type === "tool-start" && event.name === "bash")).toBe(true);
    expect(events.some((event) => event.type === "tool-end" && event.exitCode === 0)).toBe(true);
    expect(events.filter((event) => event.type === "text-delta").map((event) => event.delta).join("")).toBe("All done.");

    const transcript = JSON.parse(readFileSync(join(agent.session.dir, "transcript.json"), "utf8")) as {
      items: unknown[];
    };
    expect(transcript.items).toHaveLength(5);
  });

  test("does not append a status note when the model just replies", async () => {
    const { agent } = setup([{ text: "hi" }]);
    const result = await agent.send("hello");
    expect(result.status).toBe("done");
    expect(agent.messages).toHaveLength(2);
  });

  test("reports invalid tool arguments to the model instead of crashing", async () => {
    const { agent } = setup([{ toolCalls: [{ name: "bash", args: {} }] }, { text: "recovered" }]);
    const result = await agent.send("run something");
    expect(result.status).toBe("done");
    const tool = agent.messages[2]!;
    expect(tool.role === "tool" && tool.content).toContain('missing or invalid "command"');
  });

  test("stops at max turns", async () => {
    const { agent } = setup(
      [{ toolCalls: [{ name: "bash", args: { command: "echo 1" } }] }, { toolCalls: [{ name: "bash", args: { command: "echo 2" } }] }],
      { config: { maxTurns: 1 } },
    );
    const result = await agent.send("loop");
    expect(result.status).toBe("max-turns");
    expect(result.text).toContain("max_turns=1");
  });

  test("retries a single empty reply", async () => {
    const { agent } = setup([{ text: "" }, { text: "recovered" }]);
    const result = await agent.send("hello");
    expect(result.status).toBe("done");
    expect(result.text).toBe("recovered");
  }, 10_000);

  test("adopts a transcript the model edited between turns", async () => {
    const { agent, provider } = setup([{ text: "first" }, { text: "second" }]);
    await agent.send("one");
    const transcript = JSON.parse(readFileSync(agent.session.transcriptPath, "utf8")) as { items: unknown[] };
    transcript.items = [{ role: "user", content: "edited by the model" }];
    writeFileSync(agent.session.transcriptPath, JSON.stringify(transcript));

    await agent.send("two");
    const request = provider.requests[1]!;
    expect(request[0]).toEqual({ role: "user", content: "edited by the model" });
    expect(request[1]).toEqual({ role: "user", content: "two" });
  });

  test("accumulates usage and cost when pricing is configured", async () => {
    const { agent } = setup(
      [{ text: "priced", usage: { inputTokens: 1_000_000, outputTokens: 1_000_000, cachedTokens: 0 } }],
      { config: { pricing: { inputPerMTok: 3, outputPerMTok: 15 } } },
    );
    await agent.send("price this");
    expect(agent.session.usage.inputTokens).toBe(1_000_000);
    expect(agent.costUsd).toBeCloseTo(18, 5);
  });

  test("stops when aborted", async () => {
    const provider: Provider = {
      name: "openai",
      complete: (request) =>
        new Promise((_, reject) => {
          request.signal.addEventListener("abort", () => reject(new Error("aborted by the user")));
        }),
    };
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    const agent = createAgent({ cwd, env: testEnv(home), providerImpl: provider });
    const pending = agent.send("wait forever");
    await Bun.sleep(30);
    agent.abort();
    const result: TurnResult = await pending;
    expect(result.status).toBe("aborted");
  });

  test("rejects a concurrent send", async () => {
    const { agent } = setup([{ text: "slow" }]);
    const first = agent.send("one");
    const second = agent.send("two");
    await expect(second).rejects.toThrow(/already running/);
    await first;
  });

  test("aborts a running bash command", async () => {
    const { agent } = setup([{ toolCalls: [{ name: "bash", args: { command: "sleep 10" } }] }]);
    const pending = agent.send("sleep for a while");
    await Bun.sleep(500);
    agent.abort();
    const result = await pending;
    expect(result.status).toBe("aborted");
  }, 20_000);

  test("abort settles promptly when an orphaned background job keeps the output pipes open", async () => {
    const { agent } = setup([
      { toolCalls: [{ name: "bash", args: { command: "(sleep 8 &) ; sleep 30" } }] },
    ]);
    const pending = agent.send("start a background job");
    await Bun.sleep(500);
    const started = Date.now();
    agent.abort();
    const result: TurnResult = await pending;
    expect(result.status).toBe("aborted");
    expect(Date.now() - started).toBeLessThan(4000);
  }, 20_000);

  test("an aborted turn leaves one result per tool call in the transcript", async () => {
    const { agent } = setup([
      {
        toolCalls: [
          { name: "bash", args: { command: "sleep 10" } },
          { name: "bash", args: { command: "echo never runs" } },
        ],
      },
    ]);
    const pending = agent.send("run both");
    await Bun.sleep(500);
    agent.abort();
    const result = await pending;
    expect(result.status).toBe("aborted");

    // Both calls are answered, or the transcript could never be sent again.
    expect(agent.messages.map((message) => message.role)).toEqual(["user", "assistant", "tool", "tool"]);
    const ids = agent.messages.flatMap((message) => (message.role === "tool" ? [message.toolCallId] : []));
    expect(ids).toEqual(["call_0", "call_1"]);
    const transcript = JSON.parse(readFileSync(join(agent.session.dir, "transcript.json"), "utf8")) as {
      items: unknown[];
    };
    expect(transcript.items).toHaveLength(4);
  }, 20_000);

  test("repairs a transcript whose tool call has no result before the request", async () => {
    const { agent, provider } = setup([{ text: "continued" }]);
    agent.session.messages.push({ role: "user", content: "run something" });
    agent.session.messages.push({
      role: "assistant",
      content: "",
      toolCalls: [{ id: "call_x", name: "bash", arguments: '{"command":"echo hi"}' }],
    });
    agent.session.save();

    const result = await agent.send("keep going");
    expect(result.status).toBe("done");

    const sent = provider.requests[0]!;
    const callIndex = sent.findIndex((message) => message.role === "assistant" && message.toolCalls?.length);
    expect(callIndex).toBeGreaterThan(-1);
    const answer = sent[callIndex + 1]!;
    expect(answer.role).toBe("tool");
    expect(answer.role === "tool" && answer.toolCallId).toBe("call_x");
  });

  test("drops a stray tool result a truncated transcript edit left behind", async () => {
    const { agent, provider } = setup([{ text: "continued" }]);
    // The model trimmed its own transcript and kept a tool result without the call that made it.
    agent.session.messages.push(
      { role: "tool", toolCallId: "call_gone", content: "orphaned output" },
      { role: "user", content: "check the screenshot" },
    );
    agent.session.save();
    const events = collect(agent);

    const result = await agent.send("keep going");
    expect(result.status).toBe("done");
    // Providers reject a tool message that answers nothing, so it never reaches the request.
    expect(provider.requests[0]!.some((message) => message.role === "tool")).toBe(false);
    expect(events.some((event) => event.type === "note" && event.text.includes("dropped 1"))).toBe(true);
  });

  test("attaches images to the user message as content parts", async () => {
    const { agent, provider } = setup([{ text: "seen" }]);
    await agent.send("what is this?", [{ mediaType: "image/png", data: "iVBORw0KGgo=" }]);

    const first = agent.messages[0]!;
    expect(Array.isArray(first.content)).toBe(true);
    const parts = first.content as Array<{ type: string; text?: string; mediaType?: string; data?: string }>;
    expect(parts[0]?.type).toBe("text");
    expect(parts[0]?.text).toContain("what is this?");
    expect(parts[1]).toEqual({ type: "image", mediaType: "image/png", data: "iVBORw0KGgo=" });
    expect(Array.isArray(provider.requests[0]![0]!.content)).toBe(true);
  });

  test("a message can carry only images", async () => {
    const { agent } = setup([{ text: "ok" }]);
    await agent.send("", [{ mediaType: "image/jpeg", data: "/9j/" }]);
    const parts = agent.messages[0]!.content as Array<{ type: string; text?: string }>;
    expect(parts.some((part) => part.type === "image")).toBe(true);
    // The first message still carries the context block.
    expect(parts[0]?.text).toContain("<context>");
  });

  test("retry drops tool calls and harness notes but keeps the user message", async () => {
    const { agent } = setup([
      { toolCalls: [{ name: "bash", args: { command: "echo hi" } }] },
      { text: "first answer" },
      { text: "second answer" },
    ]);
    await agent.send("run it");
    expect(agent.messages.some((message) => message.role === "tool")).toBe(true);
    const harnessNote = agent.messages.find(
      (message) => message.role === "user" && String(message.content).includes("[harness]"),
    );
    expect(harnessNote).toBeTruthy();

    const result = await agent.retry();
    expect(result.text).toBe("second answer");
    expect(agent.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(String(agent.messages[0]!.content)).toContain("run it");
    expect(agent.messages[1]).toMatchObject({ role: "assistant", content: "second answer" });

    const transcript = JSON.parse(readFileSync(join(agent.session.dir, "transcript.json"), "utf8")) as {
      items: unknown[];
    };
    expect(transcript.items).toHaveLength(2);
  });

  test("retry with no user message is an error", async () => {
    const { agent } = setup([]);
    await expect(agent.retry()).rejects.toThrow(/no user message/);
  });
});

