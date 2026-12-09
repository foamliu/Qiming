import type { ToolSpec } from "../types.ts";

/** The one tool. Its description names the account commands run as, like Freehand's bash. */
export function bashToolSpec(): ToolSpec {
  return {
    name: "bash",
    description:
      "Run a shell command in the working directory. Returns combined stdout and stderr plus the exit code; the " +
      "process group is killed after timeout_s seconds (default from qiming.json). For a job that should keep " +
      "running, start it detached and log to a file: nohup CMD > LOG 2>&1 &  then read LOG later.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "The command to run." },
        timeout_s: { type: "integer", description: "Seconds before the command is killed." },
      },
      required: ["command"],
      additionalProperties: false,
    },
  };
}

export function toolSpecs(): ToolSpec[] {
  return [bashToolSpec()];
}

/** Validate a streamed tool call before executing it. Returns the reason it cannot run, or null. */
export function invalidArguments(name: string, args: unknown): string | null {
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return `${name}: arguments must be a JSON object; nothing was run`;
  }
  const record = args as Record<string, unknown>;
  if (name === "bash") {
    if (typeof record.command !== "string" || !record.command.trim()) {
      return `bash: missing or invalid argument "command"; nothing was run. Received: ${JSON.stringify(record).slice(0, 500)}`;
    }
    const timeout = record.timeout_s;
    if (timeout !== undefined && timeout !== null) {
      const n = typeof timeout === "string" ? Number(timeout) : timeout;
      if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) {
        return `bash: timeout_s must be a positive number of seconds; nothing was run`;
      }
    }
    return null;
  }
  return `unknown tool ${name}`;
}
