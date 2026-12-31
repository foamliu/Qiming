import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { extname, dirname, join, resolve, sep } from "node:path";

import { createAgent, qimingHome, type Agent, type AgentEvent, type Provider } from "@qiming/core";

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

const VERSION = "0.1.0";

export type DesktopTheme = "light" | "dark";

export interface Settings {
  theme: DesktopTheme;
}

/** The desktop window starts light: a bright page sits better next to other desktop apps. */
const DEFAULT_THEME: DesktopTheme = "light";

export interface SessionSummary {
  id: string;
  title: string;
  createdMs: number;
  turns: number;
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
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
      return { theme: parsed.theme === "dark" ? "dark" : "light" };
    } catch {
      return { theme: DEFAULT_THEME };
    }
  };
  const writeSettings = (next: Settings): Settings => {
    mkdirSync(home, { recursive: true });
    const tmp = `${settingsPath}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    renameSync(tmp, settingsPath);
    return next;
  };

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
    turn: agent.turn,
    ...(messages ? { messages: agent.messages } : {}),
  });

  const watch = (target: Agent) => {
    target.on((event: AgentEvent) => broadcast("agent", event));
  };
  watch(agent);

  const runTurn = async (text: string) => {
    busy = true;
    broadcast("state", state(false));
    try {
      await agent.send(text);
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
        const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
        const text = typeof body?.text === "string" ? body.text.trim() : "";
        if (!text) return json({ ok: false, error: "text is required" }, 400);
        if (busy || agent.running) return json({ ok: false, error: "a turn is already running" }, 409);
        void runTurn(text);
        return json({ ok: true }, 202);
      }
      if (url.pathname === "/api/abort" && request.method === "POST") {
        agent.abort();
        return json({ ok: true });
      }
      if (url.pathname === "/api/new" && request.method === "POST") {
        if (busy || agent.running) return json({ ok: false, error: "stop the running turn first" }, 409);
        agent = newAgent(cwd, options.providerImpl, options.env, false);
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
          const body = (await request.json().catch(() => null)) as { theme?: unknown } | null;
          const theme = body?.theme;
          if (theme !== "light" && theme !== "dark") {
            return json({ ok: false, error: "theme must be light or dark" }, 400);
          }
          try {
            return json(writeSettings({ theme }));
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
        try {
          agent = newAgent(cwd, options.providerImpl, options.env, false, id);
        } catch (error) {
          return json({ ok: false, error: (error as Error).message }, 400);
        }
        watch(agent);
        broadcast("state", state());
        return json({ ok: true, sessionId: agent.session.id });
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

/** Every session recorded for *cwd*, newest first, titled by its first user message. */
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
      };
      if (!meta.cwd || pathKey(resolve(meta.cwd)) !== wanted) continue;
      sessions.push({
        id: name,
        title: firstPrompt(join(dir, "transcript.json")),
        createdMs: meta.createdMs ?? statSync(join(dir, "meta.json")).mtimeMs,
        turns: meta.turn ?? 0,
      });
    } catch {
      // A session another process is still writing, or without metadata, is skipped.
    }
  }
  return sessions.sort((left, right) => right.createdMs - left.createdMs);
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
  if (!/\.(html|js|css|svg|png|ico|json)$/i.test(file)) return null;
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

