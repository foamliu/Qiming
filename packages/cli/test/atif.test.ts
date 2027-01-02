import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { buildAtif, type AtifDocument, type TimedEvent } from "../src/atif.ts";

const options = {
  sessionId: "sess-1",
  agentName: "qiming",
  agentVersion: "0.2.0",
  modelName: "fake-model",
  provider: "openai",
  cwd: "/work",
  systemPrompt: "You are testing.",
};

describe("buildAtif", () => {
  test("turns tool calls and results into one agent step per turn", () => {
    const events: TimedEvent[] = [
      { at: 1_000, event: { type: "turn-start", turn: 1 } },
      { at: 1_100, event: { type: "reasoning-delta", delta: "check " } },
      { at: 1_101, event: { type: "reasoning-delta", delta: "files" } },
      { at: 1_200, event: { type: "text-delta", delta: "Listing " } },
      { at: 1_201, event: { type: "text-delta", delta: "files." } },
      { at: 1_300, event: { type: "tool-start", name: "bash", args: { command: "ls" } } },
      { at: 1_400, event: { type: "tool-end", name: "bash", exitCode: 0, durationMs: 100, result: "a.txt\nexit 0" } },
      {
        at: 2_000,
        event: {
          type: "turn-end",
          turn: 1,
          usage: { inputTokens: 10, outputTokens: 5, cachedTokens: 2, reasoningTokens: 3 },
          contextTokens: 15,
          costUsd: 0.01,
          elapsedMs: 1000,
        },
      },
      { at: 2_100, event: { type: "turn-start", turn: 2 } },
      { at: 2_200, event: { type: "text-delta", delta: "Done." } },
      {
        at: 2_500,
        event: {
          type: "turn-end",
          turn: 2,
          usage: { inputTokens: 20, outputTokens: 4, cachedTokens: 0, reasoningTokens: 0 },
          contextTokens: 24,
          costUsd: 0.03,
          elapsedMs: 400,
        },
      },
      { at: 2_600, event: { type: "done", text: "Done.", status: "done" } },
    ];
    const doc = buildAtif("list the files", events, options);

    expect(doc.schema_version).toBe("ATIF-v1.7");
    expect(doc.session_id).toBe("sess-1");
    expect(doc.agent).toEqual({ name: "qiming", version: "0.2.0", model_name: "fake-model" });
    expect(doc.steps.map((step) => step.source)).toEqual(["system", "user", "agent", "agent"]);
    expect(doc.steps.map((step) => step.step_id)).toEqual([1, 2, 3, 4]);

    const step = doc.steps[2]!;
    expect(step.message).toBe("Listing files.");
    expect(step.reasoning_content).toBe("check files");
    expect(step.tool_calls?.[0]).toMatchObject({ function_name: "bash", arguments: { command: "ls" } });
    const callId = step.tool_calls?.[0]?.tool_call_id;
    expect(step.observation?.results[0]).toMatchObject({ source_call_id: callId, content: "a.txt\nexit 0" });
    expect(step.observation?.results[0]?.extra).toMatchObject({ exit_code: 0, duration_ms: 100 });
    expect(step.metrics).toMatchObject({
      prompt_tokens: 10,
      completion_tokens: 5,
      cached_tokens: 2,
      cost_usd: 0.01,
      extra: { reasoning_tokens: 3 },
    });

    // turn-end carries the session total, so the second step records only its own slice.
    expect(doc.steps[3]!.metrics).toMatchObject({ prompt_tokens: 20, completion_tokens: 4, cost_usd: 0.02 });
    expect(doc.steps[3]!.tool_calls).toBeUndefined();
    expect(doc.final_metrics).toEqual({
      total_prompt_tokens: 30,
      total_completion_tokens: 9,
      total_cached_tokens: 2,
      total_cost_usd: 0.03,
      total_steps: 4,
    });
  });

  test("keeps a step whose turn never ended", () => {
    const events: TimedEvent[] = [
      { at: 1_000, event: { type: "turn-start", turn: 1 } },
      { at: 1_100, event: { type: "text-delta", delta: "partial" } },
      { at: 1_200, event: { type: "done", text: "partial", status: "aborted" } },
    ];
    const doc = buildAtif("go", events, { ...options, systemPrompt: "" });
    expect(doc.steps.map((step) => step.source)).toEqual(["user", "agent"]);
    expect(doc.steps[1]!.message).toBe("partial");
    expect(doc.steps[1]!.metrics).toBeUndefined();
    expect("total_cost_usd" in doc.final_metrics).toBe(false);
  });
});


