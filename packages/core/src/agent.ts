import { join } from "node:path";

import { loadConfig } from "./config.ts";
import { repairToolCalls } from "./messages.ts";
import { buildContextBlock, buildSystemPrompt, DEFAULT_PROMPT_LANG, type PromptLang } from "./prompt.ts";
import { createProvider } from "./providers/index.ts";
import { Session } from "./session.ts";
import { harnessText, type HarnessText } from "./text.ts";
import { resolveShell, runBash } from "./tools/bash.ts";
import { invalidArguments, toolSpecs } from "./tools/index.ts";
import type {
  AgentEvent,
  ContentPart,
  ImageAttachment,
  Message,
  ModelResult,
  Provider,
  ProviderName,
  QimingConfig,
  ToolCall,
  ToolSpec,
  TurnResult,
  Usage,
  UserMessage,
} from "./types.ts";
import { addUsage, emptyUsage } from "./types.ts";
import { estimateTokens, formatDuration, formatTokens, formatUsd, isAbortError, sleep, truncateMiddle } from "./util.ts";

export class AgentBusyError extends Error {
  constructor() {
    super("a turn is already running; wait for it to finish or abort it");
    this.name = "AgentBusyError";
  }
}

export interface StartOptions {
  cwd?: string;
  configPath?: string;
  env?: Record<string, string | undefined>;
  model?: string;
  provider?: ProviderName;
  apiBase?: string;
  maxTurns?: number;
  /** Level passed to the provider as `reasoning_effort` (low | medium | high, or a vendor value). */
  reasoningEffort?: string;
  /** Continue the most recent session for this directory. */
  resume?: boolean;
  /** Continue a specific session directory name. */
  sessionId?: string;
  /** Injected provider, for tests and embedders. */
  providerImpl?: Provider;
  /** System prompt language (default "en"). */
  lang?: PromptLang;
}

const EMPTY_REPLY_DELAY_MS = 700;

export class Agent {
  readonly config: QimingConfig;
  readonly session: Session;
  readonly systemPrompt: string;
  readonly shellLabel: string;
  readonly tools: ToolSpec[];
  /** System prompt language this agent was created with; a restart of the loop has to keep it. */
  readonly lang: PromptLang;

  lastContextTokens = 0;
  costUsd: number | null = null;

  private provider: Provider;
  private listeners = new Set<(event: AgentEvent) => void>();
  private controller: AbortController | null = null;
  private abortRequested = false;
  private busy = false;
  private contextBlock: string;
  private readonly text: HarnessText;

  constructor(
    config: QimingConfig,
    session: Session,
    provider: Provider,
    lang: PromptLang = DEFAULT_PROMPT_LANG,
  ) {
    this.config = config;
    this.session = session;
    this.provider = provider;
    this.lang = lang;
    this.text = harnessText(lang);
    this.shellLabel = resolveShell(config.shell).label;
    this.tools = toolSpecs(lang);
    this.systemPrompt = buildSystemPrompt(session.transcriptPath, lang);
    this.contextBlock = buildContextBlock({
      cwd: config.cwd,
      home: config.home,
      shell: this.shellLabel,
      transcriptPath: session.transcriptPath,
    });
    this.lastContextTokens = estimateTokens(session.messages);
    this.costUsd = session.costUsd;
  }

  get messages(): Message[] {
    return this.session.messages;
  }

  get turn(): number {
    return this.session.turn;
  }

  get running(): boolean {
    return this.busy;
  }

  on(listener: (event: AgentEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Stop the running turn: cut the model stream and kill the running command. */
  abort(): void {
    // Always flag the request: the loop also checks it between a tool run and the next request,
    // where no controller is attached for a moment.
    this.abortRequested = true;
    this.controller?.abort(new Error("aborted by the user"));
  }

  /**
   * Ask again for the last user message: drop everything after it (assistant replies, tool
   * calls/results, harness status lines) and run the loop afresh. The user message itself,
   * with its context block, stays in place.
   */
  async retry(): Promise<TurnResult> {
    if (this.busy) throw new AgentBusyError();
    this.syncFromDisk("before the retry");
    const index = lastUserIndex(this.messages);
    if (index < 0) throw new Error("no user message to retry");
    this.session.messages.splice(index + 1);
    this.session.save();
    this.session.log(`retry from message ${index + 1}`);
    this.busy = true;
    this.abortRequested = false;
    try {
      return await this.runTurn();
    } finally {
      this.busy = false;
      this.controller = null;
      this.session.save();
      this.session.writeMeta();
    }
  }

  async send(text: string, images: ImageAttachment[] = []): Promise<TurnResult> {
    if (this.busy) throw new AgentBusyError();
    this.busy = true;
    this.abortRequested = false;
    try {
      this.syncFromDisk("before the turn");
      const prompt = this.messages.length === 0 ? this.contextBlock + text : text;
      const content: UserMessage["content"] = images.length
        ? [
            ...(prompt ? [{ type: "text" as const, text: prompt }] : []),
            ...images.map((image) => ({ type: "image" as const, mediaType: image.mediaType, data: image.data })),
          ]
        : prompt;
      this.session.messages.push({ role: "user", content });
      this.session.save();
      this.session.log(`user: ${text.slice(0, 200)}${images.length ? ` (+${images.length} image(s))` : ""}`);
      return await this.runTurn();
    } finally {
      this.busy = false;
      this.controller = null;
      this.session.save();
      this.session.writeMeta();
    }
  }

  private emit(event: AgentEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // A display must never break the loop.
      }
    }
  }

