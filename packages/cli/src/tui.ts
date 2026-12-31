import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { emitKeypressEvents } from "node:readline";

import {
  createAgent,
  configTemplate,
  estimateTokens,
  formatDuration,
  formatTokens,
  formatUsd,
  type Agent,
  type AgentEvent,
} from "@qiming/core";

import { clip, fitSpans, glyphs, markdownSpans, sanitize, span, stringWidth, wrapSpans, type Span } from "./text.ts";
import { paint } from "./theme.ts";

interface UserBlock {
  kind: "user";
  text: string;
}

interface AssistantBlock {
  kind: "assistant";
  text: string;
  reasoning: string;
  streaming: boolean;
}

interface ToolBlock {
  kind: "tool";
  name: string;
  command: string;
  output: string;
  running: boolean;
  startedAt: number;
  durationMs: number | null;
  exitCode: number | null;
  outputPath?: string;
}

interface InfoBlock {
  kind: "info";
  text: string;
  tone: "dim" | "error" | "success" | "warning";
}

type Block = UserBlock | AssistantBlock | ToolBlock | InfoBlock;

interface Key {
  name?: string;
  ctrl?: boolean;
  meta?: boolean;
  shift?: boolean;
  sequence?: string;
}

export interface TuiOptions {
  agent: Agent;
  version: string;
}

const HELP = `qiming commands
  /new                start a fresh session
  /model <name>       switch model for this session
  /context            show the editable transcript and the context size
  /session            show the session directory
  /config             show provider, base URL and key variable
  /init               write a starter qiming.json here
  /clear              clear the visible conversation
  /help               this list
  /exit               leave

keys
  enter send · ctrl+j newline · esc stop the turn · ctrl+c exit · pageup/pagedown scroll`;

/** The OpenCode-style terminal interface: transcript above, input below, status at the bottom. */
export class Tui {
  private agent: Agent;
  private readonly version: string;
  private blocks: Block[] = [];
  private input = "";
  private caret = 0;
  private history: string[] = [];
  private historyIndex = 0;
  private draft = "";
  private busy = false;
  private scroll = 0;
  private spinner = 0;
  private spinnerTimer: ReturnType<typeof setInterval> | null = null;
  private renderTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: (() => void) | null = null;
  private resolveExit: ((code: number) => void) | null = null;
  private closed = false;
  private started = false;
  private lastStatus = "";

  constructor(options: TuiOptions) {
    this.agent = options.agent;
    this.version = options.version;
    this.subscribe();
  }

  start(): Promise<number> {
    this.setupTerminal();
    this.started = true;
    this.replayHistory();
    this.render();
    return new Promise((resolve) => {
      this.resolveExit = resolve;
    });
  }

  private subscribe(): void {
    this.unsubscribe?.();
    this.unsubscribe = this.agent.on((event) => this.onEvent(event));
  }

