import type { Agent, AgentEvent } from "@qiming/core";

export interface HeadlessOptions {
  json: boolean;
  quiet: boolean;
}

/**
 * One-shot mode: assistant text on stdout, tool activity on stderr, so
 * `qiming -p "..." > answer.md` stays clean. --json emits every event as NDJSON.
 */
export async function runHeadless(agent: Agent, prompt: string, options: HeadlessOptions): Promise<number> {
  const color = process.stderr.isTTY && !process.env.NO_COLOR;
  const dim = (text: string) => (color ? `\x1b[2m${text}\x1b[0m` : text);

  agent.on((event: AgentEvent) => {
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
      case "note":
        if (!options.quiet) process.stderr.write(`${dim(event.text)}\n`);
        break;
      default:
        break;
    }
  });

  const result = await agent.send(prompt);
  if (!options.json) process.stdout.write("\n");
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