  private syncFromDisk(when: string): void {
    const result = this.session.reloadIfEdited(this.lang);
    if (result.edited) {
      this.session.log(`transcript adopted (${when})`);
      this.emit({ type: "note", text: this.text.contextEdited });
    } else if (result.error) {
      this.session.log(`transcript edit rejected: ${result.error}`);
      this.session.setNotice(`${this.text.noticePrefix} ${result.error}${this.text.keptOwnCopy}`);
    }
  }

  private async runTurn(): Promise<TurnResult> {
    const startedAt = Date.now();
    const startTurn = this.session.turn;
    let emptyReplies = 0;

    for (;;) {
      if (this.abortRequested) {
        const text = this.text.aborted;
        this.session.log(`turn ${startTurn}: aborted`);
        this.session.save();
        this.session.writeMeta();
        this.emit({ type: "done", text, status: "aborted" });
        return { status: "aborted", text };
      }
      if (this.session.turn - startTurn >= this.config.maxTurns) {
        const text = this.text.maxTurns(this.config.maxTurns);
        this.emit({ type: "done", text, status: "max-turns" });
        return { status: "max-turns", text };
      }
      this.syncFromDisk("before the request");
      const notice = this.session.takeNotice();
      if (notice) this.session.messages.push({ role: "user", content: notice });

      this.session.turn += 1;
      const turn = this.session.turn;
      // A hand-edited or interrupted transcript can carry tool calls that were never answered,
      // or results whose call is gone; either one makes the next request fail.
      const repaired = repairToolCalls(this.session.messages, this.text.missingToolResult);
      if (repaired.filled > 0 || repaired.dropped > 0) {
        if (repaired.filled > 0) {
          this.session.log(`turn ${turn}: filled ${repaired.filled} missing tool result(s)`);
          this.emit({ type: "note", text: this.text.repairedToolCalls(repaired.filled) });
        }
        if (repaired.dropped > 0) {
          this.session.log(`turn ${turn}: dropped ${repaired.dropped} stray tool result(s)`);
          this.emit({ type: "note", text: this.text.strayToolResults(repaired.dropped) });
        }
        this.session.save();
      }
      this.session.log(
        `turn ${turn}: request (${this.messages.length} messages, ~${estimateTokens(this.messages)} tokens)`,
      );
      this.emit({ type: "turn-start", turn });

      const controller = new AbortController();
      this.controller = controller;
      let result: ModelResult;
      try {
        result = await this.provider.complete({
          system: this.systemPrompt,
          messages: this.messages,
          tools: this.tools,
          signal: controller.signal,
          onText: (delta) => this.emit({ type: "text-delta", delta }),
          onReasoning: (delta) => this.emit({ type: "reasoning-delta", delta }),
        });
      } catch (error) {
        this.controller = null;
        if (this.abortRequested || isAbortError(error)) {
          const text = this.text.aborted;
          this.session.log(`turn ${turn}: aborted`);
          this.emit({ type: "done", text, status: "aborted" });
          return { status: "aborted", text };
        }
        const message = describeError(error, this.config);
        this.session.log(`turn ${turn}: error ${message}`);
        this.emit({ type: "error", message });
        this.emit({ type: "done", text: message, status: "error" });
        return { status: "error", text: message };
      }

      this.recordUsage(result.usage);
      this.lastContextTokens = result.usage.inputTokens || estimateTokens(this.messages);
      const calls = result.message.toolCalls ?? [];
      const reply = result.message.content ?? "";
      const cutOff = result.finishReason === "length" || result.finishReason === "max_tokens";

      if (!reply.trim() && !calls.length && !cutOff) {
        emptyReplies += 1;
        if (emptyReplies >= 2) {
          const text = this.text.emptyReply;
          this.session.log(`turn ${turn}: ${text}`);
          this.emit({ type: "error", message: text });
          this.emit({ type: "done", text, status: "empty-reply" });
          return { status: "empty-reply", text };
        }
        this.session.log(`turn ${turn}: empty reply, retrying`);
        await sleep(EMPTY_REPLY_DELAY_MS, controller.signal).catch(() => undefined);
        continue;
      }
      emptyReplies = 0;

      this.session.messages.push({
        role: "assistant",
        content: reply,
        ...(result.message.reasoning ? { reasoning: result.message.reasoning } : {}),
        ...(calls.length ? { toolCalls: calls } : {}),
      });
      this.session.log(`turn ${turn}: reply ${reply.length} chars, ${calls.length} tool calls`);

      if (!calls.length) {
        this.controller = null;
        this.session.save();
        this.session.writeMeta();
        this.emit({
          type: "turn-end",
          turn,
          usage: result.usage,
          contextTokens: this.lastContextTokens,
          costUsd: this.costUsd,
          elapsedMs: Date.now() - startedAt,
        });
        if (cutOff) {
          this.session.setNotice(`${this.text.noticePrefix} ${this.text.cutOff}`);
          this.session.save();
          continue;
        }
        this.emit({ type: "done", text: reply, status: "done" });
        return { status: "done", text: reply };
      }

      const answered = new Set<string>();
      try {
        for (const call of calls) {
          const outcome = await this.runTool(call);
          this.session.messages.push({ role: "tool", toolCallId: call.id, content: outcome });
          answered.add(call.id);
        }
      } catch (error) {
        // The transcript goes to disk as it is, so answer every call this turn will not run.
        this.answerRemainingCalls(calls, answered);
        this.controller = null;
        if (this.abortRequested || isAbortError(error)) {
          const text = this.text.aborted;
          this.session.log(`turn ${turn}: aborted during a tool call`);
          this.session.save();
          this.session.writeMeta();
          this.emit({ type: "done", text, status: "aborted" });
          return { status: "aborted", text };
        }
        throw error;
      }
      this.controller = null;

      this.syncFromDisk("mid-turn");
      const queued = this.session.takeNotice();
      if (queued) this.session.messages.push({ role: "user", content: queued });
      if (this.config.statusLine) {
        this.session.messages.push({ role: "user", content: this.statusLine() });
      }
      this.session.save();
      this.session.writeMeta();
      this.emit({
        type: "turn-end",
        turn,
        usage: result.usage,
        contextTokens: this.lastContextTokens,
        costUsd: this.costUsd,
        elapsedMs: Date.now() - startedAt,
      });
    }
  }

