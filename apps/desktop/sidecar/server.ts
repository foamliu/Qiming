import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { extname, dirname, join, resolve, sep } from "node:path";

import {
  createAgent,
  qimingHome,
  renameSession,
  type Agent,
  type AgentEvent,
  type ImageAttachment,
  type Provider,
} from "@qiming/core";

export interface DesktopOptions {
  cwd?: string;
  port?: number;
  hostname?: string;
  webRoot?: string;
  env?: Record<string, string | undefined>;
  providerImpl?: Provider;
  /** SSE keep-alive interval; tests raise the rate to observe pings quickly. */
  heartbeatMs?: number;
}

export interface DesktopServer {
  port: number;
  url: string;
  stop(): void;
}

const VERSION = "0.3.2";

export type DesktopTheme = "light" | "dark";
export type DesktopAccent = "cyan" | "violet" | "pink" | "ember" | "graphite";
export type DesktopFontSize = number;
export type DesktopLanguage = "en" | "zh";
export type DesktopReasoningEffort = "low" | "medium" | "high";

export interface Settings {
  theme: DesktopTheme;
  accent: DesktopAccent;
  /** Overrides the config file's context window; null uses qiming.json. */
  contextWindow: number | null;
  fontSize: DesktopFontSize;
  language: DesktopLanguage;
  /** Reasoning level for the model; the desktop default is low. */
  reasoningEffort: DesktopReasoningEffort;
}

export const DESKTOP_ACCENTS: DesktopAccent[] = ["cyan", "violet", "pink", "ember", "graphite"];
/** Body text sizes (px) the window accepts, the same integer steps Cline offers. */
export const DESKTOP_FONT_SIZES: DesktopFontSize[] = [12, 13, 14, 15, 16, 17, 18, 19, 20];
export const DESKTOP_LANGUAGES: DesktopLanguage[] = ["en", "zh"];
export const DESKTOP_REASONING_EFFORTS: DesktopReasoningEffort[] = ["low", "medium", "high"];

/** The desktop window starts light: a bright page sits better next to other desktop apps. */
const DEFAULT_THEME: DesktopTheme = "light";
const DEFAULT_ACCENT: DesktopAccent = "cyan";
const DEFAULT_FONT_SIZE: DesktopFontSize = 14;
const DEFAULT_LANGUAGE: DesktopLanguage = "en";
const DEFAULT_REASONING_EFFORT: DesktopReasoningEffort = "low";

