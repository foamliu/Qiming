import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { ConfigError, configCandidates, loadConfig, qimingHome } from "../src/config.ts";
import { tempWorkdir, testEnv } from "./helpers.ts";

function isolated(home: string): Record<string, string | undefined> {
  return { QIMING_HOME: home, QIMING_CLINE_PROVIDERS: join(home, "missing.json") };
}

describe("loadConfig", () => {
  test("defaults to OpenAI when nothing is configured", () => {
    const { cwd, home } = tempWorkdir();
    const config = loadConfig({ cwd, env: testEnv(home) });
    expect(config.provider).toBe("openai");
    expect(config.model).toBe("fake-model");
    expect(config.apiKey).toBe("test-key");
    expect(config.maxTurns).toBe(200);
    expect(config.statusLine).toBe(true);
    expect(config.home).toBe(home);
  });

  test("detects an Anthropic-compatible environment", () => {
    const { cwd, home } = tempWorkdir();
    const env = {
      QIMING_HOME: home,
      QIMING_CLINE_PROVIDERS: join(home, "missing.json"),
      ANTHROPIC_BASE_URL: "https://example.test/anthropic",
      ANTHROPIC_API_KEY: "sk-ant",
      ANTHROPIC_MODEL: "claude-test",
    };
    const config = loadConfig({ cwd, env });
    expect(config.provider).toBe("anthropic");
    expect(config.apiBase).toBe("https://example.test/anthropic");
    expect(config.model).toBe("claude-test");
    expect(config.apiKey).toBe("sk-ant");
  });

  test("file values are used and relative config paths are resolved", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    writeFileSync(
      join(cwd, "qiming.json"),
      JSON.stringify({
        provider: "anthropic",
        model: "claude-from-file",
        apiBase: "https://gateway.test",
        maxOutputTokens: 1234,
        pricing: { inputPerMTok: 3, outputPerMTok: 15 },
        bashTimeoutMs: 5000,
      }),
    );
    const config = loadConfig({ cwd, env: { QIMING_HOME: home, QIMING_CLINE_PROVIDERS: join(home, "missing.json") } });
    expect(config.provider).toBe("anthropic");
    expect(config.model).toBe("claude-from-file");
    expect(config.apiBase).toBe("https://gateway.test");
    expect(config.maxOutputTokens).toBe(1234);
    expect(config.pricing?.outputPerMTok).toBe(15);
    expect(config.bashTimeoutMs).toBe(5000);
  });

  test("environment wins over the file, flags win over both", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(cwd, "qiming.json"), JSON.stringify({ provider: "openai", model: "file-model" }));
    const fromEnv = loadConfig({ cwd, env: { ...testEnv(home), QIMING_MODEL: "env-model" } });
    expect(fromEnv.model).toBe("env-model");
    const fromFlag = loadConfig({
      cwd,
      env: { ...testEnv(home), QIMING_MODEL: "env-model" },
      overrides: { model: "flag-model" },
    });
    expect(fromFlag.model).toBe("flag-model");
  });

  test("reasoning effort comes from the file, then the environment, then the flag", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(cwd, "qiming.json"), JSON.stringify({ reasoningEffort: "file-effort" }));
    const isolatedEnv = { QIMING_HOME: home, QIMING_CLINE_PROVIDERS: join(home, "missing.json") };
    expect(loadConfig({ cwd, env: isolatedEnv }).reasoningEffort).toBe("file-effort");
    const fromEnv = loadConfig({ cwd, env: { ...isolatedEnv, QIMING_REASONING_EFFORT: " env-effort " } });
    expect(fromEnv.reasoningEffort).toBe("env-effort");
    const fromFlag = loadConfig({
      cwd,
      env: { ...isolatedEnv, QIMING_REASONING_EFFORT: "env-effort" },
      overrides: { reasoningEffort: "high" },
    });
    expect(fromFlag.reasoningEffort).toBe("high");
    expect(loadConfig({ cwd: tempWorkdir().cwd, env: isolatedEnv }).reasoningEffort).toBeNull();
  });

  test("rejects unknown keys and bad values", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(cwd, "qiming.json"), JSON.stringify({ modle: "typo" }));
    expect(() => loadConfig({ cwd, env: isolated(home) })).toThrow(ConfigError);
    writeFileSync(join(cwd, "qiming.json"), JSON.stringify({ maxTurns: -1 }));
    expect(() => loadConfig({ cwd, env: isolated(home) })).toThrow(/positive/);
    writeFileSync(join(cwd, "qiming.json"), "{ not json");
    expect(() => loadConfig({ cwd, env: isolated(home) })).toThrow(/cannot parse/);
  });

  test("missing explicit config file is an error", () => {
    const { cwd, home } = tempWorkdir();
    expect(() => loadConfig({ cwd, configPath: join(cwd, "nope.json"), env: isolated(home) })).toThrow(
      /not found/,
    );
  });

  test("home and candidates come from QIMING_HOME", () => {
    const home = qimingHome({ QIMING_HOME: "relative-home" });
    expect(home.endsWith("relative-home")).toBe(true);
    expect(configCandidates("C:/work", home)[0]).toContain("qiming.json");
  });

  test("uses the provider Cline last used when nothing else is configured", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    const file = join(cwd, "cline-providers.json");
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        lastUsedProvider: "deepseek",
        providers: {
          "openai-compatible": { settings: { provider: "openai-compatible", apiKey: "other", model: "deepseek-v4-pro", baseUrl: "https://api.deepseek.com" } },
          deepseek: {
            settings: {
              provider: "deepseek",
              apiKey: "sk-cline",
              model: "deepseek-flash",
              baseUrl: "https://api.deepseek.com/v1",
              headers: { "x-cline-extra": "1" },
            },
          },
        },
      }),
    );
    const config = loadConfig({
      cwd,
      env: {
        QIMING_HOME: home,
        QIMING_CLINE_PROVIDERS: file,
        ANTHROPIC_BASE_URL: "https://ignored.test",
        ANTHROPIC_API_KEY: "ignored",
      },
    });
    expect(config.provider).toBe("openai");
    expect(config.model).toBe("deepseek-flash");
    expect(config.apiBase).toBe("https://api.deepseek.com/v1");
    expect(config.apiKey).toBe("sk-cline");
    expect(config.headers).toEqual({ "x-cline-extra": "1" });
  });

  test("a qiming.json still wins over the Cline provider file", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    const clineFile = join(cwd, "cline-providers.json");
    writeFileSync(
      clineFile,
      JSON.stringify({
        lastUsedProvider: "deepseek",
        providers: { deepseek: { settings: { provider: "deepseek", apiKey: "sk-cline", model: "deepseek-flash", baseUrl: "https://api.deepseek.com/v1" } } },
      }),
    );
    writeFileSync(join(cwd, "qiming.json"), JSON.stringify({ model: "from-qiming-json", headers: { "x-from-qiming": "1" } }));
    const config = loadConfig({ cwd, env: { QIMING_HOME: home, QIMING_CLINE_PROVIDERS: clineFile } });
    expect(config.model).toBe("from-qiming-json");
    expect(config.apiKey).toBe("sk-cline");
    expect(config.headers["x-from-qiming"]).toBe("1");
  });
});