  private async runTool(call: ToolCall): Promise<string> {
    let args: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(call.arguments || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
      args = parsed as Record<string, unknown>;
    } catch (error) {
      const text = this.text.notJsonObject(call.name, (error as Error).message);
      this.session.log(text);
      this.emit({ type: "tool-start", name: call.name, args: {} });
      this.emit({ type: "tool-end", name: call.name, exitCode: null, durationMs: 0, result: text });
      return text;
    }

    const invalid = invalidArguments(call.name, args, this.lang);
    this.emit({ type: "tool-start", name: call.name, args });
    if (invalid) {
      this.session.log(invalid);
      this.emit({ type: "tool-end", name: call.name, exitCode: null, durationMs: 0, result: invalid });
      return invalid;
    }

    const command = String(args.command);
    const timeoutS = clampTimeout(args.timeout_s, this.config.bashTimeoutMs);
    const startedAt = Date.now();
    try {
      const result = await runBash({
        command,
        cwd: this.config.cwd,
        timeoutMs: timeoutS * 1000,
        shell: this.config.shell,
        signal: this.controller?.signal,
        onOutput: (chunk) => this.emit({ type: "tool-output", delta: chunk }),
      });
      let outputPath: string | undefined;
      let text = result.output.trimEnd();
      if (text.length > this.config.toolOutputMaxChars) {
        outputPath = this.session.writeOutput(result.output);
        text = truncateMiddle(text, this.config.toolOutputMaxChars, outputPath, this.lang).text;
      }
      const exitNote = result.timedOut
        ? this.text.timedOut(timeoutS)
        : this.text.exitCode(result.exitCode, (result.durationMs / 1000).toFixed(1));
      text = text ? `${text.replace(/\n+$/, "")}\n${exitNote}` : exitNote;
      this.session.log(
        `tool bash (${formatDuration(result.durationMs)}, exit ${result.exitCode}): ${command.slice(0, 160)}`,
      );
      this.emit({
        type: "tool-end",
        name: call.name,
        exitCode: result.exitCode,
        durationMs: Date.now() - startedAt,
        result: text,
        ...(outputPath ? { outputPath } : {}),
      });
      return text;
    } catch (error) {
      if (isAbortError(error)) throw error;
      const text = this.text.toolFailed(call.name, (error as Error).message);
      this.session.log(text);
      this.emit({
        type: "tool-end",
        name: call.name,
        exitCode: null,
        durationMs: Date.now() - startedAt,
        result: text,
      });
      return text;
    }
  }

