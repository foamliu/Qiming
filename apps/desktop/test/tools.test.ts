import { describe, expect, test } from "bun:test";

// @ts-expect-error - the webview is plain JavaScript with no build step, so it ships no types.
import * as tools from "../webview/tools.js";

describe("tool rows", () => {
  test("formats short and long durations", () => {
    expect(tools.formatToolDuration(450)).toBe("450ms");
    expect(tools.formatToolDuration(1200)).toBe("1.2s");
    expect(tools.formatToolDuration(null)).toBe("");
  });

  test("labels the outcome and, when measured live, its duration", () => {
    expect(tools.toolMetaLabel(0, null)).toBe("Exit 0");
    expect(tools.toolMetaLabel(2, 1500)).toBe("Exit 2 · 1.5s");
    expect(tools.toolMetaLabel(null, 300)).toBe("No exit code · 300ms");
  });

  test("summarises a run while it is running and after it finishes", () => {
    expect(tools.workSummaryLabel({ count: 1, running: true })).toBe("Working… · 1 tool call");
    expect(tools.workSummaryLabel({ count: 3, running: true })).toBe("Working… · 3 tool calls");
    expect(tools.workSummaryLabel({ count: 3, durationMs: 2000, running: true })).toBe(
      "Working for 2s · 3 tool calls",
    );
    expect(tools.workSummaryLabel({ count: 3, durationMs: 12000 })).toBe(
      "Worked for 12s and made 3 tool calls",
    );
    expect(tools.workSummaryLabel({ count: 14, durationMs: 252000 })).toBe(
      "Worked for 4m 12s and made 14 tool calls",
    );
    // Replayed history has no measured duration: just the count.
    expect(tools.workSummaryLabel({ count: 2 })).toBe("Made 2 tool calls");
    expect(tools.workSummaryLabel({ count: 0 })).toBe("Worked");
  });

  test("formats work durations the way Cline does", () => {
    expect(tools.formatWorkDuration(300)).toBe("1s");
    expect(tools.formatWorkDuration(252000)).toBe("4m 12s");
    expect(tools.formatWorkDuration(3600000 + 180000)).toBe("1h 3m");
  });

  test("classifies shell commands into human labels and icons", () => {
    expect(tools.classifyTool("bash", "git status --short")).toEqual({ label: "Git", icon: "git-branch" });
    expect(tools.classifyTool("bash", "bun test packages")).toEqual({ label: "Test", icon: "flask" });
    expect(tools.classifyTool("bash", "npm install")).toEqual({ label: "Install", icon: "package" });
    expect(tools.classifyTool("bash", "bun run build")).toEqual({ label: "Run", icon: "terminal" });
    expect(tools.classifyTool("bash", "rg foo src")).toEqual({ label: "Search", icon: "search" });
    expect(tools.classifyTool("bash", "cat README.md")).toEqual({ label: "Read", icon: "file-text" });
    expect(tools.classifyTool("bash", "tsc --noEmit")).toEqual({ label: "Check", icon: "check" });
    expect(tools.classifyTool("bash", "echo hi")).toEqual({ label: "Run", icon: "terminal" });
    expect(tools.classifyTool("other_tool", "x")).toEqual({ label: "other_tool", icon: "wrench" });
  });
});
