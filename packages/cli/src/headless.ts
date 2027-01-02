import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { Agent, AgentEvent } from "@qiming/core";

import { buildAtif, type AtifOptions, type TimedEvent } from "./atif.ts";

export interface HeadlessOptions {
  json: boolean;
  quiet: boolean;
  /** When set, the run is also written as an ATIF trajectory for benchmarks and auditors. */
  atif?: AtifOptions & { path: string };
}

/**
 * One-shot mode: assistant text on stdout, tool activity on stderr, so
 * `qiming -p "..." > answer.md` stays clean. --json emits every event as NDJSON.
 */
export async function runHeadless(agent: Agent, prompt: string, options: HeadlessOptions): Promise<number> {
  const color = process.stderr.isTTY && !process.env.NO_COLOR;
  const dim = (text: string) => (color ? `\x1b[2m${text}\x1b[0m` : text);
  const recorded: TimedEvent[] = [];

  agent.on((event: AgentEvent) => {
    if (options.atif) recorded.push({ at: Date.now(), event });
    if (options.json) {
      process.stdout.write(`${JSON.stringify(event)}\n`);
      return;
    }
    switch (event.type) {
      case "text-delta":
        process.stdout.write(event.delta);
        break;
      case "tool-start":
        if (!options.quiet) {
          const command = typeof event.args.command === "string" ? event.args.command : JSON.stringify(event.args);
          process.stderr.write(`\n${dim(`$ ${command}`)}\n`);
        }
        break;
      case "tool-output":
        if (!options.quiet) process.stderr.write(dim(event.delta));
        break;
      case "tool-end":
        if (!options.quiet) {
          process.stderr.write(`${dim(`[exit ${event.exitCode ?? "none"} · ${event.durationMs}ms]`)}\n`);
        }
        break;
      case "error":
        process.stderr.write(`${event.message}\n`);
        break;
      case "done":
        // A finished reply was already streamed to stdout and an error or empty reply printed its
        // own message; the turn cap and a stop are the two endings with nothing else to explain them.
        if (event.status === "max-turns" || event.status === "aborted") process.stderr.write(`${event.text}\n`);
        break;
      case "note":
        if (!options.quiet) process.stderr.write(`${dim(event.text)}\n`);
        break;
      default:
        break;
    }
  });

  const result = await agent.send(prompt);
  if (!options.json) process.stdout.write("\n");
  if (options.atif) {
    // dirname("run.atif.json") is "."; Bun on Windows throws EEXIST for mkdirSync(".").
    const dir = dirname(options.atif.path);
    if (dir && dir !== ".") mkdirSync(dir, { recursive: true });
    writeFileSync(options.atif.path, `${JSON.stringify(buildAtif(prompt, recorded, options.atif), null, 2)}\n`, "utf8");
  }
  switch (result.status) {
    case "done":
      return 0;
    case "aborted":
      return 130;
    case "max-turns":
    case "error":
    case "empty-reply":
      return 1;
  }
}
