import { resolve } from "node:path";

import { VERSION } from "../../cli/src/version.ts";
import { createMcpConnection, type McpConnection, type McpTool, type McpToolResult } from "./client.ts";
import { loadMcpConfig, McpConfigError, mcpConfigCandidates, type McpConfig } from "./config.ts";

export interface CliArgs {
  server?: string;
  tool?: string;
  assignments: string[];
  json?: string;
  raw: boolean;
  help: boolean;
  list: boolean;
  doctor: boolean;
  version: boolean;
  configPath?: string;
  timeoutSeconds?: number;
}

export interface CliIO {
  cwd?: string;
  env?: Record<string, string | undefined>;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
}

export const MAIN_HELP = `qiming-mcp — call MCP servers from a shell

Usage
  qiming-mcp --list                          list configured servers
  qiming-mcp <server> --help                 list a server's tools (one line each)
  qiming-mcp <server> <tool> --help          show a tool's description and JSON schema
  qiming-mcp <server> <tool> key=value ...   call a tool
  qiming-mcp <server> <tool> --json '{...}'  call a tool with one JSON object
  qiming-mcp doctor [server]                 start each server, handshake and report its tools

Options
  --json <object>      arguments as a single JSON object
  --raw                print the full MCP result as JSON
  --timeout <seconds>  per-request timeout (default 60; env QIMING_MCP_TIMEOUT_MS)
  --config <path>      use this mcp.json instead of the discovered one
  -v, --version
  -h, --help

Config
  mcp.json in the working directory, else .qiming/mcp.json in it, else ~/.qiming/mcp.json;
  QIMING_MCP_CONFIG overrides all of them. Shape (stdio server, or "type": "http" with a url):
  { "mcpServers": {
      "files": { "command": "npx", "args": ["-y", "server-filesystem", "/tmp"] },
      "remote": { "type": "http", "url": "https://example.com/mcp",
                  "headers": { "Authorization": "Bearer \${TOKEN}" } } } }
  \${VAR} and \${VAR:-fallback} in command, args, env, cwd, url and headers read the environment,
  so credentials stay out of mcp.json. "timeoutSeconds" sets a server's own timeout.

Output: text content on stdout; tool errors (isError) on stderr with exit code 1.
Exit codes: 0 ok, 1 tool error, 2 usage, config or server error.`;

export function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = { assignments: [], raw: false, help: false, list: false, doctor: false, version: false };
  const positionals: string[] = [];
  const next = (flag: string): string => {
    const value = argv[++i];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    return value;
  };
  let i = 0;
  for (; i < argv.length; i += 1) {
    const arg = argv[i]!;
    switch (arg) {
      case "-h":
      case "--help":
        args.help = true;
        break;
      case "-v":
      case "--version":
        args.version = true;
        break;
      case "--list":
        args.list = true;
        break;
      case "--raw":
        args.raw = true;
        break;
      case "--doctor":
        args.doctor = true;
        break;
      case "--json":
        args.json = next("--json");
        break;
      case "--config":
        args.configPath = next("--config");
        break;
      case "--timeout": {
        const value = Number(next("--timeout"));
        if (!Number.isFinite(value) || value <= 0) throw new Error("--timeout must be a positive number of seconds");
        args.timeoutSeconds = value;
        break;
      }
      default:
        if (arg.startsWith("-")) throw new Error(`unknown option ${arg}`);
        positionals.push(arg);
        break;
    }
  }
  args.server = positionals[0];
  args.tool = positionals[1];
  args.assignments = positionals.slice(2);
  // `qiming-mcp doctor [server]` reads better than a flag, so the word becomes the command.
  if (args.server === "doctor" && !args.doctor) {
    args.doctor = true;
    args.server = positionals[1];
    args.tool = undefined;
    args.assignments = [];
    args.help = false;
  }
  return args;
}

/** Merge --json with key=value pairs; values are parsed as JSON when possible, else kept as strings. */
export function buildToolArguments(args: CliArgs): Record<string, unknown> {
  let parsed: unknown = {};
  if (args.json !== undefined) {
    try {
      parsed = JSON.parse(args.json);
    } catch (error) {
      throw new Error(`--json is not valid JSON: ${(error as Error).message}`);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("--json must be a JSON object");
    }
  }
  const result: Record<string, unknown> = { ...(parsed as Record<string, unknown>) };
  for (const assignment of args.assignments) {
    const eq = assignment.indexOf("=");
    if (eq <= 0) throw new Error(`argument must look like key=value: ${assignment}`);
    const key = assignment.slice(0, eq);
    result[key] = parseValue(assignment.slice(eq + 1));
  }
  return result;
}

