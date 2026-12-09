import type { Message, ModelRequest, ModelResult, Provider, QimingConfig, ToolCall, Usage } from "../types.ts";
import { emptyUsage } from "../types.ts";
import { ApiError, postJson, sseEvents } from "./http.ts";

interface Block {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
}

/** Anthropic Messages, including gateways such as DeepSeek's /anthropic endpoint. */
export class AnthropicProvider implements Provider {
  readonly name = "anthropic" as const;

  constructor(private readonly config: QimingConfig) {}

  async complete(request: ModelRequest): Promise<ModelResult> {
    const config = this.config;
    if (!config.apiKey) {
      throw new Error(`no API key: set ${config.apiKeyEnv} (or apiKey in qiming.json)`);
    }
    const body: Record<string, unknown> = {
      model: config.model,
      system: request.system,
      messages: toAnthropicMessages(request.messages),
      tools: request.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.parameters,
      })),
      max_tokens: config.maxOutputTokens ?? 8192,
      stream: true,
    };
    if (config.temperature !== null) body.temperature = config.temperature;

    const base = config.apiBase.replace(/\/+$/, "");
    const url = base.endsWith("/v1") ? `${base}/messages` : `${base}/v1/messages`;
    const response = await postJson(
      url,
      { ...config.headers, "x-api-key": config.apiKey, "anthropic-version": config.anthropicVersion },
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
    const calls = new Map<number, { id: string; name: string; json: string }>();

    for await (const event of sseEvents(response, request.signal, config.streamIdleTimeoutMs)) {
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        continue;
      }
      const kind = (payload.type as string | undefined) ?? event.event;
      if (kind === "error") {
        const error = payload.error as { message?: string; type?: string } | undefined;
        throw new ApiError(200, error?.message ?? event.data, error?.type ?? null);
      }
      if (kind === "message_start") {
        const start = payload.message as { usage?: Record<string, unknown> } | undefined;
        usage.inputTokens = number(start?.usage?.input_tokens);
        usage.cachedTokens = number(start?.usage?.cache_read_input_tokens);
        continue;
      }
      if (kind === "content_block_start") {
        const index = number(payload.index);
        const block = payload.content_block as Block | undefined;
        if (block?.type === "tool_use") {
          calls.set(index, { id: block.id ?? `call_${index}`, name: block.name ?? "", json: "" });
        }
        continue;
      }
      if (kind === "content_block_delta") {
        const index = number(payload.index);
        const delta = payload.delta as Record<string, unknown> | undefined;
        if (!delta) continue;
        if (delta.type === "text_delta" && typeof delta.text === "string") {
          text += delta.text;
          request.onText?.(delta.text);
        } else if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
          reasoning += delta.thinking;
          request.onReasoning?.(delta.thinking);
        } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
          const call = calls.get(index);
          if (call) call.json += delta.partial_json;
        }
        continue;
      }
      if (kind === "message_delta") {
        const delta = payload.delta as { stop_reason?: string } | undefined;
        if (delta?.stop_reason) finishReason = delta.stop_reason;
        const deltaUsage = payload.usage as Record<string, unknown> | undefined;
        if (deltaUsage) usage.outputTokens = number(deltaUsage.output_tokens);
        continue;
      }
    }

    const toolCalls: ToolCall[] = [...calls.entries()]
      .sort(([a], [b]) => a - b)
      .map(([index, call]) => ({
        id: call.id || `call_${index}`,
        name: call.name,
        arguments: call.json.trim() ? call.json : "{}",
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
      finishReason: finishReason || (toolCalls.length ? "tool_use" : "end_turn"),
    };
  }
}

function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

type AnthropicBlock = Record<string, unknown>;
type AnthropicMessage = { role: "user" | "assistant"; content: AnthropicBlock[] };

/** Convert the kernel's messages to Anthropic's alternating roles and content blocks. */
export function toAnthropicMessages(messages: Message[]): AnthropicMessage[] {
  const out: AnthropicMessage[] = [];
  const push = (role: "user" | "assistant", blocks: AnthropicBlock[]) => {
    if (!blocks.length) return;
    const last = out[out.length - 1];
    if (last && last.role === role) {
      // Anthropic wants alternating turns; tool results stay ahead of text appended after them.
      last.content.push(...blocks);
    } else {
      out.push({ role, content: blocks });
    }
  };

  for (const message of messages) {
    if (message.role === "user") {
      const blocks: AnthropicBlock[] =
        typeof message.content === "string"
          ? [{ type: "text", text: message.content }]
          : message.content.map((part) =>
              part.type === "text"
                ? { type: "text", text: part.text }
                : { type: "image", source: { type: "base64", media_type: part.mediaType, data: part.data } },
            );
      push("user", blocks.filter((block) => block.type !== "text" || String(block.text).trim()));
    } else if (message.role === "assistant") {
      const blocks: AnthropicBlock[] = [];
      if (message.content.trim()) blocks.push({ type: "text", text: message.content });
      for (const call of message.toolCalls ?? []) {
        blocks.push({ type: "tool_use", id: call.id, name: call.name, input: parseJson(call.arguments) });
      }
      push("assistant", blocks);
    } else {
      push("user", [{ type: "tool_result", tool_use_id: message.toolCallId, content: message.content }]);
    }
  }
  return out;
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw || "{}");
  } catch {
    return {};
  }
}
