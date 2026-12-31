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

/**
 * A minimal stdio MCP client: newline-delimited JSON-RPC over the child's stdin/stdout.
 * One client per invocation; Qiming's bash tool keeps the agent itself free of MCP code.
 */
export class McpClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly timeoutMs: number;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private buffer = "";
  private stderr = "";
  private closed = false;

  constructor(config: McpServerConfig, timeoutMs: number) {
    this.timeoutMs = timeoutMs;
    // CreateProcess cannot start a batch file directly: an explicit `npx.cmd` needs cmd.exe.
    // Bare names like `npx` are resolved by Bun itself and work without the shell.
    const batchFile = process.platform === "win32" && /\.(?:cmd|bat)$/i.test(config.command);
    this.child = spawn(config.command, config.args ?? [], {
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
    this.child.on("error", (error) => this.fail(`cannot start ${config.command}: ${error.message}`));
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