export interface SessionSummary {
  id: string;
  title: string;
  createdMs: number;
  turns: number;
  model: string;
  costUsd: number | null;
  tokens: number;
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

/** Images the conversation may reference from inside the workspace. */
const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** Images a message may attach (sent to the model as user content parts). */
const MESSAGE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const MAX_MESSAGE_IMAGES = 4;
const MAX_MESSAGE_IMAGE_CHARS = 8 * 1024 * 1024;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * A local HTTP + SSE server for the desktop webview. It owns one agent and one session;
 * everything it sends the page is an AgentEvent plus a small state snapshot.
 */
export function createDesktopServer(options: DesktopOptions = {}): DesktopServer {
  let cwd = resolve(options.cwd ?? process.cwd());
  const webRoot = options.webRoot ?? defaultWebRoot();
  const hostname = options.hostname ?? "127.0.0.1";
  const home = qimingHome(options.env ?? process.env);
  const settingsPath = join(home, "desktop.json");
  const clients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  let agent = newAgent(cwd, options.providerImpl, options.env, true);
  let busy = false;

  const readSettings = (): Settings => {
    try {
      const parsed = JSON.parse(readFileSync(settingsPath, "utf8")) as Partial<Settings>;
      const accent = DESKTOP_ACCENTS.includes(parsed.accent as DesktopAccent)
        ? (parsed.accent as DesktopAccent)
        : DEFAULT_ACCENT;
      const window = parsed.contextWindow;
      const contextWindow =
        typeof window === "number" && Number.isInteger(window) && window > 0 ? window : null;
      const theme: DesktopTheme = parsed.theme === "dark" ? "dark" : "light";
      const fontSize = DESKTOP_FONT_SIZES.includes(parsed.fontSize as DesktopFontSize)
        ? (parsed.fontSize as DesktopFontSize)
        : DEFAULT_FONT_SIZE;
      const language = DESKTOP_LANGUAGES.includes(parsed.language as DesktopLanguage)
        ? (parsed.language as DesktopLanguage)
        : DEFAULT_LANGUAGE;
      const reasoningEffort = DESKTOP_REASONING_EFFORTS.includes(
        parsed.reasoningEffort as DesktopReasoningEffort,
      )
        ? (parsed.reasoningEffort as DesktopReasoningEffort)
        : DEFAULT_REASONING_EFFORT;
      return { theme, accent, contextWindow, fontSize, language, reasoningEffort };
    } catch {
      return {
        theme: DEFAULT_THEME,
        accent: DEFAULT_ACCENT,
        contextWindow: null,
        fontSize: DEFAULT_FONT_SIZE,
        language: DEFAULT_LANGUAGE,
        reasoningEffort: DEFAULT_REASONING_EFFORT,
      };
    }
  };
  const writeSettings = (next: Settings): Settings => {
    mkdirSync(home, { recursive: true });
    const tmp = `${settingsPath}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    renameSync(tmp, settingsPath);
    return next;
  };

  // The config file's window is the fallback when desktop.json has no saved value.
  const baseContextWindow = agent.config.contextWindow;
  const applyContextWindow = (target: Agent): void => {
    target.config.contextWindow = readSettings().contextWindow ?? baseContextWindow;
  };
  const applyReasoningEffort = (target: Agent): void => {
    target.config.reasoningEffort = readSettings().reasoningEffort;
  };
  /** Everything desktop.json overrides on an agent; new agents and settings changes both call it. */
  const applySettings = (target: Agent): void => {
    applyContextWindow(target);
    applyReasoningEffort(target);
  };
  applySettings(agent);

  const encoder = new TextEncoder();
  const send = (controller: ReadableStreamDefaultController<Uint8Array>, chunk: string) => {
    controller.enqueue(encoder.encode(chunk));
  };
  const broadcast = (event: string, data: unknown) => {
    const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const controller of [...clients]) {
      try {
        send(controller, chunk);
      } catch {
        clients.delete(controller);
      }
    }
  };
  // Turn broadcasts stay light: the page already built the conversation from events, and a long
  // session's transcript (images included) is expensive to serialise twice per turn.
  const state = (messages = true) => ({
    sessionId: agent.session.id,
    cwd: agent.config.cwd,
    model: agent.config.model,
    provider: agent.config.provider,
    shell: agent.shellLabel,
    busy,
    version: VERSION,
    usage: agent.session.usage,
    costUsd: agent.costUsd,
    contextTokens: agent.lastContextTokens,
    contextWindow: agent.config.contextWindow,
    reasoningEffort: readSettings().reasoningEffort,
    turn: agent.turn,
    ...(messages ? { messages: agent.messages } : {}),
  });

  const watch = (target: Agent) => {
    target.on((event: AgentEvent) => broadcast("agent", event));
  };
  watch(agent);

  const runTurn = async (text: string, images: ImageAttachment[] = []) => {
    busy = true;
    broadcast("state", state(false));
    try {
      await agent.send(text, images);
    } catch (error) {
      broadcast("agent", { type: "error", message: (error as Error).message });
    } finally {
      busy = false;
      broadcast("state", state(false));
    }
  };

  /** Re-run the last user message after dropping the turns that followed it. */
  const runRetry = async () => {
    busy = true;
    broadcast("state", state(false));
    try {
      await agent.retry();
    } catch (error) {
      broadcast("agent", { type: "error", message: (error as Error).message });
    } finally {
      busy = false;
      broadcast("state", state(false));
    }
  };

  const heartbeatMs = options.heartbeatMs ?? 15_000;

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });

  const server = Bun.serve({
    hostname,
    port: options.port ?? Number(process.env.QIMING_PORT ?? 3210),
    // Bun closes a silent request after 10s by default, which would cut the event stream between
    // heartbeats and make the page flash "sidecar offline" every ten seconds. 255 is the maximum.
    idleTimeout: 255,
    async fetch(request) {
      const url = new URL(request.url);

      if (url.pathname === "/api/health") return json({ ok: true, version: VERSION });
      if (url.pathname === "/api/state") return json(state());
      if (url.pathname === "/api/events") {
        let heartbeat: ReturnType<typeof setInterval> | null = null;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            clients.add(controller);
            send(controller, `event: state\ndata: ${JSON.stringify(state())}\n\n`);
            heartbeat = setInterval(() => {
              try {
                send(controller, ": ping\n\n");
              } catch {
                clients.delete(controller);
                if (heartbeat) clearInterval(heartbeat);
              }
            }, heartbeatMs);
          },
          cancel(controller) {
            clients.delete(controller);
            if (heartbeat) clearInterval(heartbeat);
          },
        });
        return new Response(stream, {
          headers: {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-store",
            connection: "keep-alive",
          },
        });
      }
      if (url.pathname === "/api/message" && request.method === "POST") {
        const body = (await request.json().catch(() => null)) as { text?: unknown; images?: unknown } | null;
        const text = typeof body?.text === "string" ? body.text.trim() : "";
        const images = parseImages(body?.images);
        if (images === null) {
          return json({ ok: false, error: "images must be up to 4 base64 png, jpeg, gif or webp images" }, 400);
        }
        if (!text && images.length === 0) return json({ ok: false, error: "text is required" }, 400);
        if (busy || agent.running) return json({ ok: false, error: "a turn is already running" }, 409);
        void runTurn(text, images);
        return json({ ok: true }, 202);
      }
      if (url.pathname === "/api/abort" && request.method === "POST") {
        agent.abort();
        return json({ ok: true });
      }
      if (url.pathname === "/api/retry" && request.method === "POST") {
        if (busy || agent.running) return json({ ok: false, error: "a turn is already running" }, 409);
        void runRetry();
        return json({ ok: true }, 202);
      }
      if (url.pathname === "/api/new" && request.method === "POST") {
        if (busy || agent.running) return json({ ok: false, error: "stop the running turn first" }, 409);
        agent = newAgent(cwd, options.providerImpl, options.env, false);
        applySettings(agent);
        watch(agent);
        broadcast("state", state());
        return json({ ok: true, sessionId: agent.session.id });
      }
      if (url.pathname === "/api/model" && request.method === "POST") {
        const body = (await request.json().catch(() => null)) as { model?: unknown } | null;
        const model = typeof body?.model === "string" ? body.model.trim() : "";
        if (!model) return json({ ok: false, error: "model is required" }, 400);
        agent.config.model = model;
        broadcast("state", state(false));
        return json({ ok: true, model });
      }
      if (url.pathname === "/api/settings") {
        if (request.method === "GET") return json(readSettings());
        if (request.method === "PUT") {
          const body = (await request.json().catch(() => null)) as {
            theme?: unknown;
            accent?: unknown;
            contextWindow?: unknown;
            fontSize?: unknown;
            language?: unknown;
            reasoningEffort?: unknown;
          } | null;
          if (!body || typeof body !== "object") {
            return json({ ok: false, error: "expected a JSON object" }, 400);
          }
          const current = readSettings();
          const next: Settings = { ...current };
          let touched = false;
          let windowChanged = false;
          if ("theme" in body) {
            if (body.theme !== "light" && body.theme !== "dark") {
              return json({ ok: false, error: "theme must be light or dark" }, 400);
            }
            next.theme = body.theme;
            touched = true;
          }
          if ("accent" in body) {
            if (!DESKTOP_ACCENTS.includes(body.accent as DesktopAccent)) {
              return json({ ok: false, error: `accent must be one of ${DESKTOP_ACCENTS.join(", ")}` }, 400);
            }
            next.accent = body.accent as DesktopAccent;
            touched = true;
          }
          if ("contextWindow" in body) {
            const value = body.contextWindow;
            if (
              value !== null &&
              (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value > 10_000_000)
            ) {
              return json({ ok: false, error: "contextWindow must be null or a positive whole number" }, 400);
            }
            next.contextWindow = value as number | null;
            touched = true;
            windowChanged = true;
          }
          if ("fontSize" in body) {
            if (
              typeof body.fontSize !== "number" ||
              !DESKTOP_FONT_SIZES.includes(body.fontSize as DesktopFontSize)
            ) {
              return json({ ok: false, error: `fontSize must be one of ${DESKTOP_FONT_SIZES.join(", ")}` }, 400);
            }
            next.fontSize = body.fontSize;
            touched = true;
          }
          if ("language" in body) {
            if (!DESKTOP_LANGUAGES.includes(body.language as DesktopLanguage)) {
              return json({ ok: false, error: `language must be one of ${DESKTOP_LANGUAGES.join(", ")}` }, 400);
            }
            next.language = body.language as DesktopLanguage;
            touched = true;
          }
          if ("reasoningEffort" in body) {
            if (!DESKTOP_REASONING_EFFORTS.includes(body.reasoningEffort as DesktopReasoningEffort)) {
              return json(
                { ok: false, error: `reasoningEffort must be one of ${DESKTOP_REASONING_EFFORTS.join(", ")}` },
                400,
              );
            }
            next.reasoningEffort = body.reasoningEffort as DesktopReasoningEffort;
            touched = true;
          }
          if (!touched) return json({ ok: false, error: "nothing to update" }, 400);
          try {
            const saved = writeSettings(next);
            if (windowChanged || next.reasoningEffort !== current.reasoningEffort) {
              applySettings(agent);
              broadcast("state", state(false));
            }
            return json(saved);
          } catch (error) {
            return json({ ok: false, error: (error as Error).message }, 500);
          }
        }
        return json({ ok: false, error: "method not allowed" }, 405);
      }
      if (url.pathname === "/api/sessions" && request.method === "GET") {
        return json({ sessions: listSessions(home, cwd) });
      }
      if (url.pathname === "/api/session" && request.method === "POST") {
        if (busy || agent.running) return json({ ok: false, error: "stop the running turn first" }, 409);
        const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
        const id = typeof body?.id === "string" ? body.id.trim() : "";
        if (!id) return json({ ok: false, error: "id is required" }, 400);
        if (!isSessionId(id)) return json({ ok: false, error: "invalid session id" }, 400);
        try {
          agent = newAgent(cwd, options.providerImpl, options.env, false, id);
        } catch (error) {
          return json({ ok: false, error: (error as Error).message }, 400);
        }
        applySettings(agent);
        watch(agent);
        broadcast("state", state());
        return json({ ok: true, sessionId: agent.session.id });
      }
      if (url.pathname === "/api/session" && request.method === "PATCH") {
        const body = (await request.json().catch(() => null)) as { id?: unknown; title?: unknown } | null;
        const id = typeof body?.id === "string" ? body.id.trim() : "";
        const title = typeof body?.title === "string" ? body.title.trim() : "";
        if (!id) return json({ ok: false, error: "id is required" }, 400);
        if (!isSessionId(id)) return json({ ok: false, error: "invalid session id" }, 400);
        if (!title) return json({ ok: false, error: "title is required" }, 400);
        if (title.length > 200) return json({ ok: false, error: "title must be 200 characters or fewer" }, 400);
        try {
          if (id === agent.session.id) agent.session.setTitle(title);
          else renameSession(join(home, "sessions", id), title);
        } catch (error) {
          return json({ ok: false, error: (error as Error).message }, 400);
        }
        return json({ ok: true, id, title });
      }
      if (url.pathname === "/api/session" && request.method === "DELETE") {
        const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
        const id = typeof body?.id === "string" ? body.id.trim() : "";
        if (!id) return json({ ok: false, error: "id is required" }, 400);
        if (!isSessionId(id)) return json({ ok: false, error: "invalid session id" }, 400);
        if (id === agent.session.id) return json({ ok: false, error: "cannot delete the open session" }, 400);
        if (busy || agent.running) return json({ ok: false, error: "stop the running turn first" }, 409);
        const dir = join(home, "sessions", id);
        if (!existsSync(dir)) return json({ ok: false, error: "no such session" }, 404);
        rmSync(dir, { recursive: true, force: true });
        return json({ ok: true, id });
      }
      if (url.pathname === "/api/workspace" && request.method === "POST") {
        if (busy || agent.running) return json({ ok: false, error: "stop the running turn first" }, 409);
        const body = (await request.json().catch(() => null)) as { cwd?: unknown } | null;
        const next = typeof body?.cwd === "string" ? resolve(body.cwd.trim()) : "";
        if (!next) return json({ ok: false, error: "cwd is required" }, 400);
        if (!existsSync(next) || !statSync(next).isDirectory()) {
          return json({ ok: false, error: `not a directory: ${next}` }, 400);
        }
        cwd = next;
        agent = newAgent(cwd, options.providerImpl, options.env, false);
        applySettings(agent);
        watch(agent);
        broadcast("state", state());
        return json({ ok: true, cwd });
      }

      if (url.pathname === "/api/file" && request.method === "GET") {
        const requested = url.searchParams.get("path") ?? "";
        const file = requested ? workspaceImage(cwd, requested) : null;
        if (!file) return json({ ok: false, error: "no such image in this workspace" }, 404);
        return new Response(readFileSync(file), {
          headers: {
            "content-type": IMAGE_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            // An SVG opened directly in a tab must not be able to script this origin.
            "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          },
        });
      }

      if (url.pathname.startsWith("/api/")) return json({ ok: false, error: "not found" }, 404);

      const file = staticFile(webRoot, url.pathname);
      if (!file) return new Response("not found", { status: 404 });
      return new Response(readFileSync(file), {
        headers: {
          "content-type": CONTENT_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
          "cache-control": "no-store",
        },
      });
    },
  });

  return {
    port: server.port ?? 0,
    url: `http://${hostname}:${server.port}`,
    stop: () => server.stop(true),
  };
}

function defaultWebRoot(): string {
  const candidates = [
    process.env.QIMING_WEBVIEW,
    join(import.meta.dir, "..", "webview"),
    join(process.cwd(), "apps", "desktop", "webview"),
    join(dirname(process.execPath), "webview"),
    join(dirname(process.execPath), "..", "Resources", "webview"),
  ].filter((path): path is string => Boolean(path));
  return candidates.find((root) => existsSync(join(root, "index.html"))) ?? candidates[0]!;
}

function newAgent(
  cwd: string,
  providerImpl?: Provider,
  env?: Record<string, string | undefined>,
  resume = false,
  sessionId?: string,
): Agent {
  return createAgent({
    cwd,
    resume,
    ...(sessionId ? { sessionId } : {}),
    ...(env ? { env } : {}),
    ...(providerImpl ? { providerImpl } : {}),
  });
}

/** Every session recorded for *cwd*, newest first; a renamed title beats the first message. */
function listSessions(home: string, cwd: string): SessionSummary[] {
  const root = join(home, "sessions");
  if (!existsSync(root)) return [];
  const wanted = pathKey(resolve(cwd));
  const sessions: SessionSummary[] = [];
  for (const name of readdirSync(root)) {
    const dir = join(root, name);
    try {
      const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")) as {
        cwd?: string;
        createdMs?: number;
        turn?: number;
        title?: string;
        model?: string;
        costUsd?: number | null;
        usage?: { inputTokens?: number; outputTokens?: number };
      };
      if (!meta.cwd || pathKey(resolve(meta.cwd)) !== wanted) continue;
      const renamed = typeof meta.title === "string" ? meta.title.trim() : "";
      sessions.push({
        id: name,
        title: renamed || firstPrompt(join(dir, "transcript.json")),
        createdMs: meta.createdMs ?? statSync(join(dir, "meta.json")).mtimeMs,
        turns: meta.turn ?? 0,
        model: typeof meta.model === "string" ? meta.model : "",
        costUsd: typeof meta.costUsd === "number" ? meta.costUsd : null,
        tokens: (meta.usage?.inputTokens ?? 0) + (meta.usage?.outputTokens ?? 0),
      });
    } catch {
      // A session another process is still writing, or without metadata, is skipped.
    }
  }
  return sessions.sort((left, right) => right.createdMs - left.createdMs);
}

