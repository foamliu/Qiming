import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** One stdio MCP server from mcp.json. */
export interface McpServerConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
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
  const servers = validateServers((parsed as { mcpServers?: unknown }).mcpServers, path);
  return { path, servers };
}

function validateServers(raw: unknown, path: string): Record<string, McpServerConfig> {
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
    if (typeof entry.command !== "string" || !entry.command.trim()) {
      throw new McpConfigError(`${path}: mcpServers.${name}.command must be a non-empty string`);
    }
    if (
      entry.args !== undefined &&
      (!Array.isArray(entry.args) || entry.args.some((arg) => typeof arg !== "string"))
    ) {
      throw new McpConfigError(`${path}: mcpServers.${name}.args must be an array of strings`);
    }
    const env: Record<string, string> = {};
    if (entry.env !== undefined) {
      if (!entry.env || typeof entry.env !== "object" || Array.isArray(entry.env)) {
        throw new McpConfigError(`${path}: mcpServers.${name}.env must be an object of strings`);
      }
      for (const [key, item] of Object.entries(entry.env as Record<string, unknown>)) {
        if (typeof item !== "string") {
          throw new McpConfigError(`${path}: mcpServers.${name}.env.${key} must be a string`);
        }
        env[key] = item;
      }
    }
    if (entry.cwd !== undefined && typeof entry.cwd !== "string") {
      throw new McpConfigError(`${path}: mcpServers.${name}.cwd must be a string`);
    }
    servers[name] = {
      command: entry.command.trim(),
      ...(entry.args ? { args: entry.args as string[] } : {}),
      ...(entry.env ? { env } : {}),
      ...(entry.cwd ? { cwd: entry.cwd } : {}),
    };
  }
  return servers;
}
