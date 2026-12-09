import { existsSync, readFileSync } from "node:fs";
import { platform as osPlatform, homedir, arch } from "node:os";
import { join, resolve } from "node:path";

/** The system prompt. Context management, tool arguments and stopping are the model's business. */
export function buildSystemPrompt(transcriptPath: string): string {
  return `You are Qiming, a coding agent. The harness around you is one loop: it sends this conversation to a model, runs the tools it calls, appends the results, and sends it again. Nothing else is decided for you: how you work, what you keep in context, and how you use the tools are yours.

Tool: bash. It runs a command in the working directory and returns combined stdout and stderr with the exit code; the process group is killed after the timeout. For work that must keep running, start it detached and log to a file, then read the log.

Your context is ${transcriptPath}. The harness rewrites it after every turn, appending one line with the turn number, context size, tokens, cost and elapsed time. You can edit the file from bash — delete, shorten or reorganize anything — and the next request sends your version. To show yourself an image, add an image part such as {"type":"image","mediaType":"image/png","data":"<base64>"} to a user message; it arrives on the next turn.

Do the task. Read before you write, verify what you changed, and stop when it is done: reply without calling a tool. That reply ends the turn, so say what you produced and where.`;
}

export interface ContextBlockInput {
  cwd: string;
  home: string;
  shell: string;
  transcriptPath: string;
  today?: string;
}

/**
 * Environment and standing instructions, sent once as part of the first message.
 * Nothing is added for files that do not exist, so an empty project starts clean.
 */
export function buildContextBlock(input: ContextBlockInput): string {
  const parts = [
    `<environment>
cwd: ${input.cwd}
platform: ${osPlatform()} ${arch()}
date: ${input.today ?? new Date().toISOString().slice(0, 10)}
shell: ${input.shell}
home: ${input.home}
transcript: ${input.transcriptPath}
</environment>`,
  ];
  for (const file of instructionFiles(input.cwd, input.home)) {
    const text = readText(file);
    if (!text?.trim()) continue;
    const tag = file.startsWith(input.home) ? "user_instructions" : "project_instructions";
    parts.push(`<${tag} path="${file}">\n${text.trim()}\n</${tag}>`);
  }
  return `<context>\n${parts.join("\n")}\n</context>\n\n`;
}

/** Instruction files the agent should honour, nearest last so a project wins over the user. */
export function instructionFiles(cwd: string, home: string): string[] {
  const found: string[] = [];
  for (const name of ["AGENTS.md", "QIMING.md"]) {
    const userFile = join(home, name);
    if (existsSync(userFile)) found.push(userFile);
  }
  for (let dir = resolve(cwd); ; dir = resolve(dir, "..")) {
    for (const name of ["AGENTS.md", "QIMING.md"]) {
      const file = join(dir, name);
      if (existsSync(file)) found.push(file);
    }
    if (resolve(dir, "..") === dir) break;
  }
  return [...new Set(found)];
}

function readText(file: string): string | null {
  try {
    const text = readFileSync(file, "utf8");
    return text.length > 40_000 ? `${text.slice(0, 40_000)}\n…[truncated; full file: ${file}]` : text;
  } catch {
    return null;
  }
}