function parseValue(raw: string): unknown {
  if (raw === "") return "";
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

export function formatServerList(config: McpConfig): string {
  const names = Object.keys(config.servers).sort();
  if (!names.length) return `No servers configured in ${config.path}`;
  const width = Math.max(...names.map((name) => name.length));
  return names
    .map((name) => {
      const server = config.servers[name]!;
      const target = server.type === "http" ? server.url : [server.command, ...(server.args ?? [])].join(" ");
      return `${name.padEnd(width)}  ${target}`;
    })
    .join("\n");
}

export function formatToolList(serverName: string, tools: McpTool[]): string {
  if (!tools.length) return `No tools on ${serverName}`;
  const sorted = [...tools].sort((left, right) => left.name.localeCompare(right.name));
  const lines = sorted.map((tool) => {
    const parameters = argumentNames(tool);
    const summary = firstLine(tool.description);
    return `  ${tool.name}${parameters ? ` ${parameters}` : ""}${summary ? ` — ${summary}` : ""}`;
  });
  return `Tools on ${serverName} (${sorted.length}):\n${lines.join("\n")}`;
}

export function formatToolHelp(serverName: string, tool: McpTool): string {
  const lines = [`${serverName}: ${tool.name}`];
  if (tool.description) lines.push("", String(tool.description).trim());
  lines.push("", "Input schema:", JSON.stringify(tool.inputSchema ?? { type: "object" }, null, 2));
  return lines.join("\n");
}

export function formatToolResult(result: McpToolResult, raw: boolean): string {
  if (raw) return JSON.stringify(result, null, 2);
  const parts: string[] = [];
  for (const item of result.content ?? []) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (record.type === "text" && typeof record.text === "string") {
      parts.push(record.text);
    } else if (record.type === "image") {
      parts.push(`[image ${String(record.mimeType ?? "image")}]`);
    } else if (record.type === "resource") {
      const resource = record.resource as Record<string, unknown> | undefined;
      if (resource && typeof resource.text === "string") parts.push(resource.text);
      else parts.push(`[resource ${String(resource?.uri ?? "")}]`);
    } else {
      parts.push(JSON.stringify(record));
    }
  }
  if (!parts.length && result.structuredContent !== undefined) {
    parts.push(JSON.stringify(result.structuredContent, null, 2));
  }
  return parts.join("\n");
}

function argumentNames(tool: McpTool): string {
  const schema = tool.inputSchema;
  if (!schema || typeof schema !== "object") return "";
  const properties = schema.properties;
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) return "";
  const requiredRaw = schema.required;
  const required = new Set(
    Array.isArray(requiredRaw) ? requiredRaw.filter((key): key is string => typeof key === "string") : [],
  );
  return Object.keys(properties)
    .sort()
    .map((key) => (required.has(key) ? key : `${key}?`))
    .join(", ");
}

function firstLine(text: unknown, limit = 90): string {
  const line = String(text ?? "").trim().split(/\r?\n/)[0]!.trim();
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
}

function resolveTimeout(
  args: CliArgs,
  env: Record<string, string | undefined>,
  server?: { timeoutSeconds?: number },
): number {
  if (args.timeoutSeconds !== undefined) return Math.round(args.timeoutSeconds * 1000);
  if (server?.timeoutSeconds) return Math.round(server.timeoutSeconds * 1000);
  const raw = Number(env.QIMING_MCP_TIMEOUT_MS);
  if (Number.isFinite(raw) && raw > 0) return raw;
  return 60_000;
}

/** Start each server, handshake, list tools; report per-server timing and the failure reason. */
async function runDoctor(
  config: McpConfig,
  args: CliArgs,
  env: Record<string, string | undefined>,
  stdout: (text: string) => void,
  stderr: (text: string) => void,
): Promise<number> {
  const names = args.server ? [args.server] : Object.keys(config.servers).sort();
  if (!names.length) {
    stdout(`No servers configured in ${config.path}\n`);
    return 0;
  }
  let failures = 0;
  for (const name of names) {
    const serverConfig = config.servers[name];
    if (!serverConfig) {
      const known = Object.keys(config.servers).sort().join(", ") || "none";
      stderr(`qiming-mcp: unknown server "${name}" (configured: ${known})\n`);
      return 2;
    }
    const started = Date.now();
    let client: McpConnection | undefined;
    try {
      client = createMcpConnection(serverConfig, resolveTimeout(args, env, serverConfig));
      await client.initialize();
      const tools = await client.listTools();
      stdout(`${name}: ok — ${tools.length} tool${tools.length === 1 ? "" : "s"} in ${Date.now() - started}ms\n`);
    } catch (error) {
      failures += 1;
      stderr(`${name}: failed — ${(error as Error).message}\n`);
    } finally {
      client?.close();
    }
  }
  return failures ? 2 : 0;
}

