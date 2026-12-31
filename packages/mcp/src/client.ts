import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";

import { VERSION } from "../../cli/src/version.ts";
import type { McpServerConfig } from "./config.ts";

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export type McpContent = { type: string; [key: string]: unknown };

export interface McpToolResult {
  content?: McpContent[];
  structuredContent?: unknown;
  isError?: boolean;
  [key: string]: unknown;
}

interface Pending {
  method: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const PROTOCOL_VERSION = "2025-06-18";
const MAX_STDERR = 4000;

/** What the CLI needs from a server, whichever transport is behind it. */
export interface McpConnection {
  initialize(): Promise<void>;
  listTools(): Promise<McpTool[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult>;
  close(): void;
}

/** Build the connection a server config asks for: stdio child by default, HTTP when `type: "http"`. */
export function createMcpConnection(config: McpServerConfig, timeoutMs: number): McpConnection {
  if (config.type === "http") {
    if (!config.url) throw new Error("http server needs a url");
    return new McpHttpClient(config.url, config.headers ?? {}, timeoutMs);
  }
  if (!config.command) throw new Error("stdio server needs a command");
  return new McpClient(config, timeoutMs);
}

/**
 * A minimal stdio MCP client: newline-delimited JSON-RPC over the child's stdin/stdout.
 * One client per invocation; Qiming's bash tool keeps the agent itself free of MCP code.
 */
export class McpClient implements McpConnection {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly timeoutMs: number;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private buffer = "";
  private stderr = "";
  private closed = false;

  constructor(config: McpServerConfig, timeoutMs: number) {
    this.timeoutMs = timeoutMs;
    const command = config.command ?? "";
    // CreateProcess cannot start a batch file directly: an explicit `npx.cmd` needs cmd.exe.
    // Bare names like `npx` are resolved by Bun itself and work without the shell.
    const batchFile = process.platform === "win32" && /\.(?:cmd|bat)$/i.test(command);
    this.child = spawn(command, config.args ?? [], {
      cwd: config.cwd,
      env: { ...process.env, ...(config.env ?? {}) },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      ...(batchFile ? { shell: true } : {}),
      detached: process.platform !== "win32",
    });
    this.child.stdout.setEncoding("utf8");
    this.child.stderr.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => this.onStdout(chunk));
    this.child.stderr.on("data", (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-MAX_STDERR);
    });
    this.child.on("error", (error) => this.fail(`cannot start ${command}: ${error.message}`));
    this.child.on("close", (code) => this.fail(`server exited${code === null ? "" : ` with code ${code}`}`));
  }

