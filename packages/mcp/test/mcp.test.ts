import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import {
  buildToolArguments,
  formatToolList,
  formatToolResult,
  parseCliArgs,
  runCli,
} from "../src/cli.ts";
import { loadMcpConfig, McpConfigError, mcpConfigCandidates } from "../src/config.ts";
import { sseMessages } from "../src/client.ts";

const FAKE_SERVER = join(import.meta.dir, "fake-server.ts");

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "qiming-mcp-test-"));
}

function writeConfig(dir: string, servers: Record<string, unknown>, name = "mcp.json"): string {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify({ mcpServers: servers }));
  return path;
}

function fakeServers(): Record<string, unknown> {
  return { fake: { command: process.execPath, args: [FAKE_SERVER] } };
}

async function run(
  argv: string[],
  options: { cwd?: string; configPath?: string; env?: Record<string, string> } = {},
) {
  let stdout = "";
  let stderr = "";
  const code = await runCli(argv, {
    cwd: options.cwd ?? process.cwd(),
    env: {
      QIMING_HOME: join(tmpdir(), "qiming-mcp-empty-home"),
      QIMING_MCP_CONFIG: options.configPath ?? "",
      QIMING_MCP_TIMEOUT_MS: "10000",
      ...(options.env ?? {}),
    },
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
  });
  return { code, stdout, stderr };
}

describe("mcp config", () => {
  test("candidates prefer the working directory and QIMING_MCP_CONFIG wins", () => {
    const dir = tempDir();
    expect(mcpConfigCandidates(dir, { QIMING_HOME: join(dir, "home") })).toEqual([
      join(dir, "mcp.json"),
      join(dir, ".qiming", "mcp.json"),
      join(dir, "home", "mcp.json"),
    ]);
    const custom = join(dir, "custom.json");
    expect(mcpConfigCandidates(dir, { QIMING_MCP_CONFIG: custom })).toEqual([custom]);
  });

  test("loads servers and reports shape errors", () => {
    const dir = tempDir();
    const path = writeConfig(dir, {
      fake: { command: "bun", args: ["server.ts"], env: { TOKEN: "x" }, cwd: "/tmp" },
    });
    const config = loadMcpConfig({ configPath: path });
    expect(config?.servers.fake).toEqual({
      command: "bun",
      args: ["server.ts"],
      env: { TOKEN: "x" },
      cwd: "/tmp",
    });

    const missingCommand = join(dir, "bad.json");
    writeFileSync(missingCommand, JSON.stringify({ mcpServers: { bad: { args: [] } } }));
    expect(() => loadMcpConfig({ configPath: missingCommand })).toThrow(McpConfigError);

    const badArgs = join(dir, "bad-args.json");
    writeFileSync(badArgs, JSON.stringify({ mcpServers: { bad: { command: "x", args: "nope" } } }));
    expect(() => loadMcpConfig({ configPath: badArgs })).toThrow(/args must be an array/);

    const badJson = join(dir, "broken.json");
    writeFileSync(badJson, "{ not json");
    expect(() => loadMcpConfig({ configPath: badJson })).toThrow(/cannot parse/);

    // Windows editors often save UTF-8 with a BOM.
    const withBom = join(dir, "bom.json");
    writeFileSync(withBom, `\uFEFF${JSON.stringify({ mcpServers: { bom: { command: "bun" } } })}`);
    expect(loadMcpConfig({ configPath: withBom })?.servers.bom?.command).toBe("bun");
  });

  test("missing explicit config is an error, missing defaults are null", () => {
    const dir = tempDir();
    expect(loadMcpConfig({ cwd: dir, env: { QIMING_HOME: join(dir, "home") } })).toBeNull();
    expect(() => loadMcpConfig({ configPath: join(dir, "absent.json") })).toThrow(/not found/);
  });
});

