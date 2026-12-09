import { existsSync, readFileSync } from "node:fs";
import { platform as osPlatform, homedir, arch } from "node:os";
import { join, resolve } from "node:path";

/**
 * The system prompt. It follows Freehand's prompt.md almost verbatim: the loop, one tool,
 * the editable transcript, and the stop condition. Do not add task advice here; the model decides.
 */
export function buildSystemPrompt(transcriptPath: string): string {
  const imagePart = '{"type":"image","mediaType":"image/png","data":"<base64>"}';
  return `You are a coding agent. You run inside a minimal framework: one loop that sends this conversation to you, executes the tools you call, and appends their results. Nothing else is decided for you. How you approach the task, how you use your context, and so on are all yours to manage. We do not restrict how you complete the task; your goal is to complete it as efficiently and accurately as possible, giving it your best effort.

Tool: bash.

Your editable context is stored in ${transcriptPath}. The framework writes it after every turn. You can edit it to remove, shorten or reorganize anything; if the file changes, your version is what gets sent next. Good context management should reduce overhead and remove irrelevant information from the context so you can stay more focused and do better work. To view an image, add it as ${imagePart} to a user message in ${transcriptPath}; you will see it on the next turn.

After each turn the framework appends one line with the turn number, the current context size, tokens and cost so far, and elapsed time. When the task is done, reply without calling a tool: that reply ends the task, so say what was produced and where.`;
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
