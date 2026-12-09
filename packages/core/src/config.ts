import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import type { Pricing, ProviderName, QimingConfig } from "./types.ts";

export class ConfigError extends Error {}

/** Fields a qiming.json may set. Unknown keys are rejected so a typo cannot silently do nothing. */
export interface ConfigFile {
  provider?: ProviderName;
  model?: string;
  apiBase?: string;
  apiKeyEnv?: string;
  apiKey?: string;
  anthropicVersion?: string;
  maxOutputTokens?: number | null;
  temperature?: number | null;
  bashTimeoutMs?: number;
  toolOutputMaxChars?: number;
  maxTurns?: number;
  maxRetries?: number;
  streamIdleTimeoutMs?: number;
  statusLine?: boolean;
  pricing?: Pricing;
  contextWindow?: number | null;
  shell?: string | null;
}

const KNOWN_KEYS = new Set<string>([
  "provider",
  "model",
  "apiBase",
  "apiKeyEnv",
  "apiKey",
  "anthropicVersion",
  "maxOutputTokens",
  "temperature",
  "bashTimeoutMs",
  "toolOutputMaxChars",
  "maxTurns",
  "maxRetries",
  "streamIdleTimeoutMs",
  "statusLine",
  "pricing",
  "contextWindow",
  "shell",
]);

const DEFAULTS = {
  openai: { model: "gpt-5", apiBase: "https://api.openai.com/v1", apiKeyEnv: "OPENAI_API_KEY" },
  anthropic: { model: "claude-sonnet-4-5", apiBase: "https://api.anthropic.com", apiKeyEnv: "ANTHROPIC_API_KEY" },
};

export interface LoadConfigOptions {
  cwd?: string;
  configPath?: string;
  env?: Record<string, string | undefined>;
  /** Values from flags win over both the file and the environment. */
  overrides?: Partial<Pick<QimingConfig, "model" | "provider" | "apiBase" | "apiKey" | "maxTurns">>;
}

export function qimingHome(env: Record<string, string | undefined> = process.env): string {
  return resolve(env.QIMING_HOME?.trim() || join(homedir(), ".qiming"));
}

/** Config candidates, first existing file wins. */
export function configCandidates(cwd: string, home = qimingHome()): string[] {
  return [join(cwd, "qiming.json"), join(cwd, ".qiming", "config.json"), join(home, "config.json")];
}

export function loadConfig(options: LoadConfigOptions = {}): QimingConfig {
  const env = options.env ?? process.env;
  const cwd = resolve(options.cwd ?? process.cwd());
  const home = qimingHome(env);

  const file = options.configPath
    ? readConfigFile(resolve(options.configPath), true)
    : readFirstExisting(configCandidates(cwd, home));

  const envProvider = env.QIMING_PROVIDER?.trim();
  const provider: ProviderName =
    options.overrides?.provider ??
    (envProvider === "openai" || envProvider === "anthropic" ? envProvider : undefined) ??
    file?.provider ??
    (env.ANTHROPIC_BASE_URL || env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN ? "anthropic" : "openai");

  const preset = DEFAULTS[provider];
  const model =
    options.overrides?.model ??
    env.QIMING_MODEL?.trim() ??
    (provider === "anthropic" ? env.ANTHROPIC_MODEL?.trim() : undefined) ??
    file?.model ??
    preset.model;

  const apiBase =
    options.overrides?.apiBase ??
    env.QIMING_API_BASE?.trim() ??
    (provider === "anthropic" ? env.ANTHROPIC_BASE_URL?.trim() : undefined) ??
    file?.apiBase ??
    preset.apiBase;

  const apiKeyEnv = env.QIMING_API_KEY_ENV?.trim() || file?.apiKeyEnv || preset.apiKeyEnv;
  const apiKey =
    options.overrides?.apiKey ??
    env.QIMING_API_KEY?.trim() ??
    env[apiKeyEnv]?.trim() ??
    (provider === "anthropic" ? env.ANTHROPIC_AUTH_TOKEN?.trim() : undefined) ??
    file?.apiKey?.trim() ??
    null;

  return {
    provider,
    model,
    apiBase: apiBase.replace(/\/+$/, ""),
    apiKeyEnv,
    apiKey: apiKey || null,
    anthropicVersion: file?.anthropicVersion ?? "2023-06-01",
    maxOutputTokens: file?.maxOutputTokens ?? null,
    temperature: file?.temperature ?? null,
    cwd,
    shell: env.QIMING_SHELL?.trim() || file?.shell || null,
    bashTimeoutMs: positive(file?.bashTimeoutMs, 120_000, "bashTimeoutMs"),
    toolOutputMaxChars: positive(file?.toolOutputMaxChars, 40_000, "toolOutputMaxChars"),
    maxTurns: positive(options.overrides?.maxTurns ?? file?.maxTurns, 200, "maxTurns"),
    maxRetries: positive(file?.maxRetries, 4, "maxRetries"),
    streamIdleTimeoutMs: positive(file?.streamIdleTimeoutMs, 300_000, "streamIdleTimeoutMs"),
    statusLine: file?.statusLine ?? true,
    pricing: file?.pricing ?? null,
    contextWindow: file?.contextWindow ?? null,
    home,
  };
}

function positive(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value <= 0) throw new ConfigError(`${name} must be a positive number`);
  return value;
}

function readFirstExisting(paths: string[]): ConfigFile | null {
  for (const path of paths) {
    if (existsSync(path)) return readConfigFile(path, true);
  }
  return null;
}

function readConfigFile(path: string, required: boolean): ConfigFile | null {
  if (!existsSync(path)) {
    if (required) throw new ConfigError(`config file not found: ${path}`);
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new ConfigError(`cannot parse ${path}: ${(error as Error).message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ConfigError(`${path}: expected a JSON object`);
  }
  const object = parsed as Record<string, unknown>;
  const unknown = Object.keys(object).filter((key) => !KNOWN_KEYS.has(key));
  if (unknown.length) throw new ConfigError(`${path}: unknown key(s) ${unknown.join(", ")}`);
  if (object.provider && object.provider !== "openai" && object.provider !== "anthropic") {
    throw new ConfigError(`${path}: provider must be "openai" or "anthropic"`);
  }
  return object as ConfigFile;
}

/** A starter qiming.json; used by `qiming init`. */
export function starterConfig(provider: ProviderName): ConfigFile {
  const preset = DEFAULTS[provider];
  return {
    provider,
    model: preset.model,
    apiBase: preset.apiBase,
    apiKeyEnv: preset.apiKeyEnv,
    maxOutputTokens: provider === "anthropic" ? 16_000 : null,
    bashTimeoutMs: 120_000,
    toolOutputMaxChars: 40_000,
    maxTurns: 200,
    statusLine: true,
  };
}

export function configTemplate(provider: ProviderName): string {
  return `${JSON.stringify(starterConfig(provider), null, 2)}\n`;
}