describe("mcp cli arguments", () => {
  test("parses server, tool, assignments and flags", () => {
    expect(parseCliArgs(["fake", "echo", "message=hi", "--raw"])).toEqual({
      server: "fake",
      tool: "echo",
      assignments: ["message=hi"],
      raw: true,
      help: false,
      list: false,
      doctor: false,
      version: false,
    });
    expect(parseCliArgs(["fake", "--help"]).help).toBe(true);
    expect(parseCliArgs(["--timeout", "2.5", "fake", "slow"]).timeoutSeconds).toBe(2.5);
    expect(() => parseCliArgs(["--nope"])).toThrow(/unknown option/);
    expect(() => parseCliArgs(["fake", "echo", "--timeout", "0"])).toThrow(/positive number/);
    expect(() => parseCliArgs(["fake", "--json"])).toThrow(/needs a value/);
  });

  test("doctor is a command, with an optional server name", () => {
    const all = parseCliArgs(["doctor"]);
    expect(all.doctor).toBe(true);
    expect(all.server).toBeUndefined();
    const one = parseCliArgs(["doctor", "fake", "extra"]);
    expect(one.doctor).toBe(true);
    expect(one.server).toBe("fake");
    expect(one.tool).toBeUndefined();
    expect(one.assignments).toEqual([]);
    expect(parseCliArgs(["--doctor"]).doctor).toBe(true);
  });

  test("builds arguments from key=value pairs and --json", () => {
    expect(buildToolArguments(parseCliArgs(["s", "t", "a=2", "b=true", "c=hello", "d="]))).toEqual({
      a: 2,
      b: true,
      c: "hello",
      d: "",
    });
    expect(buildToolArguments(parseCliArgs(["s", "t", "--json", '{"a":{"nested":[1,2]}}', "extra=1"]))).toEqual({
      a: { nested: [1, 2] },
      extra: 1,
    });
    expect(() => buildToolArguments(parseCliArgs(["s", "t", "--json", "[1]"]))).toThrow(/JSON object/);
    expect(() => buildToolArguments(parseCliArgs(["s", "t", "not-a-pair"]))).toThrow(/key=value/);
  });

  test("formats tool lists compactly with argument names", () => {
    const text = formatToolList("fake", [
      { name: "zeta", description: "Last\nsecond line" },
      {
        name: "alpha",
        description: "First.",
        inputSchema: { type: "object", properties: { b: { type: "string" }, a: { type: "string" } }, required: ["a"] },
      },
    ]);
    expect(text).toBe("Tools on fake (2):\n  alpha a, b? — First.\n  zeta — Last");
  });

  test("formats results as text, placeholders or raw JSON", () => {
    expect(formatToolResult({ content: [{ type: "text", text: "one" }, { type: "text", text: "two" }] }, false)).toBe(
      "one\ntwo",
    );
    expect(formatToolResult({ content: [{ type: "image", mimeType: "image/png" }] }, false)).toBe("[image image/png]");
    expect(formatToolResult({ content: [], structuredContent: { ok: true } }, false)).toContain('"ok": true');
    const raw = formatToolResult({ content: [{ type: "text", text: "x" }], isError: true }, true);
    expect(raw).toContain('"isError": true');
  });
});

