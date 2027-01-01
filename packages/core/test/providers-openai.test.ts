import { describe, expect, test } from "bun:test";

import { ApiError } from "../src/providers/http.ts";
import { OpenAIProvider } from "../src/providers/openai.ts";
import type { ModelRequest } from "../src/types.ts";
import { makeConfig, request, sse, withServer } from "./provider-helpers.ts";

const openaiStream = [
  'data: {"choices":[{"index":0,"delta":{"reasoning_content":"think"}}]}',
  'data: {"choices":[{"index":0,"delta":{"content":"Hel"}}]}',
  'data: {"choices":[{"index":0,"delta":{"content":"lo"}}]}',
  'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"bash","arguments":"{\\"comm"}}]}}]}',
  'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"and\\":\\"ls\\"}"}}]}}]}',
  'data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}',
  'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5,"prompt_tokens_details":{"cached_tokens":2}}}',
  "data: [DONE]",
];

describe("OpenAI provider", () => {
  test("parses streamed text, reasoning, tool calls and usage", async () => {
    let body: Record<string, unknown> | null = null;
    await withServer(
      async (req) => {
        body = (await req.json()) as Record<string, unknown>;
        return sse(openaiStream);
      },
      async (base) => {
        const provider = new OpenAIProvider(makeConfig({ QIMING_API_BASE: `${base}/v1` }));
        const deltas: string[] = [];
        const withText: ModelRequest = {
          ...request([{ role: "user", content: "hello" }], new AbortController().signal),
          onText: (delta) => deltas.push(delta),
        };
        const result = await provider.complete(withText);
        expect(result.message.content).toBe("Hello");
        expect(result.message.reasoning).toBe("think");
        expect(deltas.join("")).toBe("Hello");
        expect(result.message.toolCalls?.[0]?.name).toBe("bash");
        expect(JSON.parse(result.message.toolCalls?.[0]?.arguments ?? "{}")).toEqual({ command: "ls" });
        expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 5, cachedTokens: 2, reasoningTokens: 0 });
        expect(result.finishReason).toBe("tool_calls");
      },
    );
    const seen = body as Record<string, unknown> | null;
    expect(seen?.model).toBe("fake-model");
    expect(seen?.stream).toBe(true);
    const messages = seen?.messages as Array<Record<string, unknown>>;
    expect(messages[0]).toEqual({ role: "system", content: "You are testing." });
    const tools = seen?.tools as Array<Record<string, unknown>>;
    expect((tools[0]?.function as Record<string, unknown>)?.name).toBe("bash");
  });

  test("sends reasoning_effort only when the config sets one", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    await withServer(
      async (req) => {
        bodies.push((await req.json()) as Record<string, unknown>);
        return sse(['data: {"choices":[{"delta":{"content":"ok"}}]}', "data: [DONE]"]);
      },
      async (base) => {
        const plain = new OpenAIProvider(makeConfig({ QIMING_API_BASE: `${base}/v1` }));
        await plain.complete(request([{ role: "user", content: "hi" }], new AbortController().signal));
        const effort = new OpenAIProvider(
          makeConfig({ QIMING_API_BASE: `${base}/v1`, QIMING_REASONING_EFFORT: "high" }),
        );
        await effort.complete(request([{ role: "user", content: "hi" }], new AbortController().signal));
      },
    );
    expect("reasoning_effort" in bodies[0]!).toBe(false);
    expect(bodies[1]?.reasoning_effort).toBe("high");
  });

  test("converts assistant tool calls and tool results back to the API", async () => {
    let body: Record<string, unknown> | null = null;
    await withServer(
      async (req) => {
        body = (await req.json()) as Record<string, unknown>;
        return sse(['data: {"choices":[{"delta":{"content":"ok"}}]}', "data: [DONE]"]);
      },
      async (base) => {
        const provider = new OpenAIProvider(makeConfig({ QIMING_API_BASE: `${base}/v1` }));
        await provider.complete(
          request(
            [
              { role: "user", content: "go" },
              {
                role: "assistant",
                content: "",
                toolCalls: [{ id: "c1", name: "bash", arguments: '{"command":"ls"}' }],
              },
              { role: "tool", toolCallId: "c1", content: "file.txt" },
            ],
            new AbortController().signal,
          ),
        );
      },
    );
    const messages = (body as Record<string, unknown> | null)?.messages as Array<Record<string, unknown>>;
    expect(messages[2]).toEqual({
      role: "assistant",
      content: null,
      tool_calls: [{ id: "c1", type: "function", function: { name: "bash", arguments: '{"command":"ls"}' } }],
    });
    expect(messages[3]).toEqual({ role: "tool", tool_call_id: "c1", content: "file.txt" });
  });

  test("retries server errors, then succeeds", async () => {
    let attempts = 0;
    await withServer(
      () => {
        attempts += 1;
        if (attempts === 1) return new Response("busy", { status: 503 });
        return sse(['data: {"choices":[{"delta":{"content":"ok"}}]}', "data: [DONE]"]);
      },
      async (base) => {
        const provider = new OpenAIProvider(makeConfig({ QIMING_API_BASE: `${base}/v1` }));
        const result = await provider.complete(request([{ role: "user", content: "hi" }], new AbortController().signal));
        expect(result.message.content).toBe("ok");
        expect(attempts).toBe(2);
      },
    );
  }, 15_000);

  test("raises a readable error for a bad key", async () => {
    await withServer(
      () => new Response(JSON.stringify({ error: { message: "bad key", code: "invalid_api_key" } }), { status: 401 }),
      async (base) => {
        const provider = new OpenAIProvider(makeConfig({ QIMING_API_BASE: `${base}/v1` }));
        const error = await provider
          .complete(request([{ role: "user", content: "hi" }], new AbortController().signal))
          .catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).status).toBe(401);
        expect((error as ApiError).code).toBe("invalid_api_key");
        expect((error as ApiError).message).toContain("bad key");
      },
    );
  });

  test("sends provider headers from qiming.json", async () => {
    let captured: Headers | null = null;
    await withServer(
      (req) => {
        captured = req.headers;
        return sse(['data: {"choices":[{"delta":{"content":"ok"}}]}', "data: [DONE]"]);
      },
      async (base) => {
        const provider = new OpenAIProvider(
          makeConfig({ QIMING_API_BASE: `${base}/v1` }, { headers: { "x-cline-extra": "1" } }),
        );
        await provider.complete(request([{ role: "user", content: "hi" }], new AbortController().signal));
      },
    );
    const headers = captured as Headers | null;
    expect(headers?.get("x-cline-extra")).toBe("1");
    expect(headers?.get("authorization")).toBe("Bearer test-key");
  });
});