/** Session directory names only: letters, digits and dashes, never a path. */
function isSessionId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9-]*$/.test(id);
}

/** Validate images attached to a message; null means the payload is malformed. */
function parseImages(raw: unknown): ImageAttachment[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_MESSAGE_IMAGES) return null;
  const images: ImageAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const { mediaType, data } = item as { mediaType?: unknown; data?: unknown };
    if (typeof mediaType !== "string" || typeof data !== "string") return null;
    const type = mediaType.toLowerCase();
    if (!MESSAGE_IMAGE_TYPES.has(type) || !data || data.length > MAX_MESSAGE_IMAGE_CHARS) return null;
    if (!BASE64_RE.test(data)) return null;
    images.push({ mediaType: type, data });
  }
  return images;
}

function firstPrompt(transcriptPath: string): string {
  try {
    const parsed = JSON.parse(readFileSync(transcriptPath, "utf8")) as {
      items?: Array<{ role?: string; content?: unknown }>;
    };
    for (const item of parsed.items ?? []) {
      if (item.role !== "user" || typeof item.content !== "string") continue;
      const text = item.content.replace(/^<context>[\s\S]*?<\/context>\n\n/, "").trim();
      if (text && !text.startsWith("[harness]")) return text.split("\n")[0]!.slice(0, 80);
    }
  } catch {
    // No transcript yet: the session still shows up, untitled.
  }
  return "";
}

