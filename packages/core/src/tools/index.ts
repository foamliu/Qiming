import type { ToolSpec } from "../types.ts";

/** The one tool. Its description names the account commands run as, like Freehand's bash. */
export function bashToolSpec(): ToolSpec {
  return {
    name: "bash",
    description:
      "在工作目录里运行 shell 命令，返回合并后的 stdout/stderr 和退出码；超时后进程组会被杀掉（默认超时来自 " +
      "qiming.json，单次调用可用 timeout_s 覆盖）。需要长期运行的任务请放到后台并把输出写入日志：nohup CMD > LOG 2>&1 &，" +
      "之后再读取 LOG。",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "要运行的命令。" },
        timeout_s: { type: "integer", description: "命令被杀掉前的秒数。" },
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
