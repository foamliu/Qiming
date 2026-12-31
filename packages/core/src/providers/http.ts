import { sleep } from "../util.ts";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly body: string;

  constructor(status: number, body: string, code: string | null = null) {
    super(`${status} ${httpHint(status)}: ${body.slice(0, 2000)}`);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

function httpHint(status: number): string {
  if (status === 401) return "unauthorized (check the API key and base URL)";
  if (status === 403) return "forbidden";
  if (status === 404) return "not found (check apiBase; OpenAI needs /v1)";
  if (status === 429) return "rate limited";
  if (status >= 500) return "server error";
  return "request failed";
}

export interface HttpOptions {
  signal: AbortSignal;
  maxRetries: number;
  idleTimeoutMs: number;
}

/** POST JSON, retrying rate limits, server errors and network failures with backoff. */
export async function postJson(url: string, headers: Record<string, string>, body: unknown, options: HttpOptions): Promise<Response> {
  const payload = JSON.stringify(body);
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= options.maxRetries; attempt++) {
    if (options.signal.aborted) throw options.signal.reason ?? new Error("aborted");
    try {
      const controller = new AbortController();
      const forward = () => controller.abort(options.signal.reason);
      options.signal.addEventListener("abort", forward, { once: true });
      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: payload,
          signal: controller.signal,
        });
      } finally {
        options.signal.removeEventListener("abort", forward);
      }
      if (response.ok) return response;
      const text = await response.text().catch(() => "");
      if (response.status === 429 || response.status >= 500) {
        lastError = new ApiError(response.status, text, codeOf(text));
        const retryAfter = Number(response.headers.get("retry-after"));
        // A server-chosen wait replaces the backoff for this attempt instead of adding to it.
        const wait =
          Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(60_000, retryAfter * 1000) : backoff(attempt);
        if (attempt < options.maxRetries) await sleep(wait, options.signal);
        continue;
      }
      throw new ApiError(response.status, text, codeOf(text));
    } catch (error) {
      if (error instanceof ApiError && error.status !== 429 && error.status < 500) throw error;
      if (options.signal.aborted) throw options.signal.reason ?? error;
      lastError = error;
      if (attempt < options.maxRetries) await sleep(backoff(attempt), options.signal);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function backoff(attempt: number): number {
  return Math.min(30_000, 700 * 2 ** attempt);
}

function codeOf(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { error?: { code?: string; type?: string } };
    return parsed.error?.code ?? parsed.error?.type ?? null;
  } catch {
    return null;
  }
}

export interface SseEvent {
  event: string;
  data: string;
}

/**
 * Parse a server-sent event stream. *idleTimeoutMs* cuts a stream that stops sending,
 * so a dead connection cannot hang the agent forever.
 */
export async function* sseEvents(
  response: Response,
  signal: AbortSignal,
  idleTimeoutMs: number,
): AsyncGenerator<SseEvent> {
  if (!response.body) throw new Error("the response has no body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let eventName = "";
  let dataLines: string[] = [];

  const idle = new AbortController();
  const onOuterAbort = () => idle.abort(signal.reason);
  signal.addEventListener("abort", onOuterAbort, { once: true });
  let timer = setTimeout(() => idle.abort(new Error("the model stream went idle")), idleTimeoutMs);
  const reset = () => {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(new Error("the model stream went idle")), idleTimeoutMs);
  };
  // One rejection shared by every read: a listener added per read would pile up on a long stream.
  const stopped = new Promise<never>((_, reject) => {
    idle.signal.addEventListener("abort", () => reject(idle.signal.reason ?? new Error("stream aborted")), {
      once: true,
    });
  });
  stopped.catch(() => undefined);

  try {
    while (true) {
      if (idle.signal.aborted) throw idle.signal.reason ?? new Error("stream aborted");
      const race = await Promise.race([reader.read(), stopped]);
      if (race.done) break;
      reset();
      buffer += decoder.decode(race.value, { stream: true });
      let index: number;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, "");
        buffer = buffer.slice(index + 1);
        if (line === "") {
          if (dataLines.length) yield { event: eventName || "message", data: dataLines.join("\n") };
          eventName = "";
          dataLines = [];
          continue;
        }
        if (line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon < 0 ? line : line.slice(0, colon);
        const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
        if (field === "event") eventName = value;
        else if (field === "data") dataLines.push(value);
      }
    }
    if (dataLines.length) yield { event: eventName || "message", data: dataLines.join("\n") };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onOuterAbort);
    reader.cancel().catch(() => undefined);
  }
}
