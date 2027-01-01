import type { ModelRequest, ModelResult, Provider, QimingConfig, ToolCall, Usage } from "../types.ts";
import { emptyUsage } from "../types.ts";
import { ApiError, postJson, sseEvents } from "./http.ts";

interface StreamToolCall {
  id: string;
  name: string;
  arguments: string;
}

/** OpenAI Chat Completions, including the many gateways that speak the same protocol. */
export class OpenAIProvider implements Provider {
  readonly name = "openai" as const;

  constructor(private readonly config: QimingConfig) {}

  async complete(request: ModelRequest): Promise<ModelResult> {
    const config = this.config;
    if (!config.apiKey) {
      throw new Error(`no API key: set ${config.apiKeyEnv} (or apiKey in qiming.json)`);
    }
    const body: Record<string, unknown> = {
      model: config.model,
      messages: toChatMessages(request.system, request.messages),
      tools: request.tools.map((tool) => ({
        type: "function",
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      })),
      tool_choice: "auto",
      stream: true,
      stream_options: { include_usage: true },
    };
    if (config.maxOutputTokens) {
      if (/^(gpt-5|o\d)/i.test(config.model)) body.max_completion_tokens = config.maxOutputTokens;
      else body.max_tokens = config.maxOutputTokens;
    }
    if (config.temperature !== null) body.temperature = config.temperature;
    // Reasoning models take the level as their own field; a gateway that ignores it is harmless.
    if (config.reasoningEffort) body.reasoning_effort = config.reasoningEffort;

    const response = await postJson(
      `${config.apiBase}/chat/completions`,
      { ...config.headers, authorization: `Bearer ${config.apiKey}` },
      body,
      {
        signal: request.signal,
        maxRetries: config.maxRetries,
        idleTimeoutMs: config.streamIdleTimeoutMs,
      },
    );

    let text = "";
    let reasoning = "";
    let finishReason = "";
    const usage: Usage = emptyUsage();
    const calls = new Map<number, StreamToolCall>();

    for await (const event of sseEvents(response, request.signal, config.streamIdleTimeoutMs)) {
      if (event.data === "[DONE]") break;
      let chunk: Record<string, unknown>;
      try {
        chunk = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (chunk.error) {
        const error = chunk.error as { message?: string; code?: string; type?: string };
        throw new ApiError(200, JSON.stringify(error), error.code ?? error.type ?? null);
      }
      const chunkUsage = chunk.usage as Record<string, unknown> | null | undefined;
      if (chunkUsage) {
        usage.inputTokens = number(chunkUsage.prompt_tokens);
        usage.outputTokens = number(chunkUsage.completion_tokens);
        const promptDetails = chunkUsage.prompt_tokens_details as Record<string, unknown> | undefined;
        const completionDetails = chunkUsage.completion_tokens_details as Record<string, unknown> | undefined;
        usage.cachedTokens = number(promptDetails?.cached_tokens);
        usage.reasoningTokens = number(completionDetails?.reasoning_tokens);
      }
      const choices = chunk.choices as Array<Record<string, unknown>> | undefined;
      const choice = choices?.[0];
      if (!choice) continue;
      if (typeof choice.finish_reason === "string") finishReason = choice.finish_reason;
      const delta = choice.delta as Record<string, unknown> | undefined;
      if (!delta) continue;
      const content = delta.content;
      if (typeof content === "string" && content) {
        text += content;
        request.onText?.(content);
      }
      const think = delta.reasoning_content ?? delta.reasoning;
      if (typeof think === "string" && think) {
        reasoning += think;
        request.onReasoning?.(think);
      }
      const toolDeltas = delta.tool_calls as Array<Record<string, unknown>> | undefined;
      if (Array.isArray(toolDeltas)) {
        for (const part of toolDeltas) {
          const index = typeof part.index === "number" ? part.index : calls.size;
          const existing = calls.get(index) ?? { id: "", name: "", arguments: "" };
          if (typeof part.id === "string" && part.id) existing.id = part.id;
          const fn = part.function as { name?: unknown; arguments?: unknown } | undefined;
          if (typeof fn?.name === "string" && fn.name) existing.name = fn.name;
          if (typeof fn?.arguments === "string") existing.arguments += fn.arguments;
          calls.set(index, existing);
        }
      }
    }

    const toolCalls: ToolCall[] = [...calls.entries()]
      .sort(([a], [b]) => a - b)
      .map(([index, call]) => ({
        id: call.id || `call_${index}`,
        name: call.name,
        arguments: call.arguments || "{}",
      }))
      .filter((call) => call.name);

    return {
      message: {
        role: "assistant",
        content: text,
        ...(reasoning ? { reasoning } : {}),
        ...(toolCalls.length ? { toolCalls } : {}),
      },
      usage,
      finishReason: finishReason || (toolCalls.length ? "tool_calls" : "stop"),
    };
  }
}

function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function toChatMessages(system: string, messages: ModelRequest["messages"]): unknown[] {
  const out: unknown[] = [{ role: "system", content: system }];
  for (const message of messages) {
    if (message.role === "user") {
      if (typeof message.content === "string") {
        out.push({ role: "user", content: message.content });
      } else {
        out.push({
          role: "user",
          content: message.content.map((part) =>
            part.type === "text"
              ? { type: "text", text: part.text }
              : { type: "image_url", image_url: { url: `data:${part.mediaType};base64,${part.data}` } },
          ),
        });
      }
    } else if (message.role === "assistant") {
      const calls = message.toolCalls ?? [];
      out.push({
        role: "assistant",
        content: message.content || null,
        ...(calls.length
          ? {
              tool_calls: calls.map((call) => ({
                id: call.id,
                type: "function",
                function: { name: call.name, arguments: call.arguments || "{}" },
              })),
            }
          : {}),
      });
    } else {
      out.push({ role: "tool", tool_call_id: message.toolCallId, content: message.content });
    }
  }
  return out;
}
