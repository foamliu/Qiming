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
    expect(tool.role === "tool" && tool.content).toMatch(/\[exit 0, [\d.]+s\]/);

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
    expect(tool.role === "tool" && tool.content).toContain('missing or invalid argument "command"');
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
});