export async function runCli(argv: string[], io: CliIO = {}): Promise<number> {
  const cwd = resolve(io.cwd ?? process.cwd());
  const env = io.env ?? process.env;
  const stdout = io.stdout ?? ((text: string) => process.stdout.write(text));
  const stderr = io.stderr ?? ((text: string) => process.stderr.write(text));

  let args: CliArgs;
  try {
    args = parseCliArgs(argv);
  } catch (error) {
    stderr(`${(error as Error).message}\n\n${MAIN_HELP}\n`);
    return 2;
  }
  if (args.version) {
    stdout(`${VERSION}\n`);
    return 0;
  }
  if (args.help && !args.server) {
    stdout(`${MAIN_HELP}\n`);
    return 0;
  }

  let config: McpConfig | null;
  try {
    config = loadMcpConfig({ cwd, configPath: args.configPath, env });
  } catch (error) {
    if (error instanceof McpConfigError) {
      stderr(`qiming-mcp: ${error.message}\n`);
      return 2;
    }
    throw error;
  }

  if (args.doctor) {
    if (!config) {
      const checked = mcpConfigCandidates(cwd, env).join(", ");
      stderr(`qiming-mcp: no mcp.json found (looked in ${checked}); set QIMING_MCP_CONFIG or pass --config\n`);
      return 2;
    }
    return runDoctor(config, args, env, stdout, stderr);
  }

  if (args.list || !args.server) {
    if (!config) {
      const checked = mcpConfigCandidates(cwd, env).join(", ");
      stdout(`No MCP servers configured (looked in ${checked})\n`);
      return 0;
    }
    stdout(`${formatServerList(config)}\n`);
    return 0;
  }

  if (!config) {
    const checked = mcpConfigCandidates(cwd, env).join(", ");
    stderr(`qiming-mcp: no mcp.json found (looked in ${checked}); set QIMING_MCP_CONFIG or pass --config\n`);
    return 2;
  }
  const serverConfig = config.servers[args.server];
  if (!serverConfig) {
    const names = Object.keys(config.servers).sort().join(", ") || "none";
    stderr(`qiming-mcp: unknown server "${args.server}" (configured: ${names})\n`);
    return 2;
  }
  if (!args.tool && !args.help) {
    stderr(`qiming-mcp: missing tool; try "qiming-mcp ${args.server} --help"\n`);
    return 2;
  }
  let toolArgs: Record<string, unknown> = {};
  if (args.tool && !args.help) {
    try {
      toolArgs = buildToolArguments(args);
    } catch (error) {
      stderr(`qiming-mcp: ${(error as Error).message}\n`);
      return 2;
    }
  }

  let client: McpConnection;
  try {
    client = createMcpConnection(serverConfig, resolveTimeout(args, env, serverConfig));
  } catch (error) {
    const target = serverConfig.type === "http" ? serverConfig.url : serverConfig.command;
    stderr(`qiming-mcp: cannot start ${target}: ${(error as Error).message}\n`);
    return 2;
  }
  try {
    await client.initialize();
    if (args.help && !args.tool) {
      stdout(`${formatToolList(args.server, await client.listTools())}\n`);
      return 0;
    }
    if (args.help) {
      const tools = await client.listTools();
      const tool = tools.find((item) => item.name === args.tool);
      if (!tool) {
        const names = tools.map((item) => item.name).sort().join(", ") || "none";
        stderr(`qiming-mcp: unknown tool "${args.tool}" on ${args.server} (tools: ${names})\n`);
        return 2;
      }
      stdout(`${formatToolHelp(args.server, tool)}\n`);
      return 0;
    }
    const result = await client.callTool(args.tool!, toolArgs);
    const text = formatToolResult(result, args.raw);
    if (result.isError) {
      if (text) stderr(`${text}\n`);
      return 1;
    }
    if (text) stdout(`${text}\n`);
    return 0;
  } catch (error) {
    stderr(`qiming-mcp: ${(error as Error).message}\n`);
    return 2;
  } finally {
    client.close();
  }
}