describe("qiming-mcp end to end", () => {
  test("--list prints configured servers without starting them", async () => {
    const dir = tempDir();
    const configPath = writeConfig(dir, fakeServers());
    const result = await run(["--list"], { configPath });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("fake");
    expect(result.stdout).toContain("fake-server.ts");
  });

  test("server --help lists every tool across pages", async () => {
    const dir = tempDir();
    const configPath = writeConfig(dir, fakeServers());
    const result = await run(["fake", "--help"], { configPath });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Tools on fake (5):");
    expect(result.stdout).toContain("echo message — Echo a message back.");
    expect(result.stdout).toContain("add a, b — Add two numbers.");
    expect(result.stdout).toContain("slow");
    expect(result.stdout).not.toContain("second line");
  });

  test("tool --help prints the description and input schema", async () => {
    const dir = tempDir();
    const configPath = writeConfig(dir, fakeServers());
    const result = await run(["fake", "add", "--help"], { configPath });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("fake: add");
    expect(result.stdout).toContain("Add two numbers.");
    expect(result.stdout).toContain('"required"');
  });

  test("calls a tool with key=value pairs and coerces numbers", async () => {
    const dir = tempDir();
    const configPath = writeConfig(dir, fakeServers());
    const result = await run(["fake", "add", "a=2", "b=3.5"], { configPath });
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("5.5\n");
  });

  test("calls a tool with --json and with --raw", async () => {
    const dir = tempDir();
    const configPath = writeConfig(dir, fakeServers());
    const echo = await run(["fake", "echo", "--json", '{"message":"hi there"}'], { configPath });
    expect(echo.code).toBe(0);
    expect(echo.stdout).toBe("echo:hi there\n");

    const raw = await run(["fake", "json", "--raw"], { configPath });
    expect(raw.code).toBe(0);
    const parsed = JSON.parse(raw.stdout) as { structuredContent?: { ok?: boolean } };
    expect(parsed.structuredContent?.ok).toBe(true);

    const structured = await run(["fake", "json"], { configPath });
    expect(structured.code).toBe(0);
    expect(structured.stdout).toContain('"ok": true');
  });

  test("tool errors go to stderr with exit code 1", async () => {
    const dir = tempDir();
    const configPath = writeConfig(dir, fakeServers());
    const result = await run(["fake", "fail"], { configPath });
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("boom");
  });

  test("usage, config and server errors exit with code 2", async () => {
    const dir = tempDir();
    const configPath = writeConfig(dir, fakeServers());
    const unknownServer = await run(["nope", "--help"], { configPath });
    expect(unknownServer.code).toBe(2);
    expect(unknownServer.stderr).toContain('unknown server "nope"');

    const missingTool = await run(["fake"], { configPath });
    expect(missingTool.code).toBe(2);
    expect(missingTool.stderr).toContain("missing tool");

    const unknownTool = await run(["fake", "nope"], { configPath });
    expect(unknownTool.code).toBe(2);
    expect(unknownTool.stderr).toContain("unknown tool");

    const empty = tempDir();
    const noConfig = await run(["fake", "echo", "message=hi"], { cwd: empty });
    expect(noConfig.code).toBe(2);
    expect(noConfig.stderr).toContain("no mcp.json found");

    const badOption = await run(["--bogus"], { configPath });
    expect(badOption.code).toBe(2);
    expect(badOption.stderr).toContain("unknown option");
  });

  test("--help and --version need no config; an empty --list explains itself", async () => {
    const dir = tempDir();
    expect((await run(["--help"], { cwd: dir })).stdout).toContain("Usage");
    // The CLI prints the version from packages/cli/src/version.ts, whatever the release number is.
    const { VERSION } = await import("../../cli/src/version.ts");
    expect((await run(["--version"], { cwd: dir })).stdout).toBe(`${VERSION}\n`);
    const list = await run(["--list"], { cwd: dir });
    expect(list.code).toBe(0);
    expect(list.stdout).toContain("No MCP servers configured");
  });

  test("a Windows .cmd server runs through cmd.exe", async () => {
    if (process.platform !== "win32") return;
    const dir = tempDir();
    const wrapper = join(dir, "fake-server.cmd");
    writeFileSync(wrapper, `@echo off\r\n"${process.execPath}" "${FAKE_SERVER}"\r\n`);
    const configPath = writeConfig(dir, { cmdfake: { command: wrapper } });
    const result = await run(["cmdfake", "echo", "message=win"], { configPath });
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("echo:win\n");
  }, 20_000);

  test("a server command that cannot start is a readable error", async () => {
    const dir = tempDir();
    const configPath = writeConfig(dir, {
      broken: { command: "definitely-not-a-real-mcp-binary-xyz", args: [] },
    });
    const result = await run(["broken", "--help"], { configPath });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("cannot start");
    expect(result.stderr).not.toContain("at spawn");
  }, 20_000);

  test("a slow tool times out via --timeout", async () => {
    const dir = tempDir();
    const configPath = writeConfig(dir, fakeServers());
    const result = await run(["fake", "slow", "--timeout", "0.2"], { configPath });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("timed out");
  }, 20_000);

  test("a server's own timeoutSeconds applies when --timeout is absent", async () => {
    const dir = tempDir();
    const configPath = writeConfig(dir, {
      fake: { command: process.execPath, args: [FAKE_SERVER], timeoutSeconds: 0.2 },
    });
    const result = await run(["fake", "slow"], { configPath });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("timed out");
  }, 20_000);

  test("doctor reports each server's tools and the reason a server failed", async () => {
    const dir = tempDir();
    const configPath = writeConfig(dir, {
      ...fakeServers(),
      broken: { command: "definitely-not-a-real-mcp-binary-xyz", args: [] },
    });
    const all = await run(["doctor"], { configPath });
    expect(all.code).toBe(2);
    expect(all.stdout).toContain("fake: ok — 5 tools in ");
    expect(all.stderr).toContain("broken: failed — cannot start");

    const one = await run(["doctor", "fake"], { configPath });
    expect(one.code).toBe(0);
    expect(one.stderr).toBe("");
    expect(one.stdout).toMatch(/^fake: ok — 5 tools in \d+ms/);

    const unknown = await run(["doctor", "nope"], { configPath });
    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toContain('unknown server "nope"');

    const empty = tempDir();
    const noConfig = await run(["doctor"], { cwd: empty });
    expect(noConfig.code).toBe(2);
    expect(noConfig.stderr).toContain("no mcp.json found");
  }, 20_000);
});

