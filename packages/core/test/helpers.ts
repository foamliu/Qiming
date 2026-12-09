import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Message, ModelRequest, ModelResult, Provider, Usage } from "@qiming/core";
import { emptyUsage } from "@qiming/core";

export interface FakeTurn {
  text?: string;
  reasoning?: string;
  toolCalls?: Array<{ name: string; args: Record<string, unknown>; id?: string }>;
  usage?: Partial<Usage>;
  finishReason?: string;
  /** Runs before the result is returned; lets a test edit the transcript mid-turn. */
  beforeReturn?: () => void | Promise<void>;
}

/** A provider scripted per call, so tests never touch a real model. */
export class FakeProvider implements Provider {
  readonly name = "openai" as const;
  readonly requests: Message[][] = [];
  readonly systems: string[] = [];
  private readonly turns: FakeTurn[];

  constructor(turns: FakeTurn[]) {
    this.turns = turns;
  }

  async complete(request: ModelRequest): Promise<ModelResult> {
    this.requests.push(structuredClone(request.messages));
    this.systems.push(request.system);
    const turn = this.turns.shift();
    if (!turn) throw new Error("FakeProvider ran out of scripted turns");
    await turn.beforeReturn?.();
    if (turn.text) {
      for (const chunk of turn.text.match(/[\s\S]{1,8}/g) ?? []) {
        request.onText?.(chunk);
        await Promise.resolve();
      }
    }
    if (turn.reasoning) request.onReasoning?.(turn.reasoning);
    return {
      message: {
        role: "assistant",
        content: turn.text ?? "",
        ...(turn.reasoning ? { reasoning: turn.reasoning } : {}),
        ...(turn.toolCalls?.length
          ? {
              toolCalls: turn.toolCalls.map((call, index) => ({
                id: call.id ?? `call_${index}`,
                name: call.name,
                arguments: JSON.stringify(call.args),
              })),
            }
          : {}),
      },
      usage: { ...emptyUsage(), ...turn.usage },
      finishReason: turn.finishReason ?? (turn.toolCalls?.length ? "tool_calls" : "stop"),
    };
  }
}

export function tempWorkdir(): { cwd: string; home: string } {
  const root = mkdtempSync(join(tmpdir(), "qiming-test-"));
  const cwd = join(root, "project");
  const home = join(root, "home");
  return { cwd, home };
}

export function testEnv(home: string): Record<string, string | undefined> {
  return {
    QIMING_HOME: home,
    // Keep tests away from the developer's real Cline configuration.
    QIMING_CLINE_PROVIDERS: join(home, "no-cline-providers.json"),
    QIMING_PROVIDER: "openai",
    QIMING_MODEL: "fake-model",
    QIMING_API_KEY: "test-key",
    QIMING_API_BASE: "http://127.0.0.1:9/v1",
    ANTHROPIC_API_KEY: undefined,
    ANTHROPIC_BASE_URL: undefined,
    ANTHROPIC_MODEL: undefined,
    ANTHROPIC_AUTH_TOKEN: undefined,
    OPENAI_API_KEY: undefined,
    OPENAI_BASE_URL: undefined,
  };
}

export function writeConfig(cwd: string, value: Record<string, unknown>): void {
  writeFileSync(join(cwd, "qiming.json"), JSON.stringify(value, null, 2));
}
