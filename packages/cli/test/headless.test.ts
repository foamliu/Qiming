import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

const ROOT = join(import.meta.dir, "..", "..", "..");

function tempRoot(): { cwd: string; home: string } {
  const root = mkdtempSync(join(tmpdir(), "qiming-cli-"));
  const cwd = join(root, "project");
  const home = join(root, "home");
  mkdirSync(cwd, { recursive: true });
  return { cwd, home };
}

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

async function runCli(
  args: string[],
  env: Record<string, string>,
  cwd: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn([process.execPath, join(ROOT, "packages/cli/src/index.ts"), ...args], {
    cwd,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdoutPromise = new Response(proc.stdout).text();
  const stderrPromise = new Response(proc.stderr).text();
  const timeout = Bun.sleep(30_000).then(() => {
    proc.kill();
    return -1;
  });
  const code = await Promise.race([proc.exited, timeout]);
  return { code, stdout: await stdoutPromise, stderr: await stderrPromise };
}

function sseResponse(chunks: string[]): Response {
  return new Response(`${chunks.join("\n\n")}\n\n`, { headers: { "content-type": "text/event-stream" } });
}

describe("qiming headless CLI", () => {
  test("prints the reply and exits cleanly", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () =>
        sseResponse([
          'data: {"choices":[{"delta":{"content":"Integration "}}]}',
          'data: {"choices":[{"delta":{"content":"works."}}]}',
        ]),
    });
    const { cwd, home } = tempRoot();
    try {
      const result = await runCli(["-p", "say hi"], childEnv(home, `http://127.0.0.1:${server.port}`), cwd);
      expect(result.code).toBe(0);
      expect(result.stdout.trim()).toBe("Integration works.");
      expect(result.stderr).not.toContain("error");
    } finally {
      server.stop(true);
    }
  }, 40_000);

  test("runs a bash tool call and writes the transcript", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: async (request) => {
        const body = (await request.json()) as { messages: Array<{ role: string }> };
        const sawTool = body.messages.some((message) => message.role === "tool");
        if (sawTool) {
          return sseResponse([
            'data: {"choices":[{"delta":{"content":"File created."},"finish_reason":"stop"}]}',
            'data: {"choices":[],"usage":{"prompt_tokens":20,"completion_tokens":4}}',
          ]);
        }
        return sseResponse([
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"bash","arguments":"{\\"command\\":\\"echo hi > made.txt\\"}"}}]},"finish_reason":"tool_calls"}]}',
          'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5}}',
        ]);
      },
    });
    const { cwd, home } = tempRoot();
    try {
      const result = await runCli(["-p", "create made.txt", "--json"], childEnv(home, `http://127.0.0.1:${server.port}`), cwd);
      expect(result.code).toBe(0);
      const events = result.stdout
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line) as { type: string; [key: string]: unknown });
      expect(events.some((event) => event.type === "tool-start" && event.name === "bash")).toBe(true);
      expect(events.some((event) => event.type === "tool-end" && event.exitCode === 0)).toBe(true);
      const done = events.find((event) => event.type === "done");
      expect(done?.status).toBe("done");
      expect(existsSync(join(cwd, "made.txt"))).toBe(true);

      const sessionRoot = join(home, "sessions");
      expect(existsSync(sessionRoot)).toBe(true);
      const sessionId = readdirSync(sessionRoot)[0]!;
      const transcript = readFileSync(join(sessionRoot, sessionId, "transcript.json"), "utf8");
      expect(transcript).toContain("create made.txt");
      expect(transcript).toContain("made.txt");
      expect(transcript).toContain("exit code 0");
    } finally {
      server.stop(true);
    }
  }, 60_000);

  test("--lang zh switches the prompt and the tool results to Chinese", async () => {
    const tools: string[] = [];
    const server = Bun.serve({
      port: 0,
      fetch: async (request) => {
        const body = (await request.json()) as { messages: Array<{ role: string }>; tools?: unknown[] };
        tools.push(JSON.stringify(body.tools ?? []));
        if (body.messages.some((message) => message.role === "tool")) {
          return sseResponse(['data: {"choices":[{"delta":{"content":"Done."},"finish_reason":"stop"}]}']);
        }
        return sseResponse([
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"bash","arguments":"{\\"command\\":\\"echo hi\\"}"}}]}}]}',
        ]);
      },
    });
    const { cwd, home } = tempRoot();
    try {
      const result = await runCli(
        ["-p", "run", "--lang", "zh", "--json"],
        childEnv(home, `http://127.0.0.1:${server.port}`),
        cwd,
      );
      expect(result.code).toBe(0);
      const sessionRoot = join(home, "sessions");
      const sessionId = readdirSync(sessionRoot)[0]!;
      const transcript = readFileSync(join(sessionRoot, sessionId, "transcript.json"), "utf8");
      expect(transcript).toContain("退出码 0");
      expect(tools.join("")).toContain("在工作目录里运行 shell 命令");
    } finally {
      server.stop(true);
    }
  }, 60_000);

  test("prints an error and a non-zero code when the key is rejected", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () => new Response(JSON.stringify({ error: { message: "nope" } }), { status: 401 }),
    });
    const { cwd, home } = tempRoot();
    try {
      const result = await runCli(["-p", "hi"], childEnv(home, `http://127.0.0.1:${server.port}`), cwd);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("401");
    } finally {
      server.stop(true);
    }
  }, 40_000);

  test("says why a run stopped when the turn cap is hit", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () =>
        sseResponse([
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":' +
            '{"name":"bash","arguments":"{\\"command\\":\\"echo hi\\"}"}}]}}]}',
        ]),
    });
    const { cwd, home } = tempRoot();
    try {
      const result = await runCli(
        ["-p", "go", "--max-turns", "1"],
        childEnv(home, `http://127.0.0.1:${server.port}`),
        cwd,
      );
      expect(result.code).toBe(1);
      expect(result.stdout.trim()).toBe("");
      expect(result.stderr).toContain("reached max_turns=1");
      expect(result.stderr).not.toContain("cannot start");
    } finally {
      server.stop(true);
    }
  }, 60_000);

  test("refuses a --cwd that is not a directory", async () => {
    const { cwd, home } = tempRoot();
    const missing = join(cwd, "no-such-dir");
    const result = await runCli(["-p", "hi", "--cwd", missing], childEnv(home, "http://127.0.0.1:9"), cwd);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(`not a directory: ${missing}`);
    expect(result.stdout).toBe("");
  }, 30_000);

  test("init writes a starter qiming.json once", async () => {
    const { cwd, home } = tempRoot();
    const first = await runCli(["init"], childEnv(home, "http://127.0.0.1:9"), cwd);
    expect(first.code).toBe(0);
    const file = JSON.parse(readFileSync(join(cwd, "qiming.json"), "utf8")) as Record<string, unknown>;
    expect(file.provider).toBe("openai");
    expect(file.statusLine).toBe(true);

    const second = await runCli(["init"], childEnv(home, "http://127.0.0.1:9"), cwd);
    expect(second.code).toBe(1);
    expect(second.stderr).toContain("already exists");
  }, 30_000);

  test("prints usage for --help", async () => {
    const { cwd, home } = tempRoot();
    const result = await runCli(["--help"], childEnv(home, "http://127.0.0.1:9"), cwd);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Usage");
    expect(result.stdout).toContain("--resume");
  }, 30_000);
});