/** Resolve an image path inside the workspace only; anything else is refused. */
function workspaceImage(root: string, requested: string): string | null {
  const base = resolve(root);
  let file: string;
  try {
    file = resolve(base, requested.replace(/\\/g, "/"));
  } catch {
    return null;
  }
  if (!IMAGE_TYPES[extname(file).toLowerCase()]) return null;
  if (!insideDir(base, file)) return null;
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    return null;
  }
  try {
    const stat = statSync(real);
    if (!stat.isFile() || stat.size > MAX_IMAGE_BYTES) return null;
  } catch {
    return null;
  }
  return real;
}

/** Serve the webview only, never files outside it. */
function staticFile(root: string, pathname: string): string | null {
  const base = resolve(root);
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = resolve(base, relative);
  if (!/\.(html|js|css|svg|png|ico|json|woff2)$/i.test(file)) return null;
  if (!existsSync(file) || !insideDir(base, file)) return null;
  return file;
}

/** True when *file* resolves inside *root*; a symlink pointing out of the root is not inside it. */
function insideDir(root: string, file: string): boolean {
  let base: string;
  let target: string;
  try {
    base = realpathSync(resolve(root));
    target = realpathSync(file);
  } catch {
    return false;
  }
  const key = (path: string) => (process.platform === "win32" ? path.toLowerCase() : path);
  base = key(base);
  target = key(target);
  return target === base || target.startsWith(base + sep);
}

/** Windows compares paths case-insensitively; POSIX paths are case-sensitive. */
function pathKey(path: string): string {
  return process.platform === "win32" ? path.toLowerCase() : path;
}

