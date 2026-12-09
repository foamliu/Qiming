import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { buildContextBlock, buildSystemPrompt, instructionFiles } from "../src/prompt.ts";
import { tempWorkdir } from "./helpers.ts";

const IMAGE_PART = '{"type":"image","mediaType":"image/png","data":"<base64>"}';

describe("system prompt", () => {
  test("stays small and keeps Freehand's framing", () => {
    const prompt = buildSystemPrompt("/tmp/session/transcript.json");
    expect(prompt).toContain("Tool: bash.");
    expect(prompt).toContain("/tmp/session/transcript.json");
    expect(prompt).toContain("Nothing else is decided for you");
    expect(prompt).toContain("We do not restrict how you complete the task");
    expect(prompt).toContain("giving it your best effort");
    expect(prompt).toContain("Good context management should reduce overhead");
    expect(prompt).toContain("reply without calling a tool");
    // A few hundred tokens, not a policy manual.
    expect(prompt.length).toBeLessThan(2200);
  });

  test("matches PROMPT.md, the auditable template", () => {
    const template = readFileSync(join(import.meta.dir, "..", "PROMPT.md"), "utf8").replaceAll("\r\n", "\n");
    const expected = template
      .replaceAll("{transcript_path}", "/tmp/session/transcript.json")
      .replaceAll("{image_part}", IMAGE_PART)
      .trimEnd();
    expect(buildSystemPrompt("/tmp/session/transcript.json").trimEnd()).toBe(expected);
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
