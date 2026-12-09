import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";

import { buildContextBlock, buildSystemPrompt, instructionFiles } from "../src/prompt.ts";
import { tempWorkdir } from "./helpers.ts";

describe("system prompt", () => {
  test("stays small and names the transcript and the one tool", () => {
    const prompt = buildSystemPrompt("/tmp/session/transcript.json");
    expect(prompt).toContain("Tool: bash");
    expect(prompt).toContain("/tmp/session/transcript.json");
    expect(prompt).toContain("reply without calling a tool");
    // A few hundred tokens, not a policy manual.
    expect(prompt.length).toBeLessThan(2200);
  });
});

describe("context block", () => {
  test("includes the environment and project instructions", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    writeFileSync(`${cwd}/AGENTS.md`, "Rule: run the tests.");
    const block = buildContextBlock({
      cwd,
      home,
      shell: "bash (/usr/bin/bash)",
      transcriptPath: `${home}/sessions/x/transcript.json`,
      today: "2026-12-09",
    });
    expect(block.startsWith("<context>")).toBe(true);
    expect(block).toContain(`cwd: ${cwd}`);
    expect(block).toContain("date: 2026-12-09");
    expect(block).toContain("shell: bash (/usr/bin/bash)");
    expect(block).toContain('project_instructions path="');
    expect(block).toContain("Rule: run the tests.");
    expect(block).toContain("</context>");
  });

  test("adds nothing for files that do not exist", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    expect(instructionFiles(cwd, home)).toEqual([]);
    const block = buildContextBlock({ cwd, home, shell: "bash", transcriptPath: "t" });
    expect(block).not.toContain("instructions");
  });
});
