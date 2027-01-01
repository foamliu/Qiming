import type { Message } from "./types.ts";

/**
 * Every tool call needs a result before the transcript can be sent: OpenAI wants a `tool`
 * message per `tool_call_id`, Anthropic a `tool_result` per `tool_use`. An interrupted turn
 * or a hand edit through bash can leave calls unanswered, so fill those in place and report
 * how many results were added.
 */
export function repairToolCalls(messages: Message[], placeholder: string): number {
  let filled = 0;
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]!;
    if (message.role !== "assistant" || !message.toolCalls?.length) continue;
    const answered = new Set<string>();
    let end = index + 1;
    // Only the run of tool messages directly after the call answers it; anything else is missing.
    while (end < messages.length) {
      const next = messages[end]!;
      if (next.role !== "tool") break;
      answered.add(next.toolCallId);
      end += 1;
    }
    const missing = message.toolCalls.filter((call) => !answered.has(call.id));
    if (!missing.length) {
      index = end - 1;
      continue;
    }
    messages.splice(
      end,
      0,
      ...missing.map((call) => ({ role: "tool" as const, toolCallId: call.id, content: placeholder })),
    );
    filled += missing.length;
    index = end + missing.length - 1;
  }
  return filled;
}