describe("mcp config environment references", () => {
  test("${VAR} and ${VAR:-fallback} expand in every string field", () => {
    const dir = tempDir();
    const path = writeConfig(dir, {
      env: {
        command: "${BUN_BIN}",
        args: ["${FILES_DIR:-/tmp}", "literal"],
        env: { TOKEN: "${TOKEN}" },
        cwd: "${HOME_DIR}",
      },
      remote: {
        type: "http",
        url: "https://${HOST}/mcp",
        headers: { Authorization: "Bearer ${TOKEN}", "X-Opt": "${MISSING:-none}" },
      },
    });
    const config = loadMcpConfig({
      configPath: path,
      env: { BUN_BIN: "bun", TOKEN: "s3cret", HOME_DIR: "/work", HOST: "example.com" },
    });
    expect(config?.servers.env).toEqual({
      command: "bun",
      args: ["/tmp", "literal"],
      env: { TOKEN: "s3cret" },
      cwd: "/work",
    });
    expect(config?.servers.remote).toEqual({
      type: "http",
      url: "https://example.com/mcp",
      headers: { Authorization: "Bearer s3cret", "X-Opt": "none" },
    });
  });

  test("a missing reference names the variable and the field", () => {
    const dir = tempDir();
    const path = writeConfig(dir, { files: { command: "bun", env: { TOKEN: "${TOKEN}" } } });
    expect(() => loadMcpConfig({ configPath: path, env: {} })).toThrow(
      /mcpServers\.files\.env\.TOKEN: environment variable TOKEN is not set/,
    );
  });

  test("http servers need an http(s) url and string headers", () => {
    const dir = tempDir();
    const noUrl = writeConfig(dir, { remote: { type: "http" } }, "a.json");
    expect(() => loadMcpConfig({ configPath: noUrl })).toThrow(/\.url must be a non-empty string/);
    const badUrl = writeConfig(dir, { remote: { type: "http", url: "ftp://x" } }, "b.json");
    expect(() => loadMcpConfig({ configPath: badUrl })).toThrow(/must start with http/);
    const badHeaders = writeConfig(dir, { remote: { type: "http", url: "https://x", headers: [] } }, "c.json");
    expect(() => loadMcpConfig({ configPath: badHeaders })).toThrow(/headers must be an object/);
    const badType = writeConfig(dir, { weird: { type: "grpc", command: "x" } }, "d.json");
    expect(() => loadMcpConfig({ configPath: badType })).toThrow(/type must be "stdio" or "http"/);
  });

  test("sseMessages keeps one payload per data block", () => {
    const body = 'event: message\ndata: {"id":1}\n\ndata: {"id":2}\r\ndata: more\r\n\r\n';
    expect(sseMessages(body)).toEqual(['{"id":1}', '{"id":2}\nmore']);
  });
});

