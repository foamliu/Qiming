import { existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import {
  BoxRenderable,
  MarkdownRenderable,
  ScrollBoxRenderable,
  StyledText,
  SyntaxStyle,
  TextareaRenderable,
  TextRenderable,
  createCliRenderer,
  getTreeSitterClient,
  type CliRenderer,
  type KeyEvent,
  type Renderable,
  type TextChunk,
  type TreeSitterClient,
} from "@opentui/core";

import {
  configTemplate,
  createAgent,
  estimateTokens,
  formatDuration,
  formatTokens,
  formatUsd,
  type Agent,
  type AgentEvent,
} from "@qiming/core";

import { runtimeProblem } from "./runtime.ts";
import { displayPath, expandTabs, glyphs, sanitize, wrapCells, type Style } from "./text.ts";
import { forcedThemeMode, theme, type Theme, type ThemeMode } from "./theme.ts";

interface UserBlock {
  kind: "user";
  text: string;
}

interface AssistantBlock {
  kind: "assistant";
  text: string;
  reasoning: string;
  streaming: boolean;
  /** When the first reasoning delta arrived, and how long the trace took once it ended. */
  reasoningStartedAt?: number;
  reasoningMs?: number;
}

interface ToolBlock {
  kind: "tool";
  name: string;
  command: string;
  output: string;
  running: boolean;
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

export interface TuiOptions {
  agent: Agent;
  version: string;
  /** Mount into a renderer someone else owns; `start()` creates one when this is omitted. */
  renderer?: CliRenderer;
  /** `--config` path the agent was created with; `/new` reuses it instead of re-resolving defaults. */
  configPath?: string;
}

/** A block's renderables: one subtree that is updated in place while the block grows. */
interface BlockView {
  root: Renderable;
  update(): void;
  destroy(): void;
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

const HINTS_IDLE = "enter send · ctrl+j newline · /help · ctrl+c exit";
const HINTS_RUNNING = "esc stop · ctrl+j newline · /help";
const PLACEHOLDER = " Ask Qiming to do something…";

/** "thought for 3s" once the duration is known, "thinking" while it is not (same rounding as desktop). */
function thoughtLabel(durationMs: number | null | undefined): string {
  if (durationMs === null || durationMs === undefined) return "thinking";
  const seconds = durationMs === 0 ? 0 : Math.max(1, Math.round(durationMs / 1000));
  return `thought for ${seconds}s`;
}

/** The OpenCode-style terminal interface: transcript above, input below, status at the bottom. */
export class Tui {
  private agent: Agent;
  private readonly version: string;
  private readonly configPath: string | undefined;
  private renderer: CliRenderer | null;
  private ownsRenderer = false;
  private theme: Theme = theme(forcedThemeMode() ?? "dark");
  private blocks: Block[] = [];
  private history: string[] = [];
  private historyIndex = 0;
  private draft = "";
  private busy = false;
  private spinner = 0;
  private spinnerTimer: ReturnType<typeof setInterval> | null = null;
  private renderTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: (() => void) | null = null;
  private resolveExit: ((code: number) => void) | null = null;
  private closed = false;
  private started = false;
  private lastStatus = "";

  private root: BoxRenderable | null = null;
  private header!: TextRenderable;
  private headerRight: TextRenderable | null = null;
  private transcriptScroll!: ScrollBoxRenderable;
  private transcript!: BoxRenderable;
  private composer!: BoxRenderable;
  private input!: TextareaRenderable;
  private status!: TextRenderable;
  private hints!: TextRenderable;
  private syntaxStyle: SyntaxStyle | null = null;
  private treeSitter: TreeSitterClient | null = null;
  private readonly views = new Map<Block, BlockView>();
  private emptyRoot: BoxRenderable | null = null;

  constructor(options: TuiOptions) {
    this.agent = options.agent;
    this.version = options.version;
    this.configPath = options.configPath;
    this.renderer = options.renderer ?? null;
    this.subscribe();
  }

  async start(): Promise<number> {
    if (!this.renderer) {
      if (!process.stdin.isTTY || !process.stdout.isTTY) {
        throw new Error('the interactive interface needs a terminal; use `qiming -p "task"` instead');
      }
      const problem = runtimeProblem();
      if (problem) throw new Error(problem);
      this.renderer = await createCliRenderer({
        exitOnCtrlC: false,
        useMouse: true,
        screenMode: "alternate-screen",
        backgroundColor: this.theme.palette.background,
      });
      this.ownsRenderer = true;
    }
    this.attach(this.renderer);
    return new Promise((resolve) => {
      this.resolveExit = resolve;
    });
  }

  /** Build the view inside *renderer*, wire the keys and show what the session already holds. */
  attach(renderer: CliRenderer): void {
    if (this.started) return;
    this.renderer = renderer;
    this.started = true;
    this.followTerminalTheme(renderer.themeMode ?? null);
    renderer.setBackgroundColor(this.theme.palette.background);
    this.build(renderer);
    renderer.keyInput.on("keypress", this.onKey);
    renderer.on("destroy", this.onRendererDestroy);
    renderer.on("theme_mode", this.onThemeMode);
    this.replayHistory();
    this.refresh();
  }

  /** Take the terminal's light/dark mode unless QIMING_THEME pins one. */
  private followTerminalTheme(mode: ThemeMode | null): void {
    if (!mode || forcedThemeMode() || mode === this.theme.mode) return;
    this.theme = theme(mode);
  }

  private onThemeMode = (mode: ThemeMode): void => {
    if (forcedThemeMode() || mode === this.theme.mode) return;
    this.theme = theme(mode);
    this.rebuild();
  };

  /** Swap the palette: every colour is set where its renderable is created, so the tree is rebuilt. */
  private rebuild(): void {
    const renderer = this.renderer;
    if (!renderer || this.closed) return;
    this.root?.destroyRecursively();
    this.root = null;
    this.views.clear();
    this.emptyRoot = null;
    renderer.setBackgroundColor(this.theme.palette.background);
    this.build(renderer);
    this.refresh();
  }

  /** The renderer going away (signal, `renderer.destroy()`, a test teardown) ends the interface. */
  private onRendererDestroy = (): void => {
    this.cleanup();
  };

  private chunk(text: string, style: Style): TextChunk {
    if (!text) return { __isChunk: true, text };
    const spec = this.theme.styles[style];
    return { __isChunk: true, text, fg: spec.color, attributes: spec.attributes };
  }

  private styled(parts: Array<[string, Style]>): StyledText {
    return new StyledText(parts.map(([text, style]) => this.chunk(text, style)));
  }

  // ---- view ----------------------------------------------------------------------------------------------- //

  private build(renderer: CliRenderer): void {
    const root = new BoxRenderable(renderer, {
      id: "qiming",
      width: "100%",
      height: "100%",
      flexDirection: "column",
      backgroundColor: this.theme.palette.background,
    });

    const headerRow = new BoxRenderable(renderer, {
      id: "header",
      flexDirection: "row",
      flexShrink: 0,
      paddingX: 1,
      gap: 1,
    });
    this.header = new TextRenderable(renderer, {
      id: "header-left",
      content: "",
      wrapMode: "none",
      truncate: true,
      flexGrow: 1,
      flexShrink: 1,
    });
    this.headerRight = new TextRenderable(renderer, {
      id: "header-right",
      content: "",
      wrapMode: "none",
      truncate: true,
      flexShrink: 0,
    });
    headerRow.add(this.header);
    headerRow.add(this.headerRight);
    root.add(headerRow);

    this.transcriptScroll = new ScrollBoxRenderable(renderer, {
      id: "transcript",
      flexGrow: 1,
      flexShrink: 1,
      minHeight: 3,
      paddingX: 1,
      paddingTop: 1,
      marginBottom: 1,
      scrollX: false,
      scrollY: true,
      stickyScroll: true,
      stickyStart: "bottom",
      verticalScrollbarOptions: {
        showArrows: false,
        trackOptions: { foregroundColor: this.theme.palette.borderSoft, backgroundColor: "transparent" },
      },
    });
    this.transcript = new BoxRenderable(renderer, {
      id: "transcript-content",
      flexDirection: "column",
      width: "100%",
    });
    this.transcriptScroll.add(this.transcript);
    root.add(this.transcriptScroll);

    // A quiet frame while idle; updateStatus() lights it up in the accent while a turn runs.
    const composer = new BoxRenderable(renderer, {
      id: "composer",
      border: true,
      borderStyle: "rounded",
      borderColor: this.theme.palette.border,
      backgroundColor: this.theme.palette.panel,
      paddingX: 1,
      marginX: 1,
      flexShrink: 0,
    });
    this.composer = composer;
    this.input = new TextareaRenderable(renderer, {
      id: "input",
      placeholder: PLACEHOLDER,
      placeholderColor: this.theme.palette.dim,
      textColor: this.theme.palette.text,
      backgroundColor: "transparent",
      focusedBackgroundColor: "transparent",
      focusedTextColor: this.theme.palette.text,
      cursorColor: this.theme.palette.accent,
      minHeight: 1,
      maxHeight: 8,
      keyBindings: [
        { name: "return", action: "submit" },
        { name: "kpenter", action: "submit" },
        // Ctrl+J is byte 0x0A, so the terminal reports "linefeed", never "j" with ctrl.
        { name: "linefeed", action: "newline" },
      ],
      onSubmit: () => this.submit(),
    });
    composer.add(this.input);
    root.add(composer);

    const footer = new BoxRenderable(renderer, {
      id: "footer",
      flexDirection: "column",
      flexShrink: 0,
      paddingX: 2,
    });
    this.status = new TextRenderable(renderer, { id: "status", content: "", wrapMode: "none", truncate: true });
    footer.add(this.status);
    this.hints = new TextRenderable(renderer, {
      id: "hints",
      content: HINTS_IDLE,
      fg: this.theme.styles.dim.color,
      wrapMode: "none",
      truncate: true,
    });
    footer.add(this.hints);
    root.add(footer);

    renderer.root.add(root);
    this.root = root;
    this.input.focus();

    this.syntaxStyle?.destroy();
    this.syntaxStyle = SyntaxStyle.fromStyles(this.theme.syntaxScopes, renderer.nativeScene);
    try {
      this.treeSitter = getTreeSitterClient();
    } catch {
      // No grammar assets next to this build: code fences render without color, everything else works.
      this.treeSitter = null;
    }
  }

  // ---- events --------------------------------------------------------------------------------------------- //

  private subscribe(): void {
    this.unsubscribe?.();
    this.unsubscribe = this.agent.on((event) => this.onEvent(event));
  }

  private cleanup(): void {
    if (this.closed) return;
    this.closed = true;
    this.stopSpinner();
    if (this.renderTimer) clearTimeout(this.renderTimer);
    this.renderTimer = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.renderer?.keyInput.off("keypress", this.onKey);
    this.renderer?.off("destroy", this.onRendererDestroy);
    this.renderer?.off("theme_mode", this.onThemeMode);
    if (this.ownsRenderer) this.renderer?.destroy();
  }

  private shutdown(code: number): void {
    this.cleanup();
    this.resolveExit?.(code);
  }

  private onEvent(event: AgentEvent): void {
    switch (event.type) {
      case "text-delta": {
        const last = this.blocks[this.blocks.length - 1];
        if (last?.kind === "assistant" && last.streaming) {
          last.text += event.delta;
          this.freezeReasoning(last);
        } else {
          this.blocks.push({ kind: "assistant", text: event.delta, reasoning: "", streaming: true });
        }
        break;
      }
      case "reasoning-delta": {
        const last = this.blocks[this.blocks.length - 1];
        if (last?.kind === "assistant" && last.streaming) {
          last.reasoning += event.delta;
          last.reasoningStartedAt ??= Date.now();
        } else {
          this.blocks.push({
            kind: "assistant",
            text: "",
            reasoning: event.delta,
            streaming: true,
            reasoningStartedAt: Date.now(),
          });
        }
        break;
      }
      case "tool-start": {
        const last = this.blocks[this.blocks.length - 1];
        if (last?.kind === "assistant") {
          last.streaming = false;
          this.freezeReasoning(last);
        }
        this.blocks.push({
          kind: "tool",
          name: event.name,
          command: typeof event.args.command === "string" ? event.args.command : JSON.stringify(event.args),
          output: "",
          running: true,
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
          `turn ${event.turn} · ` +
          `${formatTokens(event.usage.inputTokens)} in / ${formatTokens(event.usage.outputTokens)} out · ` +
          formatDuration(event.elapsedMs);
        break;
      }
      case "done": {
        this.finishAssistant();
        this.busy = false;
        this.stopSpinner();
        // A failure already arrived as its own "error" event, so this ending needs no second line;
        // only a stop and the turn cap would otherwise leave nothing on screen to explain them.
        if (event.status === "aborted") this.blocks.push({ kind: "info", text: "turn stopped", tone: "dim" });
        if (event.status === "max-turns") this.blocks.push({ kind: "info", text: event.text, tone: "warning" });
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

  /** Freeze the reasoning clock the first time the trace stops growing. */
  private freezeReasoning(block: AssistantBlock): void {
    if (block.reasoningStartedAt !== undefined && block.reasoningMs === undefined) {
      block.reasoningMs = Math.max(0, Date.now() - block.reasoningStartedAt);
    }
  }

  private finishAssistant(): void {
    for (const block of this.blocks) {
      if (block.kind === "assistant") {
        block.streaming = false;
        this.freezeReasoning(block);
      }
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
            durationMs: null,
            exitCode: null,
          });
        }
      }
    }
  }


  // ---- rendering ------------------------------------------------------------------------------------------- //

  private renderSoon(): void {
    if (this.renderTimer || this.closed) return;
    this.renderTimer = setTimeout(() => {
      this.renderTimer = null;
      this.refresh();
    }, 16);
  }

  /** Push the model into the retained tree; OpenTUI repaints the cells that changed. */
  private refresh(): void {
    if (!this.renderer || this.closed || !this.started) return;
    this.syncBlocks();
    this.updateHeader();
    this.updateStatus();
  }

  private updateHeader(): void {
    const agent = this.agent;
    const cwd = displayPath(agent.config.cwd, homedir());
    this.header.content = this.styled([
      [` ${glyphs.diamond} qiming ${this.version}`, "accent"],
      [` · ${cwd}`, "text"],
    ]);
    if (this.headerRight) {
      this.headerRight.content = this.styled([[`session ${agent.session.id.slice(0, 17)} `, "dim"]]);
    }
  }

  private updateStatus(): void {
    const agent = this.agent;
    const spinner = this.busy ? `${glyphs.spinner[this.spinner % glyphs.spinner.length]} ` : "";
    const context = formatTokens(agent.lastContextTokens);
    const cost = agent.costUsd === null ? "" : ` · ${formatUsd(agent.costUsd)}`;
    const pending = agent.running ? " · working" : this.lastStatus ? ` · ${this.lastStatus}` : "";
    this.status.content = this.styled([
      [` ${spinner}`, "accent"],
      ["qiming", "dim"],
      [` · ${agent.config.model}`, "accent"],
      [` · ${context} ctx${cost}${pending}`, "dim"],
    ]);
    if (this.composer) {
      this.composer.borderColor = this.busy ? this.theme.palette.accent : this.theme.palette.border;
    }
    if (this.hints) this.hints.content = this.busy ? HINTS_RUNNING : HINTS_IDLE;
  }

  private syncBlocks(): void {
    const alive = new Set<Block>(this.blocks);
    for (const [block, view] of this.views) {
      if (!alive.has(block)) {
        view.destroy();
        this.views.delete(block);
      }
    }
    for (const block of this.blocks) {
      let view = this.views.get(block);
      if (!view) {
        view = this.createView(block);
        this.views.set(block, view);
        this.transcript.add(view.root);
      }
      view.update();
    }
    this.syncEmptyState();
  }

  private syncEmptyState(): void {
    const show = this.blocks.length === 0;
    if (show && !this.emptyRoot) {
      const box = new BoxRenderable(this.renderer!, {
        id: "empty",
        flexDirection: "column",
        gap: 1,
        marginTop: 1,
      });
      box.add(
        new TextRenderable(this.renderer!, {
          content: "Ask for a change, a bug fix or an explanation. The agent has one tool: bash.",
          fg: this.theme.styles.dim.color,
          wrapMode: "word",
          truncate: true,
        }),
      );
      box.add(
        new TextRenderable(this.renderer!, {
          content: "Your context is a file you can edit; see /context.",
          fg: this.theme.styles.dim.color,
          wrapMode: "word",
          truncate: true,
        }),
      );
      this.emptyRoot = box;
      this.transcript.add(box);
    } else if (!show && this.emptyRoot) {
      this.emptyRoot.destroyRecursively();
      this.emptyRoot = null;
    }
  }

  private createView(block: Block): BlockView {
    switch (block.kind) {
      case "user":
        return this.userView(block);
      case "assistant":
        return this.assistantView(block);
      case "tool":
        return this.toolView(block);
      case "info":
        return this.infoView(block);
    }
  }


  private userView(block: UserBlock): BlockView {
    const renderer = this.renderer!;
    const root = new BoxRenderable(renderer, { flexDirection: "row", flexShrink: 0, marginBottom: 1 });
    root.add(new TextRenderable(renderer, { content: `${glyphs.arrow} `, fg: this.theme.styles.accent.color }));
    const body = new TextRenderable(renderer, {
      content: sanitize(block.text),
      fg: this.theme.styles.user.color,
      wrapMode: "word",
      flexGrow: 1,
      flexShrink: 1,
    });
    root.add(body);
    return {
      root,
      update: () => {
        body.content = sanitize(block.text);
      },
      destroy: () => root.destroyRecursively(),
    };
  }

  private assistantView(block: AssistantBlock): BlockView {
    const renderer = this.renderer!;
    const root = new BoxRenderable(renderer, { flexDirection: "column", flexShrink: 0, marginBottom: 1 });
    const thinking = new TextRenderable(renderer, { wrapMode: "word", flexShrink: 0 });
    const body = new MarkdownRenderable(renderer, {
      content: "",
      syntaxStyle: this.syntaxStyle!,
      treeSitterClient: this.treeSitter ?? undefined,
      conceal: true,
      streaming: false,
    });
    root.add(thinking);
    root.add(body);
    return {
      root,
      update: () => {
        const reasoning = sanitize(block.reasoning).trim();
        const text = sanitize(block.text);
        const hasText = text.trim().length > 0;
        const finished = block.reasoningMs === undefined ? "thought" : thoughtLabel(block.reasoningMs);
        if (!reasoning) {
          thinking.content = "";
        } else if (!hasText) {
          // Still thinking: the mark and the tail of the trace. A ticking clock is noise while it
          // runs; the seconds land once the trace stops.
          const label = block.streaming ? "thinking" : finished;
          const tail = reasoning.split("\n").slice(-4);
          thinking.content = this.styled([
            [`  ${glyphs.hollow} ${label}`, "accent"],
            ...tail.map((line): [string, Style] => [`\n  ${line}`, "reasoning"]),
          ]);
        } else {
          // The answer arrived: keep one quiet line so the trace is still accounted for.
          thinking.content = this.styled([[`  ${glyphs.thought} ${finished}`, "dim"]]);
        }
        if (hasText) {
          body.streaming = block.streaming;
          body.content = block.streaming ? `${text} ${glyphs.caret}` : text;
        } else {
          body.streaming = block.streaming;
          body.content = block.streaming && !reasoning ? glyphs.caret : "";
        }
      },
      destroy: () => root.destroyRecursively(),
    };
  }

  /** Cells a tool card's output line may use: the terminal minus the gutters, border, rail and scrollbar. */
  private outputWidth(): number {
    const width = this.renderer?.width ?? 80;
    return Math.max(20, width - 9);
  }

  private toolView(block: ToolBlock): BlockView {
    const renderer = this.renderer!;
    const root = new BoxRenderable(renderer, {
      border: true,
      borderStyle: "rounded",
      borderColor: this.theme.palette.border,
      paddingX: 1,
      flexShrink: 0,
      flexDirection: "column",
      marginBottom: 1,
    });
    const command = new TextRenderable(renderer, { wrapMode: "word", flexShrink: 0 });
    const output = new TextRenderable(renderer, { wrapMode: "word", flexShrink: 0 });
    root.add(command);
    root.add(output);
    return {
      root,
      update: () => {
        // No clock while it runs: the duration is only known once the command is done.
        const meta = block.running
          ? "running"
          : `${formatDuration(block.durationMs ?? 0)} · exit ${block.exitCode ?? "none"}`;
        const failed = !block.running && block.exitCode !== null && block.exitCode !== 0;
        root.title = `${block.name} · ${meta}`;
        // A finished, successful call is the common case and stays quiet; failures and running turns speak up.
        root.titleColor = failed
          ? this.theme.styles.error.color
          : block.running
            ? this.theme.styles.accent.color
            : this.theme.styles.dim.color;
        const { palette } = this.theme;
        root.borderColor = failed ? palette.error : block.running ? palette.accentSoft : palette.border;
        command.content = this.styled([
          ["$ ", "dim"],
          [expandTabs(sanitize(block.command)).trim(), "code"],
        ]);
        const text = expandTabs(sanitize(block.output)).replace(/\n+$/, "");
        const lines = text ? text.split("\n") : [];
        const limit = block.running ? 6 : 8;
        const tail = lines.slice(-limit);
        // Wrap the long lines here rather than letting the renderer do it: a wrapped table row whose
        // continuation has no rail reads as a broken table.
        const shown = tail.flatMap((line) => wrapCells(line, this.outputWidth()));
        const parts: Array<[string, Style]> = [];
        // Output hangs off a one-cell rail instead of a second box.
        if (lines.length > tail.length) {
          parts.push(["│ ", "rail"], [`… ${lines.length - tail.length} earlier lines`, "dim"]);
        }
        shown.forEach((line) => {
          if (parts.length) parts.push(["\n", "dim"]);
          parts.push(["│ ", "rail"], [line, "dim"]);
        });
        if (block.outputPath) {
          if (parts.length) parts.push(["\n", "dim"]);
          parts.push(["└ ", "rail"], [`full output: ${block.outputPath}`, "dim"]);
        }
        output.content = parts.length ? this.styled(parts) : "";
      },
      destroy: () => root.destroyRecursively(),
    };
  }

  private infoView(block: InfoBlock): BlockView {
    const renderer = this.renderer!;
    const root = new BoxRenderable(renderer, { flexShrink: 0, marginBottom: 1 });
    const body = new TextRenderable(renderer, { wrapMode: "word", flexShrink: 0 });
    root.add(body);
    return {
      root,
      update: () => {
        body.content = this.styled([
          [`${glyphs.bullet} `, "dim"],
          [sanitize(block.text), block.tone],
        ]);
      },
      destroy: () => root.destroyRecursively(),
    };
  }

  private startSpinner(): void {
    if (this.spinnerTimer) return;
    this.spinnerTimer = setInterval(() => {
      this.spinner += 1;
      this.refresh();
    }, 120);
  }

  private stopSpinner(): void {
    if (this.spinnerTimer) clearInterval(this.spinnerTimer);
    this.spinnerTimer = null;
  }


  // ---- input ----------------------------------------------------------------------------------------------- //

  private onKey = (key: KeyEvent): void => {
    if (key.ctrl && key.name === "c") {
      key.preventDefault();
      if (this.busy) this.agent.abort();
      else if (this.inputValue()) this.clearInput();
      else this.shutdown(0);
      return;
    }
    if (key.ctrl && key.name === "d" && !this.inputValue()) {
      key.preventDefault();
      this.shutdown(0);
      return;
    }
    if (key.name === "escape") {
      key.preventDefault();
      if (this.busy) {
        this.agent.abort();
        this.blocks.push({ kind: "info", text: "stopping…", tone: "dim" });
        this.renderSoon();
      } else {
        this.clearInput();
      }
      return;
    }
    if (key.ctrl && key.name === "l") {
      key.preventDefault();
      this.blocks = [];
      this.refresh();
      return;
    }
    if (key.name === "up" || key.name === "down") {
      // History on a one-line draft; inside a multi-line draft the arrows move the caret.
      if (this.inputValue().includes("\n")) return;
      key.preventDefault();
      if (key.name === "up") this.historyUp();
      else this.historyDown();
      return;
    }
    if (key.name === "pageup") {
      key.preventDefault();
      this.transcriptScroll.scrollBy(-1, "viewport");
      return;
    }
    if (key.name === "pagedown") {
      key.preventDefault();
      this.transcriptScroll.scrollBy(1, "viewport");
    }
  };

  private inputValue(): string {
    return this.input.plainText;
  }

  private clearInput(): void {
    this.input.setText("");
  }

  private historyUp(): void {
    if (!this.history.length) return;
    if (this.historyIndex >= this.history.length) this.draft = this.inputValue();
    this.historyIndex = Math.max(0, this.historyIndex - 1);
    this.input.setText(this.history[this.historyIndex] ?? "");
  }

  private historyDown(): void {
    if (this.historyIndex >= this.history.length) return;
    this.historyIndex += 1;
    const next = this.historyIndex >= this.history.length ? this.draft : (this.history[this.historyIndex] ?? "");
    this.input.setText(next);
  }

  private submit(): void {
    const raw = this.inputValue();
    const text = raw.trim();
    this.clearInput();
    if (!text) return;
    this.history.push(raw);
    this.historyIndex = this.history.length;
    this.draft = "";
    if (text.startsWith("/")) {
      try {
        this.slash(text);
      } catch (error) {
        this.blocks.push({ kind: "info", text: (error as Error).message, tone: "error" });
        this.refresh();
      }
      return;
    }
    void this.prompt(text);
  }

  private async prompt(text: string): Promise<void> {
    this.busy = true;
    this.blocks.push({ kind: "user", text });
    this.startSpinner();
    this.refresh();
    try {
      await this.agent.send(text);
    } catch (error) {
      this.blocks.push({ kind: "info", text: (error as Error).message, tone: "error" });
    } finally {
      this.busy = false;
      this.stopSpinner();
      this.refresh();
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
        // Carry every setting the first agent was started with; a fresh session only changes the id.
        const config = this.agent.config;
        const agent = createAgent({
          cwd: config.cwd,
          ...(this.configPath ? { configPath: this.configPath } : {}),
          provider: config.provider,
          model: config.model,
          apiBase: config.apiBase,
          maxTurns: config.maxTurns,
          ...(config.reasoningEffort ? { reasoningEffort: config.reasoningEffort } : {}),
          lang: this.agent.lang,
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
            `key: ${config.apiKey ? "set" : "missing"} (${config.apiKeyEnv})\n` +
            `cwd: ${config.cwd}\nshell: ${this.agent.shellLabel}`,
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
    this.refresh();
  }
}

