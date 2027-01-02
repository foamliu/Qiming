#!/usr/bin/env bun
import { existsSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  ConfigError,
  configTemplate,
  createAgent,
  DEFAULT_PROMPT_LANG,
  loadConfig,
  type ProviderName,
  type PromptLang,
} from "@qiming/core";

import { runHeadless } from "./headless.ts";
import { Tui } from "./tui.ts";
import { VERSION } from "./version.ts";

const HELP = `qiming — a minimal coding agent

Usage
  qiming                         interactive terminal interface
  qiming "fix the failing test"  one task, then exit
  qiming -p "..." --json         stream every event as NDJSON
  qiming -p "..." --atif run.atif.json   also write an ATIF trajectory (benchmarks)
  qiming --resume                continue the latest session in this directory
  qiming init                    write a starter qiming.json here

Options
  -p, --prompt <text>       run one task without the interface
      --json                NDJSON events on stdout (with -p)
  -q, --quiet               hide tool activity (with -p)
      --atif <path>         write the run as an ATIF v1.7 trajectory (with -p)
      --model <name>        override the model
      --provider <name>     openai | anthropic
      --config <path>       use this qiming.json
      --cwd <path>          working directory
      --max-turns <n>       cap model calls per message
      --reasoning-effort <v>  reasoning_effort for the model (low | medium | high)
      --resume              continue the latest session for this directory
      --session <id>        continue a specific session
      --lang <en|zh>        system prompt language (default en)
  -v, --version
  -h, --help

Config
  qiming.json in the working directory, else .qiming/config.json, else ~/.qiming/config.json.
  Environment: OPENAI_API_KEY, ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL, ANTHROPIC_MODEL,
  QIMING_PROVIDER, QIMING_MODEL, QIMING_API_BASE, QIMING_REASONING_EFFORT, QIMING_HOME,
  QIMING_THEME (dark | light | auto).

The model gets one tool (bash) and owns its context: every session writes
transcript.json, and the model may edit it.`;

interface Args {
  command: "init" | null;
  prompt: string | null;
  json: boolean;
  quiet: boolean;
  atif: string | undefined;
  resume: boolean;
  sessionId: string | undefined;
  configPath: string | undefined;
  cwd: string | undefined;
  model: string | undefined;
  provider: ProviderName | undefined;
  maxTurns: number | undefined;
  reasoningEffort: string | undefined;
  lang: PromptLang;
  help: boolean;
  version: boolean;
  rest: string[];
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    command: null,
    prompt: null,
    json: false,
    quiet: false,
    atif: undefined,
    resume: false,
    sessionId: undefined,
    configPath: undefined,
    cwd: undefined,
    model: undefined,
    provider: undefined,
    maxTurns: undefined,
    reasoningEffort: undefined,
    lang: DEFAULT_PROMPT_LANG,
    help: false,
    version: false,
    rest: [],
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      return value;
    };
    switch (arg) {
      case "-h":
      case "--help":
        args.help = true;
        break;
      case "-v":
      case "--version":
        args.version = true;
        break;
      case "-p":
      case "--prompt":
        args.prompt = next();
        break;
      case "--json":
        args.json = true;
        break;
      case "--atif":
        args.atif = next();
        break;
      case "-q":
      case "--quiet":
        args.quiet = true;
        break;
      case "--resume":
      case "-c":
        args.resume = true;
        break;
      case "--session":
        args.sessionId = next();
        break;
      case "--config":
        args.configPath = next();
        break;
      case "--cwd":
        args.cwd = next();
        break;
      case "--model":
        args.model = next();
        break;
      case "--provider": {
        const value = next();
        if (value !== "openai" && value !== "anthropic") throw new Error("--provider must be openai or anthropic");
        args.provider = value;
        break;
      }
      case "--max-turns": {
        const value = Number(next());
        if (!Number.isFinite(value) || value <= 0) throw new Error("--max-turns must be a positive number");
        args.maxTurns = value;
        break;
      }
      case "--reasoning-effort": {
        const value = next().trim();
        if (!value) throw new Error("--reasoning-effort needs a level");
        args.reasoningEffort = value;
        break;
      }
      case "--lang": {
        const value = next();
        if (value !== "zh" && value !== "en") throw new Error("--lang must be zh or en");
        args.lang = value;
        break;
      }
      case "init":
        args.command = "init";
        break;
      default:
        if (arg.startsWith("-")) throw new Error(`unknown option ${arg}`);
        args.rest.push(arg);
        break;
    }
  }
  return args;
}

async function main(argv: string[]): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n\n${HELP}\n`);
    return 2;
  }

  if (args.help) {
    process.stdout.write(`${HELP}\n`);
    return 0;
  }
  if (args.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }

  const cwd = resolve(args.cwd ?? process.cwd());
  // A missing --cwd would otherwise surface as "cannot start bash: ENOENT" on the first tool call.
  if (!isDirectory(cwd)) {
    process.stderr.write(`not a directory: ${cwd}\n`);
    return 2;
  }

  try {
    if (args.command === "init") {
      const config = loadConfig({
        cwd,
        configPath: args.configPath,
        overrides: { provider: args.provider, model: args.model },
      });
      const file = join(cwd, "qiming.json");
      if (existsSync(file)) {
        process.stderr.write(`${file} already exists\n`);
        return 1;
      }
      writeFileSync(file, configTemplate(config.provider), "utf8");
      process.stdout.write(`wrote ${file}\n`);
      return 0;
    }

    const prompt = args.prompt ?? (args.rest.length ? args.rest.join(" ") : null);
    const agent = createAgent({
      cwd,
      configPath: args.configPath,
      model: args.model,
      provider: args.provider,
      maxTurns: args.maxTurns,
      reasoningEffort: args.reasoningEffort,
      resume: args.resume,
      sessionId: args.sessionId,
      lang: args.lang,
    });

    if (prompt) {
      return await runHeadless(agent, prompt, {
        json: args.json,
        quiet: args.quiet,
        ...(args.atif
          ? {
              atif: {
                path: args.atif,
                sessionId: agent.session.id,
                agentName: "qiming",
                agentVersion: VERSION,
                modelName: agent.config.model,
                provider: agent.config.provider,
                cwd: agent.config.cwd,
                systemPrompt: agent.systemPrompt,
              },
            }
          : {}),
      });
    }

    if (!process.stdin.isTTY) {
      process.stderr.write('no terminal: pass a task with -p "..." or run qiming in an interactive shell\n');
      return 2;
    }
    if (args.atif) {
      process.stderr.write("--atif only writes a trajectory for a one-shot task; use it with -p\n");
      return 2;
    }
    if (!agent.config.apiKey) {
      process.stderr.write(`warning: no API key found; set ${agent.config.apiKeyEnv} or put apiKey in qiming.json\n`);
    }
    const tui = new Tui({
      agent,
      version: VERSION,
      ...(args.configPath ? { configPath: args.configPath } : {}),
    });
    return await tui.start();
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`config: ${error.message}\n`);
      return 2;
    }
    process.stderr.write(`${(error as Error).message}\n`);
    return 1;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
    process.exitCode = 1;
  },
);

