/** Turn a transcript into a shareable Markdown document; tool output stays in the app. */

import { stripContext } from "./transcript.js";

export function transcriptToMarkdown(messages) {
  const parts = [];
  for (const message of messages ?? []) {
    if (message.role === "user") {
      const { text, images } = userText(message.content);
      if (text.trim() && !text.trim().startsWith("[harness]")) {
        parts.push(`## User\n\n${text.trim()}`);
      }
      if (images > 0) parts.push(`*(${images} image${images === 1 ? "" : "s"} attached)*`);
      continue;
    }
    if (message.role === "assistant") {
      if ((message.reasoning ?? "").trim()) {
        parts.push(`**Thinking**\n\n${message.reasoning.trim()}`);
      }
      const calls = message.toolCalls ?? [];
      if (calls.length) {
        parts.push(calls.map((call) => `- \`${call.name}\` \`${commandOf(call)}\``).join("\n"));
      }
      if ((message.content ?? "").trim()) {
        parts.push(`## Assistant\n\n${message.content.trim()}`);
      }
    }
  }
  return `${parts.join("\n\n")}\n`;
}

function userText(content) {
  if (typeof content === "string") return { text: stripContext(content), images: 0 };
  const parts = Array.isArray(content) ? content : [];
  const text = parts
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n");
  const images = parts.filter((part) => part.type === "image" && part.data).length;
  return { text: stripContext(text), images };
}

function commandOf(call) {
  try {
    const args = JSON.parse(call.arguments || "{}");
    return typeof args.command === "string" ? args.command : (call.arguments ?? "");
  } catch {
    return call.arguments ?? "";
  }
}
