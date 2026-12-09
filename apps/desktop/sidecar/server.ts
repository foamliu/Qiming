import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, dirname, join, resolve, sep } from "node:path";

import { createAgent, type Agent, type AgentEvent, type Provider } from "@qiming/core";

export interface DesktopOptions {
  cwd?: string;
  port?: number;
  hostname?: string;
  webRoot?: string;
  env?: Record<string, string | undefined>;
  providerImpl?: Provider;
}

export interface DesktopServer {
  port: number;
  url: string;
  stop(): void;
}

const VERSION = "0.1.0";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
};

/**
 * A local HTTP + SSE server for the desktop webview. It owns one agent and one session;
 * everything it sends the page is an AgentEvent plus a small state snapshot.
 */
export function createDesktopServer(options: DesktopOptions = {}): DesktopServer {
  let cwd = resolve(options.cwd ?? process.cwd());
  const webRoot = options.webRoot ?? defaultWebRoot();
  const hostname = options.hostname ?? "127.0.0.1";
  const clients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  let agent = newAgent(cwd, options.providerImpl, options.env, true);
  let busy = false;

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
  const state = () => ({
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
    messages: agent.messages,
  });

  const watch = (target: Agent) => {
    target.on((event: AgentEvent) => broadcast("agent", event));
  };
  watch(agent);

  const runTurn = async (text: string) => {
    busy = true;
    broadcast("state", state());
    try {
      await agent.send(text);
    } catch (error) {
      broadcast("agent", { type: "error", message: (error as Error).message });
    } finally {
      busy = false;
      broadcast("state", state());
    }
  };

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });

  const server = Bun.serve({
    hostname,
    port: options.port ?? Number(process.env.QIMING_PORT ?? 3210),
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
            }, 15_000);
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
        broadcast("state", state());
        return json({ ok: true, model });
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
): Agent {
  return createAgent({
    cwd,
    resume,
    ...(env ? { env } : {}),
    ...(providerImpl ? { providerImpl } : {}),
  });
}

/** Serve the webview only, never files outside it. */
function staticFile(root: string, pathname: string): string | null {
  const base = resolve(root);
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = resolve(base, relative);
  if (file !== base && !file.startsWith(base + sep)) return null;
  if (!/\.(html|js|css|svg|png|ico|json)$/i.test(file)) return null;
  return existsSync(file) ? file : null;
}

