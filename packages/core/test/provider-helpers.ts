import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { loadConfig } from "../src/config.ts";
import { toolSpecs } from "../src/tools/index.ts";
import type { Message, ModelRequest, QimingConfig } from "../src/types.ts";
import { tempWorkdir, testEnv } from "./helpers.ts";

export function makeConfig(overrides: Record<string, string>, file?: Record<string, unknown>): QimingConfig {
  const { cwd, home } = tempWorkdir();
  mkdirSync(cwd, { recursive: true });
  if (file) writeFileSync(join(cwd, "qiming.json"), JSON.stringify(file));
  return loadConfig({ cwd, env: { ...testEnv(home), ...overrides } });
}

export function request(messages: Message[], signal: AbortSignal): ModelRequest {
  return { system: "You are testing.", messages, tools: toolSpecs(), signal };
}

export async function withServer(
  handler: (req: Request) => Response | Promise<Response>,
  fn: (base: string) => Promise<void>,
): Promise<void> {
  const server = Bun.serve({ port: 0, fetch: handler });
  try {
    await fn(`http://127.0.0.1:${server.port}`);
  } finally {
    server.stop(true);
  }
}

export function sse(lines: string[]): Response {
  return new Response(`${lines.join("\n\n")}\n\n`, { headers: { "content-type": "text/event-stream" } });
}