  private setupTerminal(): void {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      throw new Error('the interactive interface needs a terminal; use `qiming -p "task"` instead');
    }
    process.stdout.write("\x1b[?1049h\x1b[?25l");
    if (typeof process.stdin.setRawMode !== "function") {
      throw new Error("this terminal cannot switch to raw mode; use `qiming -p \"task\"` instead");
    }
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    emitKeypressEvents(process.stdin);
    process.stdin.on("keypress", this.onKey);
    process.stdout.on("resize", this.onResize);
    process.on("exit", this.cleanup);
  }

  private onResize = (): void => {
    this.render();
  };

  private cleanup = (): void => {
    if (this.closed) return;
    this.closed = true;
    if (this.spinnerTimer) clearInterval(this.spinnerTimer);
    if (this.renderTimer) clearTimeout(this.renderTimer);
    try {
      process.stdin.setRawMode(false);
    } catch {
      // Not a TTY any more.
    }
    process.stdin.pause();
    process.stdin.off("keypress", this.onKey);
    process.stdout.off("resize", this.onResize);
    process.off("exit", this.cleanup);
    this.unsubscribe?.();
    process.stdout.write("\x1b[?25h\x1b[?1049l");
  };

  private shutdown(code: number): void {
    this.cleanup();
    this.resolveExit?.(code);
  }

  // ---- events --------------------------------------------------------------------------------------------- //

  private onEvent(event: AgentEvent): void {
    switch (event.type) {
      case "text-delta": {
        const last = this.blocks[this.blocks.length - 1];
        if (last?.kind === "assistant" && last.streaming) {
          last.text += event.delta;
        } else {
          this.blocks.push({ kind: "assistant", text: event.delta, reasoning: "", streaming: true });
        }
        break;
      }
      case "reasoning-delta": {
        const last = this.blocks[this.blocks.length - 1];
        if (last?.kind === "assistant" && last.streaming) last.reasoning += event.delta;
        else this.blocks.push({ kind: "assistant", text: "", reasoning: event.delta, streaming: true });
        break;
      }
      case "tool-start": {
        const last = this.blocks[this.blocks.length - 1];
        if (last?.kind === "assistant") last.streaming = false;
        this.blocks.push({
          kind: "tool",
          name: event.name,
          command: typeof event.args.command === "string" ? event.args.command : JSON.stringify(event.args),
          output: "",
          running: true,
          startedAt: Date.now(),
          durationMs: null,
          exitCode: null,
        });
        break;
      }
      case "tool-output": {
        const tool = this.lastTool();
        if (tool) tool.output = sanitize(tool.output + event.delta).slice(-20_000);
        break;
      }
      case "tool-end": {
        const tool = this.lastTool();
        if (tool) {
          tool.running = false;
          tool.exitCode = event.exitCode;
          tool.durationMs = event.durationMs;
          if (event.outputPath) tool.outputPath = event.outputPath;
          if (!tool.output.trim()) tool.output = sanitize(event.result);
        }
        break;
      }
      case "note": {
        this.blocks.push({ kind: "info", text: event.text, tone: "dim" });
        break;
      }
      case "turn-end": {
        this.lastStatus =
          `turn ${event.turn} · ${formatTokens(event.contextTokens)} ctx · ` +
          `${formatTokens(event.usage.inputTokens)} in / ${formatTokens(event.usage.outputTokens)} out` +
          (event.costUsd === null ? "" : ` · ${formatUsd(event.costUsd)}`) +
          ` · ${formatDuration(event.elapsedMs)}`;
        break;
      }
      case "done": {
        this.finishAssistant();
        this.busy = false;
        this.stopSpinner();
        this.scroll = 0;
        if (event.status === "error") this.blocks.push({ kind: "info", text: event.text, tone: "error" });
        if (event.status === "aborted") this.blocks.push({ kind: "info", text: "turn stopped", tone: "dim" });
        break;
      }
      case "error": {
        this.finishAssistant();
        this.blocks.push({ kind: "info", text: event.message, tone: "error" });
        break;
      }
      default:
        break;
    }
    this.renderSoon();
  }

  private lastTool(): ToolBlock | null {
    for (let i = this.blocks.length - 1; i >= 0; i--) {
      const block = this.blocks[i]!;
      if (block.kind === "tool") return block;
    }
    return null;
  }

  private finishAssistant(): void {
    for (const block of this.blocks) {
      if (block.kind === "assistant") block.streaming = false;
    }
  }

  /** A resumed session: show what was already said, without the context block or status lines. */
  private replayHistory(): void {
    const pending = new Map<string, ToolBlock>();
    for (const message of this.agent.messages) {
      if (message.role === "user") {
        const text =
          typeof message.content === "string"
            ? message.content.replace(/^<context>[\s\S]*?<\/context>\n\n/, "")
            : message.content.map((part) => (part.type === "text" ? part.text : "[image]")).join("\n");
        if (!text.trim() || text.startsWith("[harness]")) continue;
        this.blocks.push({ kind: "user", text });
      } else if (message.role === "assistant") {
        if ((message.content ?? "").trim() || message.reasoning) {
          this.blocks.push({
            kind: "assistant",
            text: message.content ?? "",
            reasoning: message.reasoning ?? "",
            streaming: false,
          });
        }
        for (const call of message.toolCalls ?? []) {
          let command = "";
          try {
            const args = JSON.parse(call.arguments || "{}") as { command?: unknown };
            command = typeof args.command === "string" ? args.command : "";
          } catch {
            command = call.arguments;
          }
          const card: ToolBlock = {
            kind: "tool",
            name: call.name,
            command,
            output: "",
            running: false,
            startedAt: Date.now(),
            durationMs: null,
            exitCode: null,
          };
          pending.set(call.id, card);
          this.blocks.push(card);
        }
      } else {
        const card = pending.get(message.toolCallId);
        if (card) {
          card.output = sanitize(message.content);
          pending.delete(message.toolCallId);
        } else {
          this.blocks.push({
            kind: "tool",
            name: "bash",
            command: "",
            output: sanitize(message.content),
            running: false,
            startedAt: Date.now(),
            durationMs: null,
            exitCode: null,
          });
        }
      }
    }
  }


  // ---- rendering ------------------------------------------------------------------------------------------- //

  private renderSoon(): void {
    if (this.renderTimer) return;
    this.renderTimer = setTimeout(() => {
      this.renderTimer = null;
      this.render();
    }, 16);
  }

  private render(): void {
    if (this.closed || !this.started) return;
    const columns = process.stdout.columns || 100;
    const rows = process.stdout.rows || 32;
    const width = Math.max(30, Math.min(160, columns));
    const lines = this.buildFrame(width, rows);
    process.stdout.write(`\x1b[H${lines.map((line) => `\x1b[2K${line}`).join("\r\n")}\x1b[0J`);
  }

  private buildFrame(width: number, rows: number): string[] {
    const header = this.headerLines(width);
    const input = this.inputLines(width);
    const footer = this.footerLines(width);
    const chrome = input.length + 5;
    const bodyHeight = Math.max(1, rows - header.length - chrome);
    const body = this.bodyLines(width);
    const maxScroll = Math.max(0, body.length - bodyHeight);
    if (this.scroll > maxScroll) this.scroll = maxScroll;
    const end = body.length - this.scroll;
    const start = Math.max(0, end - bodyHeight);
    const visible: Span[][] = body.slice(start, end).map((line) => line);
    while (visible.length < bodyHeight) visible.unshift([]);

    const fit = (line: Span[]) => paint(fitSpans(line, width));
    return [
      ...header.map(fit),
      ...visible.map(fit),
      "",
      ...input.map(fit),
      ...footer.map(fit),
    ];
  }

  private headerLines(width: number): Span[][] {
    const model = `${this.agent.config.model} · ${this.agent.config.provider}`;
    const label = ` ${glyphs.diamond} qiming ${this.version} `;
    const top = [
      span(`  ${glyphs.corner}─`, "dim"),
      span(label, "accent"),
      span("─".repeat(Math.max(0, width - 4 - stringWidth(label) - stringWidth(` ${model} `) - 2)), "dim"),
      span(` ${model} `, "dim"),
      span(`─${glyphs.topRight}`, "dim"),
    ];
    const session = this.agent.session.id.slice(0, 17);
    const info = clip(`${this.agent.config.cwd} · session ${session}`, Math.max(1, width - 6));
    const pad = " ".repeat(Math.max(0, width - 6 - stringWidth(info)));
    const middle = [span("  │ ", "dim"), span(info, "dim"), span(pad, "dim"), span(" │", "dim")];
    const rule = "─".repeat(Math.max(0, width - 4));
    const bottom = [span(`  ${glyphs.end}${rule}${glyphs.bottomRight}`, "dim")];
    return [top, middle, bottom, []];
  }

  private footerLines(_width: number): Span[][] {
    const agent = this.agent;
    const spinner = this.busy ? `${glyphs.spinner[this.spinner % glyphs.spinner.length]} ` : "";
    const parts: Span[] = [
      span(`  ${spinner}`, "accent"),
      span("qiming", "dim"),
      span(` · ${agent.config.model}`, "accent"),
    ];
    const context = formatTokens(agent.lastContextTokens);
    const cost = agent.costUsd === null ? "" : ` · ${formatUsd(agent.costUsd)}`;
    const pending = agent.running ? " · working" : this.lastStatus ? ` · ${this.lastStatus}` : "";
    parts.push(span(`  · ${context} ctx${cost}${pending}`, "dim"));
    if (this.scroll > 0) parts.push(span(`  · scrolled ${this.scroll}`, "warning"));
    const hints = "  enter send · ctrl+j newline · esc stop · /help · ctrl+c exit";
    return [parts, [span(hints, "dim")]];
  }

  private inputLines(width: number): Span[][] {
    const inner = Math.max(12, width - 6);
    let content: Span[];
    if (!this.input) {
      content = [span(glyphs.caret, "accent"), span(" Ask Qiming to do something…", "dim")];
    } else {
      const before = this.input.slice(0, this.caret);
      const after = this.input.slice(this.caret);
      content = [span(before, "user"), span(glyphs.caret, "accent"), span(after, "user")];
    }
    const wrapped = wrapSpans(content, inner);
    const bar = "─".repeat(Math.max(0, width - 4));
    const lines: Span[][] = [[span(`  ${glyphs.corner}${bar}${glyphs.topRight}`, "dim")]];
    for (const line of wrapped) {
      const used = stringWidth(line.map((part) => part.text).join(""));
      lines.push([
        span(`  ${glyphs.bar} `, "accent"),
        ...line,
        span(" ".repeat(Math.max(0, inner - used)), "text"),
        span(` ${glyphs.bar}`, "accent"),
      ]);
    }
    lines.push([span(`  ${glyphs.end}${bar}${glyphs.bottomRight}`, "dim")]);
    return lines;
  }

  private bodyLines(width: number): Span[][] {
    const lines: Span[][] = [];
    for (const block of this.blocks) {
      lines.push(...this.blockLines(block, width));
      if (block.kind !== "info") lines.push([]);
    }
    while (lines.length && lines[lines.length - 1]!.length === 0) lines.pop();
    if (!this.blocks.length) {
      lines.push(
        [span("  Ask for a change, a bug fix or an explanation. The agent has one tool: bash.", "dim")],
        [],
        [span("  Your context is a file you can edit; see /context.", "dim")],
      );
    }
    return lines;
  }


  private blockLines(block: Block, width: number): Span[][] {
    switch (block.kind) {
      case "user":
        return this.userLines(block, width);
      case "assistant":
        return this.assistantLines(block, width);
      case "tool":
        return this.toolLines(block, width);
      case "info":
        return this.infoLines(block, width);
    }
  }

  private userLines(block: UserBlock, width: number): Span[][] {
    const wrapped = wrapSpans([span(sanitize(block.text), "user")], Math.max(10, width - 4));
    return wrapped.map((line, index) => [span(index === 0 ? `  ${glyphs.arrow} ` : "    ", "accent"), ...line]);
  }

  private assistantLines(block: AssistantBlock, width: number): Span[][] {
    const lines: Span[][] = [];
    const reasoning = sanitize(block.reasoning).trim();
    const text = sanitize(block.text);
    if (!text.trim() && reasoning) {
      lines.push([span("  ◌ thinking", "dim")]);
      const tail = reasoning.split("\n").slice(-4);
      for (const line of tail) {
        const wrapped = wrapSpans([span(line, "reasoning")], Math.max(10, width - 6));
        for (const piece of wrapped) lines.push([span("    ", "dim"), ...piece]);
      }
    }
    if (text.trim()) {
      const wrapped = wrapSpans(markdownSpans(text), Math.max(10, width - 4));
      if (block.streaming) {
        const last = wrapped[wrapped.length - 1] ?? [];
        last.push(span(glyphs.caret, "accent"));
        wrapped[wrapped.length - 1] = last;
      }
      for (const line of wrapped) lines.push([span("  ", "text"), ...line]);
    } else if (block.streaming && !reasoning) {
      lines.push([span("  ", "text"), span(glyphs.caret, "accent")]);
    }
    return lines;
  }

  private toolLines(block: ToolBlock, width: number): Span[][] {
    const lines: Span[][] = [];
    const elapsed = block.running ? Date.now() - block.startedAt : (block.durationMs ?? 0);
    const meta = block.running
      ? `running ${formatDuration(elapsed)}`
      : `${formatDuration(elapsed)} · exit ${block.exitCode ?? "none"}`;
    const header: Span[] = [span(`  ${glyphs.corner}─ `, "dim"), span(block.name, "accent")];
    const used = stringWidth(`  ${glyphs.corner}─ ${block.name} · ${meta}`);
    header.push(span(` · ${meta} `, block.exitCode && block.exitCode !== 0 ? "error" : "dim"));
    header.push(span("─".repeat(Math.max(0, width - used - 2)), "dim"));
    header.push(span(glyphs.topRight, "dim"));
    lines.push(header);

    const command = sanitize(block.command).trim();
    const commandWidth = Math.max(10, width - 6);
    for (const piece of wrapSpans([span("$ ", "dim"), span(command, "code")], commandWidth)) {
      lines.push([span(`  ${glyphs.bar} `, "dim"), ...piece]);
    }

    const output = sanitize(block.output).replace(/\n+$/, "");
    if (output.trim()) {
      const all = output.split("\n");
      const limit = block.running ? 6 : 8;
      const shown = all.slice(-limit);
      if (all.length > shown.length) {
        lines.push([span(`  ${glyphs.bar} `, "dim"), span(`… ${all.length - shown.length} earlier lines`, "dim")]);
      }
      for (const line of shown) {
        for (const piece of wrapSpans([span(line, "dim")], commandWidth)) {
          lines.push([span(`  ${glyphs.bar} `, "dim"), ...piece]);
        }
      }
      if (block.outputPath) {
        lines.push([span(`  ${glyphs.bar} `, "dim"), span(`full output: ${block.outputPath}`, "dim")]);
      }
    }
    if (!block.running) lines.push([span(`  ${glyphs.end}${"─".repeat(Math.max(0, width - 4))}${glyphs.bottomRight}`, "dim")]);
    return lines;
  }

  private infoLines(block: InfoBlock, width: number): Span[][] {
    const style = block.tone;
    return wrapSpans([span(block.text, style)], Math.max(10, width - 6)).map((line, index) => [
      span(index === 0 ? "  · " : "    ", "dim"),
      ...line,
    ]);
  }

  private startSpinner(): void {
    if (this.spinnerTimer) return;
    this.spinnerTimer = setInterval(() => {
      this.spinner += 1;
      this.render();
    }, 120);
  }

  private stopSpinner(): void {
    if (this.spinnerTimer) clearInterval(this.spinnerTimer);
    this.spinnerTimer = null;
  }


  // ---- input ----------------------------------------------------------------------------------------------- //

  private onKey = (sequence: string | undefined, key: Key): void => {
    const seq = key.sequence ?? sequence ?? "";

    if (key.ctrl && key.name === "c") {
      if (this.busy) this.agent.abort();
      else if (this.input) this.clearInput();
      else this.shutdown(0);
      return;
    }
    if (key.ctrl && key.name === "d" && !this.input) {
      this.shutdown(0);
      return;
    }
    if (key.name === "escape") {
      if (this.busy) {
        this.agent.abort();
        this.blocks.push({ kind: "info", text: "stopping…", tone: "dim" });
      } else {
        this.clearInput();
      }
      this.render();
      return;
    }
    if (seq === "\r") {
      this.submit();
      return;
    }
    if (seq === "\n") {
      this.insert("\n");
      this.render();
      return;
    }
    if (key.ctrl && key.name === "l") {
      this.blocks = [];
      this.render();
      return;
    }
    if (key.ctrl && key.name === "u") {
      this.clearInput();
      this.render();
      return;
    }
    if (key.ctrl && key.name === "a") return this.moveCaretTo(0);
    if (key.ctrl && key.name === "e") return this.moveCaretTo(this.input.length);

    switch (key.name) {
      case "backspace": {
        if (this.caret > 0) {
          const start = previousIndex(this.input, this.caret);
          this.input = this.input.slice(0, start) + this.input.slice(this.caret);
          this.caret = start;
        }
        break;
      }
      case "delete": {
        if (this.caret < this.input.length) {
          const end = nextIndex(this.input, this.caret);
          this.input = this.input.slice(0, this.caret) + this.input.slice(end);
        }
        break;
      }
      case "left":
        this.caret = previousIndex(this.input, this.caret);
        break;
      case "right":
        this.caret = nextIndex(this.input, this.caret);
        break;
      case "home":
        this.caret = 0;
        break;
      case "end":
        this.caret = this.input.length;
        break;
      case "up":
        this.historyUp();
        break;
      case "down":
        this.historyDown();
        break;
      case "pageup":
        this.scroll += 10;
        break;
      case "pagedown":
        this.scroll = Math.max(0, this.scroll - 10);
        break;
      case "tab":
        break;
      default: {
        if (seq && !key.ctrl && !key.meta && !seq.startsWith("\x1b")) {
          const printable = seq.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
          if (printable) this.insert(printable);
        }
        break;
      }
    }
    this.render();
  };

  private insert(text: string): void {
    this.input = this.input.slice(0, this.caret) + text + this.input.slice(this.caret);
    this.caret += text.length;
    this.scroll = 0;
  }

  private moveCaretTo(index: number): void {
    this.caret = Math.max(0, Math.min(this.input.length, index));
    this.render();
  }

  private clearInput(): void {
    this.input = "";
    this.caret = 0;
  }

  private historyUp(): void {
    if (!this.history.length) return;
    if (this.historyIndex >= this.history.length) this.draft = this.input;
    this.historyIndex = Math.max(0, this.historyIndex - 1);
    this.input = this.history[this.historyIndex] ?? "";
    this.caret = this.input.length;
  }

  private historyDown(): void {
    if (this.historyIndex >= this.history.length) return;
    this.historyIndex += 1;
    this.input = this.historyIndex >= this.history.length ? this.draft : (this.history[this.historyIndex] ?? "");
    this.caret = this.input.length;
  }

  private submit(): void {
    const text = this.input.trim();
    const raw = this.input;
    this.clearInput();
    if (!text) {
      this.render();
      return;
    }
    this.history.push(raw);
    this.historyIndex = this.history.length;
    this.draft = "";
    if (text.startsWith("/")) {
      try {
        this.slash(text);
      } catch (error) {
        this.blocks.push({ kind: "info", text: (error as Error).message, tone: "error" });
        this.render();
      }
      return;
    }
    void this.prompt(text);
  }

  private async prompt(text: string): Promise<void> {
    this.busy = true;
    this.scroll = 0;
    this.blocks.push({ kind: "user", text });
    this.startSpinner();
    this.render();
    try {
      await this.agent.send(text);
    } catch (error) {
      this.blocks.push({ kind: "info", text: (error as Error).message, tone: "error" });
    } finally {
      this.busy = false;
      this.stopSpinner();
      this.render();
    }
  }


  private slash(line: string): void {
    const [command = "", ...rest] = line.slice(1).split(/\s+/);
    const argument = rest.join(" ").trim();
    switch (command.toLowerCase()) {
      case "help":
      case "?":
        this.blocks.push({ kind: "info", text: HELP, tone: "dim" });
        break;
      case "exit":
      case "quit":
        this.shutdown(0);
        return;
      case "clear":
        this.blocks = [];
        break;
      case "new": {
        if (this.busy) {
          this.blocks.push({ kind: "info", text: "stop the running turn first (esc)", tone: "warning" });
          break;
        }
        const agent = createAgent({
          cwd: this.agent.config.cwd,
          provider: this.agent.config.provider,
          model: this.agent.config.model,
          apiBase: this.agent.config.apiBase,
        });
        this.agent = agent;
        this.subscribe();
        this.blocks = [];
        this.lastStatus = "";
        this.blocks.push({ kind: "info", text: `new session ${agent.session.id}`, tone: "success" });
        break;
      }
      case "model": {
        if (!argument) {
          this.blocks.push({ kind: "info", text: `model: ${this.agent.config.model}`, tone: "dim" });
        } else {
          this.agent.config.model = argument;
          this.blocks.push({ kind: "info", text: `model set to ${argument} for this session`, tone: "success" });
        }
        break;
      }
      case "context": {
        const session = this.agent.session;
        const size = session.transcriptSize;
        const tokens = estimateTokens(session.messages);
        this.blocks.push({
          kind: "info",
          text:
            `transcript: ${session.transcriptPath}\n` +
            `${(size / 1024).toFixed(1)} KB · ${session.messages.length} messages · ~${formatTokens(tokens)} tokens\n` +
            `Edit it with an editor or with bash; the next request sends your version.`,
          tone: "dim",
        });
        break;
      }
      case "session":
        this.blocks.push({ kind: "info", text: this.agent.session.dir, tone: "dim" });
        break;
      case "config": {
        const config = this.agent.config;
        this.blocks.push({
          kind: "info",
          text:
            `provider: ${config.provider}\nmodel: ${config.model}\napiBase: ${config.apiBase}\n` +
            `key: ${config.apiKey ? "set" : "missing"} (${config.apiKeyEnv})\ncwd: ${config.cwd}\nshell: ${this.agent.shellLabel}`,
          tone: "dim",
        });
        break;
      }
      case "init": {
        const file = join(this.agent.config.cwd, "qiming.json");
        if (existsSync(file)) {
          this.blocks.push({ kind: "info", text: `${file} already exists`, tone: "warning" });
        } else {
          writeFileSync(file, configTemplate(this.agent.config.provider), "utf8");
          this.blocks.push({ kind: "info", text: `wrote ${file}`, tone: "success" });
        }
        break;
      }
      default:
        this.blocks.push({ kind: "info", text: `unknown command /${command}; try /help`, tone: "warning" });
        break;
    }
    this.render();
  }
}

function previousIndex(text: string, index: number): number {
  if (index <= 0) return 0;
  const code = text.charCodeAt(index - 1);
  if (code >= 0xdc00 && code <= 0xdfff && index >= 2) return index - 2;
  return index - 1;
}

function nextIndex(text: string, index: number): number {
  if (index >= text.length) return text.length;
  const code = text.charCodeAt(index);
  if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) return index + 2;
  return index + 1;
}

