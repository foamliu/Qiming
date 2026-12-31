import { describe, expect, test } from "bun:test";

// @ts-expect-error - the webview is plain JavaScript with no build step, so it ships no types.
import { stripContext, toolExitCode } from "../webview/transcript.js";

describe("transcript helpers", () => {
  test("reads the exit code from English and Chinese tool notes", () => {
    expect(toolExitCode("ok\n[exit code 0, 0.1s]")).toBe(0);
    expect(toolExitCode("boom\n[exit code 3, 0.2s]")).toBe(3);
    expect(toolExitCode("ok\n[退出码 0, 0.1s]")).toBe(0);
    expect(toolExitCode("失败\n[退出码 127, 0.2s]")).toBe(127);
  });

  test("reports no code for a timeout or a command that never ran", () => {
    expect(toolExitCode("still running\n[killed after a 30s timeout]")).toBeNull();
    expect(toolExitCode("还在运行\n[超时 30s 后被终止]")).toBeNull();
    expect(toolExitCode("x\n[exit code none, 0.0s]")).toBeNull();
  });

  test("a result without any note counts as success", () => {
    expect(toolExitCode("file.txt")).toBe(0);
    expect(toolExitCode("")).toBe(0);
  });

  test("strips the context block from the first user message", () => {
    const message = "<context>cwd: /tmp\nshell: bash</context>\n\nfix the tests";
    expect(stripContext(message)).toBe("fix the tests");
    expect(stripContext("plain text")).toBe("plain text");
  });
});
