import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";

import { DEFAULT_PROMPT_LANG, type PromptLang } from "./prompt.ts";
import { harnessText } from "./text.ts";
import type { Message, SessionMeta, Usage } from "./types.ts";
import { emptyUsage } from "./types.ts";
import { sha256, timestamp } from "./util.ts";

interface TranscriptFile {
  version: 1;
  sessionId: string;
  cwd: string;
  updatedAt: string;
  items: Message[];
}

export interface SessionInit {
  home: string;
  cwd: string;
  /** Session directory name; a timestamped one is generated when omitted. */
  id?: string;
  model?: string;
  provider?: string;
}

/**
 * A session on disk: the transcript is the model's editable context, plus a log and
 * full tool outputs that are too long to keep inline. Nothing here is sent to the API directly.
 */
let sessionSequence = 0;

export class Session {
  readonly dir: string;
  readonly id: string;
  readonly cwd: string;
  readonly transcriptPath: string;
  readonly metaPath: string;
  readonly logPath: string;
  readonly outputsDir: string;

  /** Ordering for `Session.latest`; two sessions can share a millisecond. */
  createdMs: number = Date.now();
  sequence: number = ++sessionSequence;

  messages: Message[] = [];
  turn = 0;
  usage: Usage = emptyUsage();
  costUsd: number | null = null;
  /** User-chosen session name; null means the sidebar falls back to the first message. */
  title: string | null = null;
  createdAt: string;
  readonly model: string;
  readonly provider: string;

  private fileHash = "";
  private notice: string | null = null;
  private outputSeq = 0;

  private constructor(init: SessionInit) {
    this.id = init.id ?? newSessionId();
    this.cwd = resolve(init.cwd);
    this.dir = join(init.home, "sessions", this.id);
    this.transcriptPath = join(this.dir, "transcript.json");
    this.metaPath = join(this.dir, "meta.json");
    this.logPath = join(this.dir, "session.log");
    this.outputsDir = join(this.dir, "outputs");
    this.createdAt = new Date().toISOString();
    this.model = init.model ?? "";
    this.provider = init.provider ?? "";
  }

  static create(init: SessionInit): Session {
    const session = new Session(init);
    mkdirSync(session.outputsDir, { recursive: true });
    session.save();
    session.writeMeta();
    session.log(`session ${session.id} created in ${session.cwd}`);
    return session;
  }

  /** Open the session stored in *dir*; throws when there is no transcript there. */
  static open(dir: string, init: Omit<SessionInit, "id">): Session {
    const session = new Session({ ...init, id: dir.split(/[\\/]/).pop() });
    if (!existsSync(session.transcriptPath)) {
      throw new Error(`no transcript in ${dir}`);
    }
    mkdirSync(session.outputsDir, { recursive: true });
    session.outputSeq = highestOutputSeq(session.outputsDir);
    const raw = readFileSync(session.transcriptPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<TranscriptFile>;
    session.messages = Array.isArray(parsed.items) ? parsed.items : [];
    session.fileHash = sha256(raw);
    const meta = session.readMeta();
    if (meta) {
      session.turn = meta.turn ?? 0;
      session.usage = { ...emptyUsage(), ...(meta as unknown as { usage?: Usage }).usage };
      session.costUsd = meta.costUsd ?? null;
      session.createdMs = meta.createdMs ?? session.createdMs;
      session.sequence = meta.sequence ?? session.sequence;
      session.title = meta.title?.trim() || null;
    }
    return session;
  }

  /** The most recent session recorded for *cwd*, or null. */
  static latest(home: string, cwd: string): Session | null {
    const root = join(home, "sessions");
    if (!existsSync(root)) return null;
    const wanted = pathKey(resolve(cwd));
    const entries: Array<{ dir: string; createdMs: number; sequence: number; cwd: string | null }> = [];
    for (const name of readdirSync(root)) {
      const dir = join(root, name);
      try {
        const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")) as {
          cwd?: string;
          createdMs?: number;
          sequence?: number;
        };
        entries.push({
          dir,
          createdMs: meta.createdMs ?? statSync(join(dir, "meta.json")).mtimeMs,
          sequence: meta.sequence ?? 0,
          cwd: meta.cwd ?? null,
        });
      } catch {
        // A session being written by another process, or without metadata, is skipped.
      }
    }
    entries.sort((a, b) => b.createdMs - a.createdMs || b.sequence - a.sequence);
    for (const entry of entries) {
      if (!entry.cwd || pathKey(resolve(entry.cwd)) !== wanted) continue;
      try {
        return Session.open(entry.dir, { home, cwd });
      } catch {
        // Unreadable transcript: try the next session.
      }
    }
    return null;
  }

  get transcriptSize(): number {
    try {
      return statSync(this.transcriptPath).size;
    } catch {
      return 0;
    }
  }

  /** Name the session; null clears the name so the first message stands in again. */
  setTitle(title: string | null): void {
    this.title = title?.trim() || null;
    this.writeMeta();
  }

