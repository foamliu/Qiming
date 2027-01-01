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
  reasoningEffort?: string;
  bashTimeoutMs?: number;
  toolOutputMaxChars?: number;
  maxTurns?: number;
  maxRetries?: number;
  streamIdleTimeoutMs?: number;
  statusLine?: boolean;
  pricing?: Pricing;
  contextWindow?: number | null;
  shell?: string | null;
  headers?: Record<string, string>;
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
  "reasoningEffort",
  "bashTimeoutMs",
  "toolOutputMaxChars",
  "maxTurns",
  "maxRetries",
  "streamIdleTimeoutMs",
  "statusLine",
  "pricing",
  "contextWindow",
  "shell",
  "headers",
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
  overrides?: Partial<
    Pick<QimingConfig, "model" | "provider" | "apiBase" | "apiKey" | "maxTurns" | "reasoningEffort">
  >;
}

export function qimingHome(env: Record<string, string | undefined> = process.env): string {
  return resolve(env.QIMING_HOME?.trim() || join(homedir(), ".qiming"));
}

export interface ClineProviderSelection {
  id: string;
  provider: ProviderName;
  model: string | null;
  apiBase: string | null;
  apiKey: string | null;
  headers: Record<string, string>;
}

/** Where Cline keeps its provider settings; QIMING_CLINE_PROVIDERS overrides it for tests or other installs. */
export function clineProvidersPath(env: Record<string, string | undefined> = process.env): string {
  return env.QIMING_CLINE_PROVIDERS?.trim() || join(homedir(), ".cline", "data", "settings", "providers.json");
}

/**
 * The provider Cline last used. Qiming reads it so both tools share one configuration;
 * a qiming.json or QIMING_* variable still wins.
 */
export function readClineProvider(env: Record<string, string | undefined> = process.env): ClineProviderSelection | null {
  const path = clineProvidersPath(env);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as {
      lastUsedProvider?: string;
      providers?: Record<string, { settings?: Record<string, unknown> }>;
    };
    const providers = parsed.providers ?? {};
    const ids = Object.keys(providers);
    const preferred = parsed.lastUsedProvider && providers[parsed.lastUsedProvider] ? parsed.lastUsedProvider : undefined;
    const id =
      preferred ??
      ids.find((key) => providers[key]?.settings?.provider === "deepseek") ??
      ids.find((key) => typeof providers[key]?.settings?.apiKey === "string") ??
      ids[0];
    if (!id) return null;
    const settings = providers[id]?.settings ?? {};
    const family = String(settings.provider ?? id).toLowerCase();
    const provider: ProviderName = family.includes("anthropic") ? "anthropic" : "openai";
    const headers: Record<string, string> = {};
    const rawHeaders = settings.headers;
    if (rawHeaders && typeof rawHeaders === "object" && !Array.isArray(rawHeaders)) {
      for (const [key, value] of Object.entries(rawHeaders)) {
        if (typeof value === "string") headers[key] = value;
      }
    }
    return {
      id,
      provider,
      model: text(settings.model),
      apiBase: text(settings.baseUrl),
      apiKey: text(settings.apiKey),
      headers,
    };
  } catch {
    return null;
  }
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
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
  const cline = readClineProvider(env);

  const envProvider = env.QIMING_PROVIDER?.trim();
  const provider: ProviderName =
    options.overrides?.provider ??
    (envProvider === "openai" || envProvider === "anthropic" ? envProvider : undefined) ??
    file?.provider ??
    cline?.provider ??
    (env.ANTHROPIC_BASE_URL || env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN ? "anthropic" : "openai");

  const preset = DEFAULTS[provider];
  const match = cline && cline.provider === provider ? cline : null;
  const model =
    options.overrides?.model ??
    env.QIMING_MODEL?.trim() ??
    (provider === "anthropic" ? env.ANTHROPIC_MODEL?.trim() : undefined) ??
    file?.model ??
    match?.model ??
    preset.model;

  const apiBase =
    options.overrides?.apiBase ??
    env.QIMING_API_BASE?.trim() ??
    (provider === "anthropic" ? env.ANTHROPIC_BASE_URL?.trim() : undefined) ??
    file?.apiBase ??
    match?.apiBase ??
    preset.apiBase;

  const apiKeyEnv = env.QIMING_API_KEY_ENV?.trim() || file?.apiKeyEnv || preset.apiKeyEnv;
  const apiKey =
    options.overrides?.apiKey ??
    env.QIMING_API_KEY?.trim() ??
    env[apiKeyEnv]?.trim() ??
    (provider === "anthropic" ? env.ANTHROPIC_AUTH_TOKEN?.trim() : undefined) ??
    file?.apiKey?.trim() ??
    match?.apiKey ??
    null;

  return {
    provider,
    model,
    apiBase: apiBase.replace(/\/+$/, ""),
    apiKeyEnv,
    apiKey: apiKey || null,
    headers: { ...(match?.headers ?? {}), ...(file?.headers ?? {}) },
    anthropicVersion: file?.anthropicVersion ?? "2023-06-01",
    maxOutputTokens: file?.maxOutputTokens ?? null,
    temperature: file?.temperature ?? null,
    reasoningEffort:
      text(options.overrides?.reasoningEffort) ?? text(env.QIMING_REASONING_EFFORT) ?? text(file?.reasoningEffort),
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
