import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { findBash, resolveShell, runBash } from "../src/tools/bash.ts";
import { invalidArguments } from "../src/tools/index.ts";
import { tempWorkdir } from "./helpers.ts";

function workspace(): string {
  const { cwd } = tempWorkdir();
  mkdirSync(cwd, { recursive: true });
  return cwd;
}

describe("bash tool", () => {
  test("runs a command in the working directory and returns its output", async () => {
    const cwd = workspace();
    writeFileSync(join(cwd, "marker.txt"), "x");
    const result = await runBash({ command: "ls marker.txt", cwd, timeoutMs: 30_000, shell: null });
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("marker.txt");
    expect(result.timedOut).toBe(false);
  });

  test("reports non-zero exit codes and stderr", async () => {
    const cwd = workspace();
    const result = await runBash({ command: "echo oops 1>&2; exit 7", cwd, timeoutMs: 30_000, shell: null });
    expect(result.exitCode).toBe(7);
    expect(result.output).toContain("oops");
  });

  test("streams output chunks", async () => {
    const cwd = workspace();
    const chunks: string[] = [];
    await runBash({
      command: "echo first; echo second",
      cwd,
      timeoutMs: 30_000,
      shell: null,
      onOutput: (chunk) => chunks.push(chunk),
    });
    expect(chunks.join("")).toContain("first");
    expect(chunks.join("")).toContain("second");
  });

  test("kills a command after the timeout", async () => {
    const cwd = workspace();
    const result = await runBash({ command: "sleep 10", cwd, timeoutMs: 600, shell: null });
    expect(result.timedOut).toBe(true);
    expect(result.durationMs).toBeLessThan(8000);
  }, 15_000);

  test("rejects when aborted", async () => {
    const cwd = workspace();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    await expect(
      runBash({ command: "sleep 10", cwd, timeoutMs: 30_000, shell: null, signal: controller.signal }),
    ).rejects.toThrow(/abort/i);
  }, 15_000);

  test("a timed-out command takes its background children down with it", async () => {
    const cwd = workspace();
    // The subshell backgrounds a delayed write; killing only the shell would let it fire later.
    const result = await runBash({
      command: "(sleep 2; echo late > survivor.txt) & sleep 20",
      cwd,
      timeoutMs: 600,
      shell: null,
    });
    expect(result.timedOut).toBe(true);
    await Bun.sleep(3000);
    expect(existsSync(join(cwd, "survivor.txt"))).toBe(false);
  }, 15_000);

  test("settles on abort even when a backgrounded orphan holds the pipes open", async () => {
    const cwd = workspace();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const started = Date.now();
    // The subshell exits at once, orphaning its background job; that job keeps stdout open for 8s.
    await expect(
      runBash({ command: "(sleep 8 &) ; sleep 30", cwd, timeoutMs: 30_000, shell: null, signal: controller.signal }),
    ).rejects.toThrow(/abort/i);
    expect(Date.now() - started).toBeLessThan(4000);
  }, 15_000);

  test("names the shell it will use", () => {
    const shell = resolveShell(null);
    expect(shell.label.length).toBeGreaterThan(0);
    if (process.platform === "win32" && findBash()) expect(shell.label).toContain("bash");
  });

  test("blames the missing working directory, not the shell, when the cwd is gone", async () => {
    const cwd = join(workspace(), "removed");
    await expect(runBash({ command: "echo hi", cwd, timeoutMs: 30_000, shell: null })).rejects.toThrow(
      /working directory does not exist/,
    );
  });
});

describe("tool argument validation", () => {
  test("requires a command string", () => {
    expect(invalidArguments("bash", {})).toContain('missing or invalid "command"');
    expect(invalidArguments("bash", { command: "   " })).toContain("missing");
    expect(invalidArguments("bash", { command: "ls", timeout_s: -2 })).toContain("timeout_s");
    expect(invalidArguments("bash", { command: "ls", timeout_s: 5 })).toBeNull();
    expect(invalidArguments("bash", [])).toContain("JSON object");
    expect(invalidArguments("other", {})).toContain("unknown tool");
  });

  test("speaks Chinese when the prompt does", () => {
    expect(invalidArguments("bash", {}, "zh")).toContain('缺少或无效的参数 "command"');
    expect(invalidArguments("bash", [], "zh")).toContain("JSON 对象");
    expect(invalidArguments("other", {}, "zh")).toContain("未知工具");
  });
});
