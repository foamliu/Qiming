import { DEFAULT_PROMPT_LANG, type PromptLang } from "../prompt.ts";
import { harnessText } from "../text.ts";
import type { ToolSpec } from "../types.ts";

/** The one tool. Its description names the account commands run as, like Freehand's bash. */
export function bashToolSpec(lang: PromptLang = DEFAULT_PROMPT_LANG): ToolSpec {
  const text = harnessText(lang);
  return {
    name: "bash",
    description: text.bashDescription,
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: text.commandParam },
        timeout_s: { type: "integer", description: text.timeoutParam },
      },
      required: ["command"],
      additionalProperties: false,
    },
  };
}

export function toolSpecs(lang: PromptLang = DEFAULT_PROMPT_LANG): ToolSpec[] {
  return [bashToolSpec(lang)];
}

/** Validate a streamed tool call before executing it. Returns the reason it cannot run, or null. */
export function invalidArguments(
  name: string,
  args: unknown,
  lang: PromptLang = DEFAULT_PROMPT_LANG,
): string | null {
  const text = harnessText(lang);
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return text.invalidObject(name);
  }
  const record = args as Record<string, unknown>;
  if (name === "bash") {
    if (typeof record.command !== "string" || !record.command.trim()) {
      return text.missingCommand(JSON.stringify(record).slice(0, 500));
    }
    const timeout = record.timeout_s;
    if (timeout !== undefined && timeout !== null) {
      const n = typeof timeout === "string" ? Number(timeout) : timeout;
      if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) {
        return text.badTimeout;
      }
    }
    return null;
  }
  return text.unknownTool(name);
}
