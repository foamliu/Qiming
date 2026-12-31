import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/**
 * One MCP server from mcp.json. A server is either a stdio child process (the default) or a
 * Streamable HTTP endpoint; `type: "http"` switches between them.
 */
export interface McpServerConfig {
  type?: "http";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  headers?: Record<string, string>;
  /** Per-request timeout for this server; --timeout on the command line still wins. */
  timeoutSeconds?: number;
}

export interface McpConfig {
  path: string;
  servers: Record<string, McpServerConfig>;
}

export class McpConfigError extends Error {}

/** mcp.json candidates in priority order; QIMING_MCP_CONFIG replaces all of them. */
export function mcpConfigCandidates(cwd: string, env: Record<string, string | undefined> = process.env): string[] {
  const explicit = env.QIMING_MCP_CONFIG?.trim();
  if (explicit) return [resolve(explicit)];
  const home = env.QIMING_HOME?.trim() || join(homedir(), ".qiming");
  return [join(cwd, "mcp.json"), join(cwd, ".qiming", "mcp.json"), join(home, "mcp.json")];
}

/** Load the first existing config; null when none exists. Throws McpConfigError on bad JSON or shape. */
export function loadMcpConfig(
  options: { cwd?: string; configPath?: string; env?: Record<string, string | undefined> } = {},
): McpConfig | null {
  const env = options.env ?? process.env;
  const cwd = resolve(options.cwd ?? process.cwd());
  const required = Boolean(options.configPath ?? env.QIMING_MCP_CONFIG?.trim());
  const candidates = options.configPath ? [resolve(options.configPath)] : mcpConfigCandidates(cwd, env);
  const path = candidates.find((candidate) => existsSync(candidate));
  if (!path) {
    if (required) throw new McpConfigError(`mcp config not found: ${candidates[0]}`);
    return null;
  }
  let parsed: unknown;
  try {
    // Windows editors often save UTF-8 with a BOM; JSON.parse does not skip it.
    parsed = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new McpConfigError(`cannot parse ${path}: ${(error as Error).message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new McpConfigError(`${path}: expected a JSON object`);
  }
  const servers = validateServers((parsed as { mcpServers?: unknown }).mcpServers, path, env);
  return { path, servers };
}

/** `${VAR}` and `${VAR:-fallback}` come from the environment, so tokens stay out of mcp.json. */
const ENV_REFERENCE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;

export function expandEnvVars(
  value: string,
  env: Record<string, string | undefined>,
  context: string,
): string {
  return value.replace(ENV_REFERENCE, (_match, name: string, fallback: string | undefined) => {
    const resolved = env[name];
    if (resolved !== undefined && resolved !== "") return resolved;
    if (fallback !== undefined) return fallback;
    throw new McpConfigError(`${context}: environment variable ${name} is not set`);
  });
}

function validateServers(
  raw: unknown,
  path: string,
  env: Record<string, string | undefined>,
): Record<string, McpServerConfig> {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new McpConfigError(`${path}: mcpServers must be an object`);
  }
  const servers: Record<string, McpServerConfig> = {};
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new McpConfigError(`${path}: mcpServers.${name} must be an object`);
    }
    const entry = value as Record<string, unknown>;
    const where = `mcpServers.${name}`;
    const context = `${path}: ${where}`;
    if (entry.type !== undefined && entry.type !== "stdio" && entry.type !== "http") {
      throw new McpConfigError(`${path}: ${where}.type must be "stdio" or "http"`);
    }
    if (entry.type === "http") {
      servers[name] = httpServer(entry, context, env);
      continue;
    }
    if (typeof entry.command !== "string" || !entry.command.trim()) {
      throw new McpConfigError(`${path}: ${where}.command must be a non-empty string`);
    }
    if (
      entry.args !== undefined &&
      (!Array.isArray(entry.args) || entry.args.some((arg) => typeof arg !== "string"))
    ) {
      throw new McpConfigError(`${path}: ${where}.args must be an array of strings`);
    }
    const childEnv: Record<string, string> = {};
    if (entry.env !== undefined) {
      if (!entry.env || typeof entry.env !== "object" || Array.isArray(entry.env)) {
        throw new McpConfigError(`${path}: ${where}.env must be an object of strings`);
      }
      for (const [key, item] of Object.entries(entry.env as Record<string, unknown>)) {
        if (typeof item !== "string") {
          throw new McpConfigError(`${path}: ${where}.env.${key} must be a string`);
        }
        childEnv[key] = expandEnvVars(item, env, `${context}.env.${key}`);
      }
    }
    if (entry.cwd !== undefined && typeof entry.cwd !== "string") {
      throw new McpConfigError(`${path}: ${where}.cwd must be a string`);
    }
    if (
      entry.timeoutSeconds !== undefined &&
      (typeof entry.timeoutSeconds !== "number" || !Number.isFinite(entry.timeoutSeconds) || entry.timeoutSeconds <= 0)
    ) {
      throw new McpConfigError(`${path}: ${where}.timeoutSeconds must be a positive number`);
    }
    servers[name] = {
      command: expandEnvVars(entry.command.trim(), env, `${context}.command`),
      ...(entry.args
        ? { args: (entry.args as string[]).map((arg) => expandEnvVars(arg, env, `${context}.args`)) }
        : {}),
      ...(entry.env ? { env: childEnv } : {}),
      ...(entry.cwd ? { cwd: expandEnvVars(entry.cwd, env, `${context}.cwd`) } : {}),
      ...(entry.timeoutSeconds ? { timeoutSeconds: entry.timeoutSeconds as number } : {}),
    };
  }
  return servers;
}

function httpServer(
  entry: Record<string, unknown>,
  context: string,
  env: Record<string, string | undefined>,
): McpServerConfig {
  if (typeof entry.url !== "string" || !entry.url.trim()) {
    throw new McpConfigError(`${context}.url must be a non-empty string`);
  }
  const url = expandEnvVars(entry.url.trim(), env, `${context}.url`);
  if (!/^https?:\/\//i.test(url)) {
    throw new McpConfigError(`${context}.url must start with http:// or https://`);
  }
  const headers: Record<string, string> = {};
  if (entry.headers !== undefined) {
    if (!entry.headers || typeof entry.headers !== "object" || Array.isArray(entry.headers)) {
      throw new McpConfigError(`${context}.headers must be an object of strings`);
    }
    for (const [key, item] of Object.entries(entry.headers as Record<string, unknown>)) {
      if (typeof item !== "string") {
        throw new McpConfigError(`${context}.headers.${key} must be a string`);
      }
      headers[key] = expandEnvVars(item, env, `${context}.headers.${key}`);
    }
  }
  return { type: "http", url, ...(entry.headers ? { headers } : {}) };
}
