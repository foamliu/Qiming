import type { PromptLang } from "./prompt.ts";

/**
 * Harness text the model reads: tool descriptions, tool results, status lines and notices.
 * It follows the system prompt language, so `--lang zh` keeps the whole conversation in Chinese.
 */
export interface HarnessText {
  bashDescription: string;
  commandParam: string;
  timeoutParam: string;
  invalidObject: (name: string) => string;
  missingCommand: (received: string) => string;
  badTimeout: string;
  unknownTool: (name: string) => string;
  truncated: (omitted: number, where: string) => string;
  fullOutputAt: (path: string) => string;
  timedOut: (seconds: number) => string;
  /** Exit note for a finished call; `none` and `seconds` are worded by the harness. */
  exitCode: (code: number | null, seconds: string) => string;
  toolFailed: (name: string, reason: string) => string;
  notJsonObject: (name: string, reason: string) => string;
  aborted: string;
  /** Result text for a tool call the transcript never answered: the call was interrupted. */
  missingToolResult: string;
  repairedToolCalls: (count: number) => string;
  /** Notice for results dropped because no assistant call in the transcript asks for them. */
  strayToolResults: (count: number) => string;
  cutOff: string;
  maxTurns: (limit: number) => string;
  emptyReply: string;
  contextEdited: string;
  noticePrefix: string;
  keptOwnCopy: string;
  transcriptDeleted: string;
  transcriptNotJson: (reason: string) => string;
  transcriptNotMessages: string;
  cost: (usd: string) => string;
  statusLine: (parts: StatusLineParts) => string;
}

export interface StatusLineParts {
  turn: number;
  context: string;
  window: string;
  input: string;
  cached: string;
  output: string;
  cost: string;
  minutes: string;
}

const en: HarnessText = {
  bashDescription:
    "Run a shell command in the working directory and return the combined stdout/stderr with an exit code. " +
    "The process group is killed on timeout (the default comes from qiming.json; timeout_s overrides it for " +
    "one call). For long-running work, start it in the background and write the output to a log: " +
    "nohup CMD > LOG 2>&1 &, then read LOG.",
  commandParam: "The command to run.",
  timeoutParam: "Seconds before the command is killed.",
  invalidObject: (name) => `${name}: arguments must be a JSON object; not executed`,
  missingCommand: (received) => `bash: missing or invalid "command" argument; not executed. Received: ${received}`,
  badTimeout: "bash: timeout_s must be a positive number of seconds; not executed",
  unknownTool: (name) => `unknown tool ${name}`,
  truncated: (omitted, where) => `\n…[${omitted} characters omitted; the middle was truncated.${where}]\n`,
  fullOutputAt: (path) => ` Full output: ${path}`,
  timedOut: (seconds) => `[killed after a ${seconds}s timeout]`,
  exitCode: (code, seconds) => `[exit code ${code ?? "none"}, ${seconds}s]`,
  toolFailed: (name, reason) => `${name}: tool call failed (${reason})`,
  notJsonObject: (name, reason) => `${name}: arguments are not a JSON object (${reason}); not executed`,
  aborted: "Stopped by the user",
  missingToolResult: "Tool result missing: the call was interrupted before it returned.",
  repairedToolCalls: (count) => `filled ${count} missing tool result(s) in the transcript`,
  strayToolResults: (count) => `dropped ${count} tool result(s) with no matching tool call`,
  cutOff: "The reply hit the output limit; continue from where it was cut off.",
  maxTurns: (limit) => `reached max_turns=${limit}`,
  emptyReply: "The model twice returned no text and called no tool; no answer was received",
  contextEdited: "Context edited; the next turn sends your version",
  noticePrefix: "[harness]",
  keptOwnCopy: "; the harness kept its own copy.",
  transcriptDeleted: "transcript was deleted; the harness wrote it again",
  transcriptNotJson: (reason) => `transcript is not valid JSON (${reason})`,
  transcriptNotMessages: "transcript items must be an array of user/assistant/tool messages",
  cost: (usd) => ` | cost ${usd}`,
  statusLine: (p) =>
    `[harness] turn ${p.turn} | context ${p.context}${p.window} tokens` +
    ` | total input ${p.input} (cached ${p.cached}) output ${p.output}${p.cost} | elapsed ${p.minutes} min`,
};

const zh: HarnessText = {
  bashDescription:
    "在工作目录里运行 shell 命令，返回合并后的 stdout/stderr 和退出码；超时后进程组会被杀掉（默认超时来自 " +
    "qiming.json，单次调用可用 timeout_s 覆盖）。需要长期运行的任务请放到后台并把输出写入日志：nohup CMD > LOG 2>&1 &，" +
    "之后再读取 LOG。",
  commandParam: "要运行的命令。",
  timeoutParam: "命令被杀掉前的秒数。",
  invalidObject: (name) => `${name}: 参数必须是 JSON 对象；未执行`,
  missingCommand: (received) => `bash: 缺少或无效的参数 "command"；未执行。收到：${received}`,
  badTimeout: "bash: timeout_s 必须是正数秒；未执行",
  unknownTool: (name) => `未知工具 ${name}`,
  truncated: (omitted, where) => `\n…[省略了 ${omitted} 个字符；中间部分已截断。${where}]\n`,
  fullOutputAt: (path) => ` 完整输出：${path}`,
  timedOut: (seconds) => `[超时 ${seconds}s 后被终止]`,
  exitCode: (code, seconds) => `[退出码 ${code ?? "无"}, ${seconds}s]`,
  toolFailed: (name, reason) => `${name}: 工具调用失败（${reason}）`,
  notJsonObject: (name, reason) => `${name}: 参数不是 JSON 对象（${reason}）；未执行`,
  aborted: "用户已停止",
  missingToolResult: "工具结果缺失：调用在返回前被中断。",
  repairedToolCalls: (count) => `已为 transcript 中 ${count} 条缺失的工具调用补上结果`,
  strayToolResults: (count) => `已丢弃 ${count} 条没有对应工具调用的工具结果`,
  cutOff: "回复触发了输出上限，请从中断处继续。",
  maxTurns: (limit) => `已达到 max_turns=${limit}`,
  emptyReply: "模型连续两次没有返回文本也没有调用工具；未收到答案",
  contextEdited: "已编辑上下文；下一轮发送你的版本",
  noticePrefix: "[harness]",
  keptOwnCopy: "；harness 保留了自己的副本。",
  transcriptDeleted: "transcript 被删除；harness 已重新写入",
  transcriptNotJson: (reason) => `transcript 不是合法的 JSON（${reason}）`,
  transcriptNotMessages: "transcript 的 items 必须是 user/assistant/tool 消息数组",
  cost: (usd) => ` | 花费 ${usd}`,
  statusLine: (p) =>
    `[harness] 第 ${p.turn} 轮 | 上下文 ${p.context}${p.window} tokens` +
    ` | 累计输入 ${p.input}（缓存 ${p.cached}）输出 ${p.output}${p.cost} | 已用 ${p.minutes} 分钟`,
};

export function harnessText(lang: PromptLang): HarnessText {
  return lang === "zh" ? zh : en;
}
