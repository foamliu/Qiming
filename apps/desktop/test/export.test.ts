import { describe, expect, test } from "bun:test";

// @ts-expect-error - the webview is plain JavaScript with no build step, so it ships no types.
import { transcriptToMarkdown } from "../webview/export.js";

describe("markdown export", () => {
  test("keeps user and assistant turns, thinking and tool call lines", () => {
    const markdown = transcriptToMarkdown([
      { role: "user", content: "<context>cwd: /tmp</context>\n\nfix the tests" },
      {
        role: "assistant",
        content: "",
        reasoning: "Look at the failure first.",
        toolCalls: [{ name: "bash", arguments: '{"command":"bun test"}' }],
      },
      { role: "tool", content: "1 test failed" },
      { role: "user", content: "[harness] turn 1 | context 1k tokens" },
      { role: "assistant", content: "Fixed." },
    ]);
    expect(markdown).toContain("## User\n\nfix the tests");
    expect(markdown).not.toContain("<context>");
    expect(markdown).not.toContain("[harness]");
    expect(markdown).toContain("**Thinking**\n\nLook at the failure first.");
    expect(markdown).toContain("- `bash` `bun test`");
    expect(markdown).toContain("## Assistant\n\nFixed.");
  });

  test("notes attached images instead of inlining base64", () => {
    const markdown = transcriptToMarkdown([
      {
        role: "user",
        content: [
          { type: "text", text: "what is this?" },
          { type: "image", mediaType: "image/png", data: "iVBORw0KGgo=" },
        ],
      },
    ]);
    expect(markdown).toContain("what is this?");
    expect(markdown).toContain("*(1 image attached)*");
    expect(markdown).not.toContain("iVBORw0KGgo=");
  });
});