describe("mcp http transport", () => {
  test("lists tools and calls one over Streamable HTTP, JSON and SSE", async () => {
    const seen: { session: string | null; protocol: string | null; auth: string | null }[] = [];
    const server = Bun.serve({
      port: 0,
      async fetch(request) {
        const message = (await request.json()) as {
          id?: number;
          method?: string;
          params?: Record<string, unknown>;
        };
        seen.push({
          session: request.headers.get("mcp-session-id"),
          protocol: request.headers.get("mcp-protocol-version"),
          auth: request.headers.get("authorization"),
        });
        if (message.id === undefined) return new Response(null, { status: 202 });
        if (message.method === "initialize") {
          return Response.json(
            {
              jsonrpc: "2.0",
              id: message.id,
              result: {
                protocolVersion: "2025-06-18",
                capabilities: { tools: {} },
                serverInfo: { name: "http-fake", version: "1.0.0" },
              },
            },
            { headers: { "mcp-session-id": "session-1" } },
          );
        }
        if (message.method === "tools/list") {
          // Answer through SSE, the other half of the Streamable HTTP contract.
          const payload = {
            jsonrpc: "2.0",
            id: message.id,
            result: {
              tools: [
                {
                  name: "echo",
                  description: "Echo a message back.",
                  inputSchema: {
                    type: "object",
                    properties: { message: { type: "string" } },
                    required: ["message"],
                  },
                },
              ],
            },
          };
          return new Response(`event: message\ndata: ${JSON.stringify(payload)}\n\n`, {
            headers: { "content-type": "text/event-stream" },
          });
        }
        if (message.method === "tools/call") {
          if (message.params?.name === "fail") {
            return Response.json({
              jsonrpc: "2.0",
              id: message.id,
              result: { content: [{ type: "text", text: "http boom" }], isError: true },
            });
          }
          const args = (message.params?.arguments ?? {}) as { message?: string };
          return Response.json({
            jsonrpc: "2.0",
            id: message.id,
            result: { content: [{ type: "text", text: `http:${String(args.message)}` }] },
          });
        }
        return Response.json({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "nope" } });
      },
    });
    try {
      const dir = tempDir();
      const configPath = writeConfig(dir, {
        remote: {
          type: "http",
          url: `http://127.0.0.1:${server.port}/mcp`,
          headers: { Authorization: "Bearer ${TOKEN}" },
        },
      });
      const env = { TOKEN: "tok" };

      const list = await run(["remote", "--help"], { configPath, env });
      expect(list.code).toBe(0);
      expect(list.stdout).toContain("Tools on remote (1):");
      expect(list.stdout).toContain("echo message — Echo a message back.");

      const call = await run(["remote", "echo", "message=hi"], { configPath, env });
      expect(call.code).toBe(0);
      expect(call.stdout).toBe("http:hi\n");

      const failure = await run(["remote", "fail"], { configPath, env });
      expect(failure.code).toBe(1);
      expect(failure.stderr).toContain("http boom");

      // The session id from initialize rides every later request, and so do the configured headers.
      expect(seen.every((entry) => entry.auth === "Bearer tok")).toBe(true);
      expect(seen.every((entry) => entry.protocol === "2025-06-18")).toBe(true);
      const afterInit = seen.filter((entry) => entry.session !== null);
      expect(afterInit.length).toBeGreaterThan(0);
      expect(afterInit.every((entry) => entry.session === "session-1")).toBe(true);
    } finally {
      server.stop(true);
    }
  }, 20_000);

  test("--list shows the url of an http server", async () => {
    const dir = tempDir();
    const configPath = writeConfig(dir, { remote: { type: "http", url: "https://mcp.example.com/mcp" } });
    const result = await run(["--list"], { configPath });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("https://mcp.example.com/mcp");
  });

  test("an unreachable http server is a readable error", async () => {
    const dir = tempDir();
    // Port 9 is the discard port; nothing speaks MCP there.
    const configPath = writeConfig(dir, { remote: { type: "http", url: "http://127.0.0.1:9/mcp" } });
    const result = await run(["remote", "--help"], { configPath });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("cannot reach");
  }, 20_000);
});