  /** Handshake: initialize, then the initialized notification the protocol expects. */
  async initialize(): Promise<void> {
    await this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "qiming-mcp", version: VERSION },
    });
    this.notify("notifications/initialized");
  }

  async listTools(): Promise<McpTool[]> {
    const tools: McpTool[] = [];
    let cursor: string | undefined;
    do {
      const result = (await this.request("tools/list", cursor ? { cursor } : {})) as {
        tools?: McpTool[];
        nextCursor?: string;
      };
      tools.push(...(result.tools ?? []));
      cursor = result.nextCursor || undefined;
    } while (cursor);
    return tools;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
    return (await this.request("tools/call", { name, arguments: args })) as McpToolResult;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.rejectAll(new Error("client closed"));
    try {
      this.child.stdin.end();
    } catch {
      // The pipe may already be gone.
    }
    this.killTree();
  }

  private request(method: string, params?: unknown): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error("client closed"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out after ${Math.round(this.timeoutMs / 1000)}s`));
      }, this.timeoutMs);
      this.pending.set(id, { method, resolve, reject, timer });
      this.write({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
    });
  }

  private notify(method: string, params?: unknown): void {
    this.write({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) });
  }

  private write(message: unknown): void {
    try {
      this.child.stdin.write(`${JSON.stringify(message)}\n`);
    } catch {
      // The close handler reports the broken pipe.
    }
  }

  private onStdout(chunk: string): void {
    this.buffer += chunk;
    let index: number;
    while ((index = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (!line) continue;
      let message: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(line);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
        message = parsed as Record<string, unknown>;
      } catch {
        continue;
      }
      if (typeof message.method === "string") {
        // A server-initiated request (roots/list, sampling, …) gets a polite refusal.
        if (message.id !== undefined && message.id !== null) {
          this.write({
            jsonrpc: "2.0",
            id: message.id,
            error: { code: -32601, message: `method not supported by qiming-mcp: ${message.method}` },
          });
        }
        continue;
      }
      const id = Number(message.id);
      const pending = this.pending.get(id);
      if (!pending) continue;
      this.pending.delete(id);
      clearTimeout(pending.timer);
      if (message.error) {
        const error = message.error as { message?: unknown; code?: unknown };
        const code = error.code === undefined ? "" : ` (code ${String(error.code)})`;
        pending.reject(new Error(`${pending.method} failed: ${String(error.message ?? "unknown error")}${code}`));
      } else {
        pending.resolve(message.result);
      }
    }
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private fail(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    const tail = this.stderr.trim().split(/\r?\n/).slice(-3).join(" | ");
    this.rejectAll(new Error(tail ? `${reason}: ${tail}` : reason));
  }

  private killTree(): void {
    const pid = this.child.pid;
    if (pid === undefined) return;
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      return;
    }
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        this.child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
    }
  }
}

/**
 * Streamable HTTP MCP client: one JSON-RPC POST per request. The server answers with JSON or with
 * an SSE stream carrying the response; a session id, when issued, rides every later request.
 */
export class McpHttpClient implements McpConnection {
  private readonly url: string;
  private readonly headers: Record<string, string>;
  private readonly timeoutMs: number;
  private sessionId: string | undefined;
  private nextId = 1;
  private closed = false;

  constructor(url: string, headers: Record<string, string>, timeoutMs: number) {
    this.url = url;
    this.headers = headers;
    this.timeoutMs = timeoutMs;
  }

  async initialize(): Promise<void> {
    await this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "qiming-mcp", version: VERSION },
    });
    await this.notify("notifications/initialized");
  }

  async listTools(): Promise<McpTool[]> {
    const tools: McpTool[] = [];
    let cursor: string | undefined;
    do {
      const result = (await this.request("tools/list", cursor ? { cursor } : {})) as {
        tools?: McpTool[];
        nextCursor?: string;
      };
      tools.push(...(result.tools ?? []));
      cursor = result.nextCursor || undefined;
    } while (cursor);
    return tools;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
    return (await this.request("tools/call", { name, arguments: args })) as McpToolResult;
  }

  close(): void {
    this.closed = true;
  }

  private async notify(method: string, params?: unknown): Promise<void> {
    await this.post({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) }, undefined);
  }

  private async request(method: string, params?: unknown): Promise<unknown> {
    if (this.closed) throw new Error("client closed");
    const id = this.nextId++;
    const message = await this.post(
      { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) },
      id,
    );
    if (!message) throw new Error(`${method} failed: empty response`);
    if (message.error) {
      const error = message.error as { message?: unknown; code?: unknown };
      const code = error.code === undefined ? "" : ` (code ${String(error.code)})`;
      throw new Error(`${method} failed: ${String(error.message ?? "unknown error")}${code}`);
    }
    return message.result;
  }

  private async post(payload: unknown, id: number | undefined): Promise<Record<string, unknown> | undefined> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response: Response;
    try {
      response = await fetch(this.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": PROTOCOL_VERSION,
          ...this.headers,
          ...(this.sessionId ? { "mcp-session-id": this.sessionId } : {}),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(`request timed out after ${Math.round(this.timeoutMs / 1000)}s`);
      }
      throw new Error(`cannot reach ${this.url}: ${(error as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
    const session = response.headers.get("mcp-session-id");
    if (session) this.sessionId = session;
    if (!response.ok) {
      const text = (await response.text().catch(() => "")).trim().slice(0, 300);
      throw new Error(`HTTP ${response.status}${text ? `: ${text}` : ""}`);
    }
    if (id === undefined) {
      // A notification is acknowledged with 202 and no body; draining keeps the socket reusable.
      await response.text().catch(() => "");
      return undefined;
    }
    const contentType = response.headers.get("content-type") ?? "";
    const body = await response.text();
    const chunks = contentType.includes("text/event-stream") ? sseMessages(body) : [body];
    for (const chunk of chunks) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(chunk);
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const message = parsed as Record<string, unknown>;
      // Server-initiated notifications and requests are not part of the answer we asked for.
      if (typeof message.method === "string") continue;
      if (Number(message.id) !== id) continue;
      return message;
    }
    throw new Error("server sent no response for the request");
  }
}

/** Pull the JSON payloads out of an SSE body: one per `data:` block. */
export function sseMessages(body: string): string[] {
  const messages: string[] = [];
  let data: string[] = [];
  const flush = () => {
    if (data.length) messages.push(data.join("\n"));
    data = [];
  };
  for (const line of body.split(/\r?\n/)) {
    if (line === "") flush();
    else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
  }
  flush();
  return messages;
}
