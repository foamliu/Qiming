import { describe, expect, test } from "bun:test";

import { AnthropicProvider, toAnthropicMessages } from "../src/providers/anthropic.ts";
import type { Message } from "../src/types.ts";
import { makeConfig, request, sse, withServer } from "./provider-helpers.ts";

const anthropicStream = [
  'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":12,"cache_read_input_tokens":3}}}',
  'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}',
  'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"bash"}}',
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"command\\":\\"pwd\\"}"}}',
  'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":9}}',
];

describe("Anthropic provider", () => {
  test("parses streamed messages and tool use", async () => {
    let captured: { url: string; headers: Headers; body: Record<string, unknown> } | null = null;
    await withServer(
      async (req) => {
        captured = { url: req.url, headers: req.headers, body: (await req.json()) as Record<string, unknown> };
        return sse(anthropicStream);
      },
      async (base) => {
        const provider = new AnthropicProvider(
          makeConfig({ QIMING_PROVIDER: "anthropic", QIMING_API_BASE: `${base}/anthropic` }),
        );
        const result = await provider.complete(
          request([{ role: "user", content: "hello" }], new AbortController().signal),
        );
        expect(result.message.content).toBe("Hi");
        expect(result.message.toolCalls?.[0]?.id).toBe("toolu_1");
        expect(JSON.parse(result.message.toolCalls?.[0]?.arguments ?? "{}")).toEqual({ command: "pwd" });
        expect(result.usage.inputTokens).toBe(12);
        expect(result.usage.cachedTokens).toBe(3);
        expect(result.usage.outputTokens).toBe(9);
        expect(result.finishReason).toBe("tool_use");
      },
    );
    const seen = captured as { url: string; headers: Headers; body: Record<string, unknown> } | null;
    expect(seen?.url).toContain("/anthropic/v1/messages");
    expect(seen?.headers.get("x-api-key")).toBe("test-key");
    expect(seen?.headers.get("anthropic-version")).toBe("2023-06-01");
    expect(seen?.body.system).toBe("You are testing.");
    expect(seen?.body.max_tokens).toBeGreaterThan(0);
    expect((seen?.body.tools as Array<Record<string, unknown>>)[0]?.input_schema).toBeDefined();
  });

  test("sends images as base64 source blocks", () => {
    const converted = toAnthropicMessages([
      {
        role: "user",
        content: [
          { type: "text", text: "look" },
          { type: "image", mediaType: "image/png", data: "AAAA" },
        ],
      },
    ]);
    expect(converted[0]!.content[1]).toEqual({
      type: "image",
      source: { type: "base64", media_type: "image/png", data: "AAAA" },
    });
  });

  test("converts tool results and merges consecutive roles", () => {
    const messages: Message[] = [
      { role: "user", content: "do it" },
      { role: "assistant", content: "running", toolCalls: [{ id: "t1", name: "bash", arguments: '{"command":"ls"}' }] },
      { role: "tool", toolCallId: "t1", content: "a\nb" },
      { role: "user", content: "[harness] turn 1" },
      { role: "assistant", content: "done" },
    ];
    const converted = toAnthropicMessages(messages);
    expect(converted).toHaveLength(4);
    expect(converted[0]!.role).toBe("user");
    expect(converted[1]!.content[0]).toEqual({ type: "text", text: "running" });
    expect(converted[1]!.content[1]).toEqual({
      type: "tool_use",
      id: "t1",
      name: "bash",
      input: { command: "ls" },
    });
    expect(converted[2]!.role).toBe("user");
    expect(converted[2]!.content[0]).toEqual({ type: "tool_result", tool_use_id: "t1", content: "a\nb" });
    expect(converted[2]!.content[1]).toEqual({ type: "text", text: "[harness] turn 1" });
    expect(converted[3]).toEqual({ role: "assistant", content: [{ type: "text", text: "done" }] });
  });

  test("drops empty assistant and user text blocks", () => {
    const converted = toAnthropicMessages([
      { role: "assistant", content: "  " },
      { role: "user", content: [] },
      { role: "user", content: "keep" },
    ]);
    expect(converted).toEqual([{ role: "user", content: [{ type: "text", text: "keep" }] }]);
  });
});
