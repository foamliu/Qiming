import type { AgentEvent } from "@qiming/core";

/**
 * ATIF (Agent Trajectory Interchange Format) writer for headless runs.
 *
 * Benchmarks such as the Harness Leaderboard read ATIF v1 documents, so `qiming -p "..." --atif file.json`
 * records the same events the NDJSON stream prints and turns them into one agent step per turn. The spec
 * lives at https://github.com/harbor-framework/atif; only the fields Qiming can fill honestly are written.
 */

/** One event plus the moment it was emitted: ATIF steps carry a wall-clock timestamp. */
export interface TimedEvent {
  at: number;
  event: AgentEvent;
}

export interface AtifOptions {
  sessionId: string;
  agentName: string;
  agentVersion: string;
  modelName: string;
  provider: string;
  cwd: string;
  /** The system prompt, recorded as a `system` step so a reviewer can read what the model was told. */
  systemPrompt: string;
}

export interface AtifToolCall {
  tool_call_id: string;
  function_name: string;
  arguments: Record<string, unknown>;
}

export interface AtifObservationResult {
  source_call_id?: string;
  content?: string;
  extra?: Record<string, unknown>;
}

export interface AtifStep {
  step_id: number;
  timestamp: string;
  source: "system" | "user" | "agent";
  message: string;
  reasoning_content?: string;
  tool_calls?: AtifToolCall[];
  observation?: { results: AtifObservationResult[] };
  metrics?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    cached_tokens?: number;
    cost_usd?: number;
    extra?: Record<string, unknown>;
  };
}

export interface AtifDocument {
  schema_version: "ATIF-v1.7";
  session_id: string;
  agent: { name: string; version: string; model_name: string };
  steps: AtifStep[];
  final_metrics: {
    total_prompt_tokens: number;
    total_completion_tokens: number;
    total_cached_tokens: number;
    total_cost_usd?: number;
    total_steps: number;
  };
  extra: { provider: string; cwd: string };
}

interface Draft {
  timestamp: string;
  source: "system" | "user" | "agent";
  message: string;
  reasoning_content?: string;
  tool_calls?: AtifToolCall[];
  observation?: { results: AtifObservationResult[] };
  metrics?: AtifStep["metrics"];
}

/** Fold the event stream of one task into an ATIF v1.7 document. */
export function buildAtif(prompt: string, events: TimedEvent[], options: AtifOptions): AtifDocument {
  const start = events[0]?.at ?? Date.now();
  const drafts: Draft[] = [];
  if (options.systemPrompt.trim()) {
    drafts.push({ timestamp: iso(start), source: "system", message: options.systemPrompt });
  }
  drafts.push({ timestamp: iso(start), source: "user", message: prompt });

  let step: Draft | null = null;
  let calls: AtifToolCall[] = [];
  let results: AtifObservationResult[] = [];
  let pending: AtifToolCall | null = null;
  let cumulativeCost: number | null = null;
  let stepCost = 0;

  const flush = () => {
    if (!step) return;
    if (calls.length) step.tool_calls = calls;
    if (results.length) step.observation = { results };
    drafts.push(step);
    step = null;
    calls = [];
    results = [];
    pending = null;
  };

  for (const { at, event } of events) {
    switch (event.type) {
      case "turn-start":
        flush();
        step = { timestamp: iso(at), source: "agent", message: "" };
        stepCost = 0;
        break;
      case "text-delta":
        if (step) step.message += event.delta;
        break;
      case "reasoning-delta":
        if (step) step.reasoning_content = `${step.reasoning_content ?? ""}${event.delta}`;
        break;
      case "tool-start":
        if (!step) break;
        // Tool calls run one at a time in call order, so an unpaired result belongs to the last start.
        calls.push({
          tool_call_id: `call_${drafts.length + 1}_${calls.length + 1}`,
          function_name: event.name,
          arguments: event.args ?? {},
        });
        pending = calls[calls.length - 1]!;
        break;
      case "tool-end": {
        if (!step) break;
        const extra: Record<string, unknown> = { exit_code: event.exitCode, duration_ms: event.durationMs };
        if (event.outputPath) extra.output_path = event.outputPath;
        results.push({
          ...(pending ? { source_call_id: pending.tool_call_id } : {}),
          content: event.result,
          extra,
        });
        pending = null;
        break;
      }
      case "turn-end": {
        if (!step) break;
        const extra: Record<string, unknown> = {};
        if (event.usage.reasoningTokens) extra.reasoning_tokens = event.usage.reasoningTokens;
        // The event carries the session total; a step records its own slice of it.
        if (event.costUsd !== null) {
          const delta = cumulativeCost === null ? event.costUsd : event.costUsd - cumulativeCost;
          stepCost = Math.round(delta * 1e9) / 1e9; // keep 0.03 - 0.01 from turning into 0.019999999999
          cumulativeCost = event.costUsd;
        }
        step.metrics = {
          prompt_tokens: event.usage.inputTokens,
          completion_tokens: event.usage.outputTokens,
          cached_tokens: event.usage.cachedTokens,
          ...(event.costUsd !== null ? { cost_usd: stepCost } : {}),
          ...(Object.keys(extra).length ? { extra } : {}),
        };
        flush();
        break;
      }
      default:
        break;
    }
  }
  flush();

  const steps: AtifStep[] = drafts.map((draft, index) => ({
    step_id: index + 1,
    timestamp: draft.timestamp,
    source: draft.source,
    message: draft.message,
    ...(draft.reasoning_content ? { reasoning_content: draft.reasoning_content } : {}),
    ...(draft.tool_calls ? { tool_calls: draft.tool_calls } : {}),
    ...(draft.observation ? { observation: draft.observation } : {}),
    ...(draft.metrics ? { metrics: draft.metrics } : {}),
  }));

  const metrics = steps.map((item) => item.metrics).filter((item): item is NonNullable<AtifStep["metrics"]> => !!item);
  const total = (pick: (value: NonNullable<AtifStep["metrics"]>) => number | undefined) =>
    metrics.reduce((sum, value) => sum + (pick(value) ?? 0), 0);

  return {
    schema_version: "ATIF-v1.7",
    session_id: options.sessionId,
    agent: { name: options.agentName, version: options.agentVersion, model_name: options.modelName },
    steps,
    final_metrics: {
      total_prompt_tokens: total((value) => value.prompt_tokens),
      total_completion_tokens: total((value) => value.completion_tokens),
      total_cached_tokens: total((value) => value.cached_tokens),
      // Unknown cost is omitted rather than written as null: the schema types this field as a number.
      ...(cumulativeCost !== null ? { total_cost_usd: cumulativeCost } : {}),
      total_steps: steps.length,
    },
    extra: { provider: options.provider, cwd: options.cwd },
  };
}

function iso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}