  /** Write the transcript atomically and remember its hash, so our own writes are not seen as edits. */
  save(): void {
    mkdirSync(this.dir, { recursive: true });
    const file: TranscriptFile = {
      version: 1,
      sessionId: this.id,
      cwd: this.cwd,
      updatedAt: new Date().toISOString(),
      items: this.messages,
    };
    const raw = JSON.stringify(file, null, 2) + "\n";
    const tmp = `${this.transcriptPath}.tmp`;
    writeFileSync(tmp, raw, "utf8");
    renameSync(tmp, this.transcriptPath);
    this.fileHash = sha256(raw);
  }

  /**
   * Adopt the transcript if something else changed it (the model edits it through bash).
   * Invalid JSON or an unknown shape keeps our copy and returns the reason.
   */
  reloadIfEdited(lang: PromptLang = DEFAULT_PROMPT_LANG): { edited: boolean; error: string | null } {
    const text = harnessText(lang);
    if (!existsSync(this.transcriptPath)) {
      this.save();
      return { edited: false, error: text.transcriptDeleted };
    }
    const raw = readFileSync(this.transcriptPath, "utf8");
    if (sha256(raw) === this.fileHash) return { edited: false, error: null };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return { edited: false, error: text.transcriptNotJson((error as Error).message) };
    }
    const items = Array.isArray(parsed) ? parsed : (parsed as Partial<TranscriptFile> | null)?.items;
    if (!Array.isArray(items) || items.some((item) => !isMessage(item))) {
      return { edited: false, error: text.transcriptNotMessages };
    }
    this.messages = items as Message[];
    this.fileHash = sha256(raw);
    return { edited: true, error: null };
  }

  /** A harness note queued for the next request. */
  setNotice(text: string): void {
    this.notice = text;
  }

  takeNotice(): string | null {
    const notice = this.notice;
    this.notice = null;
    return notice;
  }

  /** Save a full tool output under outputs/ so the transcript can point at it. */
  writeOutput(text: string): string {
    mkdirSync(this.outputsDir, { recursive: true });
    for (;;) {
      this.outputSeq += 1;
      const path = join(this.outputsDir, `output-${String(this.outputSeq).padStart(3, "0")}.log`);
      try {
        // Exclusive create: another process on the same session must not overwrite a file.
        writeFileSync(path, text, { encoding: "utf8", flag: "wx" });
        return path;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
  }

  log(message: string): void {
    try {
      mkdirSync(this.dir, { recursive: true });
      appendFileSync(this.logPath, `${timestamp()} ${message}\n`, "utf8");
    } catch {
      // Logging must never take the agent down.
    }
  }

  writeMeta(): void {
    const meta = {
      version: 1,
      sessionId: this.id,
      cwd: this.cwd,
      model: this.model,
      provider: this.provider,
      createdAt: this.createdAt,
      updatedAt: new Date().toISOString(),
      createdMs: this.createdMs,
      sequence: this.sequence,
      turn: this.turn,
      usage: this.usage,
      costUsd: this.costUsd,
      ...(this.title ? { title: this.title } : {}),
    } satisfies SessionMeta & Record<string, unknown>;
    const raw = JSON.stringify(meta, null, 2) + "\n";
    const tmp = `${this.metaPath}.tmp`;
    writeFileSync(tmp, raw, "utf8");
    renameSync(tmp, this.metaPath);
  }

  private readMeta(): (SessionMeta & { usage?: Usage }) | null {
    try {
      return JSON.parse(readFileSync(this.metaPath, "utf8")) as SessionMeta & { usage?: Usage };
    } catch {
      return null;
    }
  }
}

/**
 * Rename a session that is not open in this process: patch meta.json atomically and leave the
 * transcript untouched, since the transcript is the model's editable context.
 */
export function renameSession(dir: string, title: string | null): void {
  const metaPath = join(dir, "meta.json");
  const parsed = JSON.parse(readFileSync(metaPath, "utf8")) as SessionMeta & Record<string, unknown>;
  const clean = title?.trim() || null;
  if (clean) parsed.title = clean;
  else delete parsed.title;
  parsed.updatedAt = new Date().toISOString();
  const tmp = `${metaPath}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
  renameSync(tmp, metaPath);
}

/** Windows compares paths case-insensitively; POSIX paths are case-sensitive. */
function pathKey(path: string): string {
  return process.platform === "win32" ? path.toLowerCase() : path;
}

/** Highest `output-NNN.log` already in *dir*, so a reopened session never reuses a number. */
function highestOutputSeq(dir: string): number {
  let max = 0;
  try {
    for (const name of readdirSync(dir)) {
      const match = /^output-(\d+)\.log$/.exec(name);
      if (match) max = Math.max(max, Number(match[1]));
    }
  } catch {
    // No outputs yet.
  }
  return max;
}

export function newSessionId(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${stamp}-${randomBytes(3).toString("hex")}`;
}

function isMessage(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const role = (value as { role?: unknown }).role;
  if (role === "user") {
    const content = (value as { content?: unknown }).content;
    return typeof content === "string" || Array.isArray(content);
  }
  if (role === "assistant") {
    return typeof (value as { content?: unknown }).content === "string";
  }
  if (role === "tool") {
    return (
      typeof (value as { content?: unknown }).content === "string" &&
      typeof (value as { toolCallId?: unknown }).toolCallId === "string"
    );
  }
  return false;
}