  /** Answer the tool calls of this turn that will not produce a result. */
  private answerRemainingCalls(calls: ToolCall[], answered: Set<string>): void {
    for (const call of calls) {
      if (answered.has(call.id)) continue;
      this.session.messages.push({ role: "tool", toolCallId: call.id, content: this.text.aborted });
    }
  }

  private recordUsage(usage: Usage): void {
    const before = this.session.usage;
    this.session.usage = addUsage(before, usage);
    const pricing = this.config.pricing;
    if (!pricing) {
      this.costUsd = null;
    } else {
      const cached = Math.min(usage.cachedTokens, usage.inputTokens);
      const fresh = usage.inputTokens - cached;
      const delta =
        (fresh / 1_000_000) * (pricing.inputPerMTok ?? 0) +
        (cached / 1_000_000) * (pricing.cachedPerMTok ?? pricing.inputPerMTok ?? 0) +
        (usage.outputTokens / 1_000_000) * (pricing.outputPerMTok ?? 0);
      this.costUsd = (this.costUsd ?? 0) + delta;
    }
    this.session.costUsd = this.costUsd;
  }

  private statusLine(): string {
    const usage = this.session.usage;
    const elapsed = (Date.now() - Date.parse(this.session.createdAt)) / 60_000;
    return this.text.statusLine({
      turn: this.session.turn,
      context: formatTokens(this.lastContextTokens),
      window: this.config.contextWindow ? ` / ${formatTokens(this.config.contextWindow)}` : "",
      input: formatTokens(usage.inputTokens),
      cached: formatTokens(usage.cachedTokens),
      output: formatTokens(usage.outputTokens),
      cost: this.costUsd === null ? "" : this.text.cost(formatUsd(this.costUsd)),
      minutes: elapsed < 1 ? "<1" : elapsed.toFixed(1),
    });
  }
}

/** Index of the last real user message; harness status lines and notes are skipped. */
function lastUserIndex(messages: Message[]): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.role !== "user") continue;
    if (isHarnessNote(message.content)) continue;
    return index;
  }
  return -1;
}

function isHarnessNote(content: string | ContentPart[]): boolean {
  const text =
    typeof content === "string"
      ? content
      : content
          .filter((part) => part.type === "text")
          .map((part) => (part.type === "text" ? part.text : ""))
          .join("\n");
  return text.trimStart().startsWith("[harness]");
}

function clampTimeout(raw: unknown, defaultMs: number): number {
  const value = typeof raw === "string" ? Number(raw) : raw;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return Math.round(defaultMs / 1000);
  return Math.min(86_400, Math.max(1, value));
}

function describeError(error: unknown, config: QimingConfig): string {
  const message = error instanceof Error ? error.message : String(error);
  const hint = config.provider === "anthropic" ? "ANTHROPIC_BASE_URL/ANTHROPIC_API_KEY" : "OPENAI_API_KEY";
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|getaddrinfo/i.test(message)) {
    return `cannot reach ${config.apiBase} (${message}). Check apiBase and the network (${hint}).`;
  }
  return message;
}

/** Create an agent from the environment and the config files. */
export function createAgent(options: StartOptions = {}): Agent {
  const config = loadConfig({
    cwd: options.cwd,
    configPath: options.configPath,
    env: options.env,
    overrides: {
      model: options.model,
      provider: options.provider,
      apiBase: options.apiBase,
      maxTurns: options.maxTurns,
      reasoningEffort: options.reasoningEffort,
    },
  });
  const session = openSession(config, options);
  const provider = options.providerImpl ?? createProvider(config);
  return new Agent(config, session, provider, options.lang);
}

export function openSession(config: QimingConfig, options: Pick<StartOptions, "resume" | "sessionId"> = {}): Session {
  const init = {
    home: config.home,
    cwd: config.cwd,
    model: config.model,
    provider: config.provider,
  };
  if (options.sessionId) return Session.open(join(config.home, "sessions", options.sessionId), init);
  if (options.resume) {
    const latest = Session.latest(config.home, config.cwd);
    if (latest) return latest;
  }
  return Session.create(init);
}

