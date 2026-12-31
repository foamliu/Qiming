import { createHash } from "node:crypto";

import { DEFAULT_PROMPT_LANG, type PromptLang } from "./prompt.ts";
import { harnessText } from "./text.ts";
import type { Message } from "./types.ts";

/** Rough token estimate: ~4 characters per token, images counted separately. */
export function estimateTokens(messages: Message[]): number {
  let chars = 0;
  for (const m of messages) {
    if (m.role === "user") {
      if (typeof m.content === "string") chars += m.content.length;
      else for (const part of m.content) chars += part.type === "text" ? part.text.length : 0;
    } else if (m.role === "assistant") {
      chars += m.content.length + (m.toolCalls ?? []).reduce((n, c) => n + c.arguments.length + c.name.length, 0);
    } else {
      chars += m.content.length;
    }
  }
  return Math.max(0, Math.round(chars / 4));
}

export function sha256(text: string | Uint8Array): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * Keep the head and the tail of a long tool result: failures live at both ends.
 * The full text is written to *fullPath* by the caller.
 */
export function truncateMiddle(
  text: string,
  limit: number,
  fullPath: string | null,
  lang: PromptLang = DEFAULT_PROMPT_LANG,
): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  const head = Math.floor(limit * 0.6);
  const tail = Math.max(0, limit - head);
  const strings = harnessText(lang);
  const where = fullPath ? strings.fullOutputAt(fullPath) : "";
  return {
    text:
      text.slice(0, head) +
      strings.truncated(text.length - limit, where) +
      text.slice(text.length - tail),
    truncated: true,
  };
}

export function tailLines(text: string, maxLines: number): string {
  const lines = text.split("\n");
  if (lines.length <= maxLines) return text;
  return lines.slice(-maxLines).join("\n");
}

export function formatUsd(value: number): string {
  if (value === 0) return "$0";
  return value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${(ms / 60_000).toFixed(1)}m`;
}

export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function abortError(): Error {
  const error = new Error("aborted");
  error.name = "AbortError";
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || /aborted|abort/i.test(error.message));
}

/** One timestamped line in the session log (never part of the model's context). */
export function timestamp(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}
