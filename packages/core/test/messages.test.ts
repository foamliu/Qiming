import { describe, expect, test } from "bun:test";

import { repairToolCalls, type Message } from "../src/index.ts";

const PLACEHOLDER = "missing";

const shape = (messages: Message[]) => messages.map((m) => (m.role === "tool" ? `tool:${m.toolCallId}` : m.role));

describe("repairToolCalls", () => {
  test("fills in the results an interrupted turn never produced", () => {
    const messages: Message[] = [
      { role: "user", content: "run both" },
      {
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "call_0", name: "bash", arguments: '{"command":"sleep 30"}' },
          { id: "call_1", name: "bash", arguments: '{"command":"echo hi"}' },
        ],
      },
    ];
    expect(repairToolCalls(messages, PLACEHOLDER)).toEqual({ filled: 2, dropped: 0 });
    expect(shape(messages)).toEqual(["user", "assistant", "tool:call_0", "tool:call_1"]);
    expect(messages.every((m) => m.role !== "tool" || m.content === PLACEHOLDER)).toBe(true);
  });

  test("adds only the results that are missing, before the next message", () => {
    const messages: Message[] = [
      { role: "user", content: "go" },
      {
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "a", name: "bash", arguments: "{}" },
          { id: "b", name: "bash", arguments: "{}" },
        ],
      },
      { role: "tool", toolCallId: "a", content: "real result" },
      { role: "user", content: "next question" },
    ];
    expect(repairToolCalls(messages, PLACEHOLDER)).toEqual({ filled: 1, dropped: 0 });
    expect(shape(messages)).toEqual(["user", "assistant", "tool:a", "tool:b", "user"]);
    // The real result is kept; the user message never sits between a call and its results.
    expect(messages[2]).toEqual({ role: "tool", toolCallId: "a", content: "real result" });
    expect(messages[4]).toEqual({ role: "user", content: "next question" });
  });

  test("leaves a valid transcript untouched", () => {
    const messages: Message[] = [
      { role: "user", content: "go" },
      { role: "assistant", content: "", toolCalls: [{ id: "a", name: "bash", arguments: "{}" }] },
      { role: "tool", toolCallId: "a", content: "done" },
      { role: "assistant", content: "all done" },
    ];
    const snapshot = structuredClone(messages);
    expect(repairToolCalls(messages, PLACEHOLDER)).toEqual({ filled: 0, dropped: 0 });
    expect(messages).toEqual(snapshot);
  });

  test("handles several unanswered calls in one transcript", () => {
    const messages: Message[] = [
      { role: "assistant", content: "", toolCalls: [{ id: "a", name: "bash", arguments: "{}" }] },
      { role: "user", content: "again" },
      {
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "b", name: "bash", arguments: "{}" },
          { id: "c", name: "bash", arguments: "{}" },
        ],
      },
      { role: "tool", toolCallId: "b", content: "done" },
    ];
    expect(repairToolCalls(messages, PLACEHOLDER)).toEqual({ filled: 2, dropped: 0 });
    expect(shape(messages)).toEqual(["assistant", "tool:a", "user", "assistant", "tool:b", "tool:c"]);
  });

  test("drops a tool result whose call the transcript no longer has", () => {
    // A truncated edit kept only the tail of the transcript; providers reject a lone tool message.
    const messages: Message[] = [
      { role: "tool", toolCallId: "call_gone", content: "output nobody asked for" },
      { role: "user", content: "keep going" },
    ];
    expect(repairToolCalls(messages, PLACEHOLDER)).toEqual({ filled: 0, dropped: 1 });
    expect(shape(messages)).toEqual(["user"]);
  });

  test("drops results for calls this assistant message never made, and repeats", () => {
    const messages: Message[] = [
      { role: "user", content: "go" },
      { role: "assistant", content: "", toolCalls: [{ id: "a", name: "bash", arguments: "{}" }] },
      { role: "tool", toolCallId: "a", content: "first" },
      { role: "tool", toolCallId: "a", content: "again" },
      { role: "tool", toolCallId: "other", content: "stray" },
      { role: "assistant", content: "done" },
    ];
    expect(repairToolCalls(messages, PLACEHOLDER)).toEqual({ filled: 0, dropped: 2 });
    expect(shape(messages)).toEqual(["user", "assistant", "tool:a", "assistant"]);
    expect(messages[2]).toEqual({ role: "tool", toolCallId: "a", content: "first" });
  });
});
