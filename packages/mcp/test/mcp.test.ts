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

async function run(argv: string[], options: { cwd?: string; configPath?: string } = {}) {
  let stdout = "";
  let stderr = "";
  const code = await runCli(argv, {
    cwd: options.cwd ?? process.cwd(),
    env: {
      QIMING_HOME: join(tmpdir(), "qiming-mcp-empty-home"),
      QIMING_MCP_CONFIG: options.configPath ?? "",
      QIMING_MCP_TIMEOUT_MS: "10000",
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
      version: false,
    });
    expect(parseCliArgs(["fake", "--help"]).help).toBe(true);
    expect(parseCliArgs(["--timeout", "2.5", "fake", "slow"]).timeoutSeconds).toBe(2.5);
    expect(() => parseCliArgs(["--nope"])).toThrow(/unknown option/);
    expect(() => parseCliArgs(["fake", "echo", "--timeout", "0"])).toThrow(/positive number/);
    expect(() => parseCliArgs(["fake", "--json"])).toThrow(/needs a value/);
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
    expect((await run(["--version"], { cwd: dir })).stdout).toBe("0.1.0\n");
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
});
