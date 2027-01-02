import type { Message } from "./types.ts";

export interface ToolCallRepair {
  /** Results added for calls the transcript never answered (an interrupted turn). */
  filled: number;
  /** Results removed: a call the transcript no longer has, or a repeat of one it already has. */
  dropped: number;
}

/**
 * Every tool call needs a result before the transcript can be sent: OpenAI wants a `tool`
 * message per `tool_call_id`, Anthropic a `tool_result` per `tool_use`. An interrupted turn or
 * a hand edit through bash can leave calls unanswered, and a truncated edit can leave a result
 * whose call is gone; providers reject both, so fill the gaps and drop the strays in place.
 */
export function repairToolCalls(messages: Message[], placeholder: string): ToolCallRepair {
  let filled = 0;
  let dropped = 0;
  let index = 0;
  while (index < messages.length) {
    const message = messages[index]!;
    if (message.role === "tool") {
      // A result answering nothing: no model API accepts a lone tool message.
      messages.splice(index, 1);
      dropped += 1;
      continue;
    }
    if (message.role !== "assistant" || !message.toolCalls?.length) {
      index += 1;
      continue;
    }
    const callIds = new Set(message.toolCalls.map((call) => call.id));
    const answered = new Set<string>();
    let end = index + 1;
    // Only the run of tool messages directly after the call answers it; anything else is missing.
    while (end < messages.length) {
      const next = messages[end]!;
      if (next.role !== "tool") break;
      if (!callIds.has(next.toolCallId) || answered.has(next.toolCallId)) {
        messages.splice(end, 1);
        dropped += 1;
        continue;
      }
      answered.add(next.toolCallId);
      end += 1;
    }
    const missing = message.toolCalls.filter((call) => !answered.has(call.id));
    if (missing.length) {
      messages.splice(
        end,
        0,
        ...missing.map((call) => ({ role: "tool" as const, toolCallId: call.id, content: placeholder })),
      );
      filled += missing.length;
      end += missing.length;
    }
    index = end;
  }
  return { filled, dropped };
}