function tempRoot(): { cwd: string; home: string } {
  const root = mkdtempSync(join(tmpdir(), "qiming-atif-"));
  const cwd = join(root, "project");
  const home = join(root, "home");
  mkdirSync(cwd, { recursive: true });
  return { cwd, home };
}

const ROOT = join(import.meta.dir, "..", "..", "..");

function childEnv(home: string, base: string): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    SystemRoot: process.env.SystemRoot ?? "",
    TEMP: process.env.TEMP ?? tmpdir(),
    TMP: process.env.TMP ?? tmpdir(),
    USERPROFILE: process.env.USERPROFILE ?? "",
    NO_COLOR: "1",
    QIMING_HOME: home,
    QIMING_PROVIDER: "openai",
    QIMING_MODEL: "fake-model",
    QIMING_API_KEY: "test-key",
    QIMING_API_BASE: `${base}/v1`,
  };
}

function sse(text: string): Response {
  return new Response(`${text}\n\n`, { headers: { "content-type": "text/event-stream" } });
}

describe("--atif", () => {
  test("writes an ATIF trajectory next to the run", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: async (request) => {
        const body = (await request.json()) as { messages: Array<{ role: string }> };
        if (body.messages.some((message) => message.role === "tool")) {
          return sse(
            'data: {"choices":[{"delta":{"content":"File created."},"finish_reason":"stop"}]}\n\n' +
              'data: {"choices":[],"usage":{"prompt_tokens":20,"completion_tokens":4}}',
          );
        }
        return sse(
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"bash","arguments":"{\\"command\\":\\"echo hi\\"}"}}]}}]}\n\n' +
            'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5}}',
        );
      },
    });
    const { cwd, home } = tempRoot();
    const target = join(cwd, "trajectory.atif.json");
    try {
      const proc = Bun.spawn(
        [process.execPath, join(ROOT, "packages/cli/src/index.ts"), "-p", "say hi", "--atif", target],
        { cwd, env: childEnv(home, `http://127.0.0.1:${server.port}`), stdout: "pipe", stderr: "pipe" },
      );
      expect(await proc.exited).toBe(0);
      expect(existsSync(target)).toBe(true);

      const doc = JSON.parse(readFileSync(target, "utf8")) as AtifDocument;
      expect(doc.schema_version).toBe("ATIF-v1.7");
      expect(doc.steps[0]!.source).toBe("system");
      expect(doc.steps[0]!.message).toContain("bash");
      expect(doc.steps[1]).toMatchObject({ source: "user", message: "say hi" });
      const agentSteps = doc.steps.filter((step) => step.source === "agent");
      expect(agentSteps).toHaveLength(2);
      expect(agentSteps[0]!.tool_calls?.[0]?.arguments).toEqual({ command: "echo hi" });
      expect(agentSteps[0]!.observation?.results[0]?.content).toContain("exit code 0");
      expect(agentSteps[1]!.message).toBe("File created.");
      expect(doc.final_metrics.total_steps).toBe(doc.steps.length);
      expect(doc.final_metrics.total_prompt_tokens).toBe(30);
    } finally {
      server.stop(true);
    }
  }, 60_000);

  test("writes a trajectory named without a directory, as --help shows", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () => sse('data: {"choices":[{"delta":{"content":"Done."},"finish_reason":"stop"}]}'),
    });
    const { cwd, home } = tempRoot();
    try {
      // A bare file name makes dirname() return "."; mkdirSync(".") throws EEXIST on Windows.
      const proc = Bun.spawn(
        [process.execPath, join(ROOT, "packages/cli/src/index.ts"), "-p", "say hi", "--atif", "run.atif.json"],
        { cwd, env: childEnv(home, `http://127.0.0.1:${server.port}`), stdout: "pipe", stderr: "pipe" },
      );
      const stderr = new Response(proc.stderr).text();
      expect(await proc.exited).toBe(0);
      expect(await stderr).toBe("");
      expect(existsSync(join(cwd, "run.atif.json"))).toBe(true);
      const doc = JSON.parse(readFileSync(join(cwd, "run.atif.json"), "utf8")) as AtifDocument;
      expect(doc.steps.some((step) => step.message === "say hi")).toBe(true);
    } finally {
      server.stop(true);
    }
  }, 60_000);
});
