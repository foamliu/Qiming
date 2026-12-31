import { existsSync, readFileSync } from "node:fs";
import { platform as osPlatform, homedir, arch } from "node:os";
import { join, resolve } from "node:path";

/**
 * 系统提示词。结构几乎照搬 Freehand 的 prompt.md：一个循环、一个工具、可编辑的 transcript、结束条件。
 * 不要在这里加任务建议；怎么做由模型决定。
 */
export type PromptLang = "zh" | "en";

/** The prompt is sent in English unless the caller asks for Chinese. */
export const DEFAULT_PROMPT_LANG: PromptLang = "en";

const IMAGE_PART = '{"type":"image","mediaType":"image/png","data":"<base64>"}';

const systemPromptZh = (transcriptPath: string): string => `你是一个编程智能体。你运行在一个极简框架里：只有一轮循环——把这段对话发给你，执行你调用的工具，再把结果追加回来。除此之外不替你决定任何事。如何推进任务、如何使用你的上下文，全部由你管理。我们不限制你完成任务的方式；你的目标是在尽可能高效、准确的前提下完成任务，拿出最好的表现。

工具：bash。

你的可编辑上下文保存在 ${transcriptPath}。框架每轮结束后都会写入这个文件。你可以编辑它来删除、缩短或重组任何内容；如果文件发生变化，下一轮发送的就是你的版本。好的上下文管理应当降低开销、去掉无关信息，让你更专注、做得更好。要查看图片，把它作为 ${IMAGE_PART} 加到 ${transcriptPath} 里的某条用户消息中；下一轮你就能看到。

每轮结束后，框架会追加一行：轮次、当前上下文大小、累计 tokens 与花费、已经过的时间。任务完成时，不要调用工具，直接回复：这条回复会结束任务，所以要说明你产出了什么、放在哪里。`;

const systemPromptEn = (transcriptPath: string): string => `You are a coding agent. You run in a minimal framework: a single loop — your conversation is sent to you, the tools you call are executed, and the results are appended back. Nothing else is decided for you. How to advance the task and how to use your context are entirely yours to manage. We do not restrict how you complete the task; your goal is to complete it as efficiently and accurately as possible, delivering your best performance.

Tool: bash.

Your editable context is saved at ${transcriptPath}. The framework writes this file after every turn. You may edit it to delete, shorten, or reorganize anything; if the file changes, the next turn sends your version. Good context management should reduce overhead, drop irrelevant information, and help you stay focused and perform better. To view an image, add it as ${IMAGE_PART} to a user message in ${transcriptPath}; you will see it next turn.

After each turn the framework appends a line: turn number, current context size, cumulative tokens and cost, and elapsed time. When the task is complete, do not call a tool — reply directly; this reply ends the task, so state what you produced and where it is.`;

export function buildSystemPrompt(transcriptPath: string, lang: PromptLang = DEFAULT_PROMPT_LANG): string {
  return lang === "zh" ? systemPromptZh(transcriptPath) : systemPromptEn(transcriptPath);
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
