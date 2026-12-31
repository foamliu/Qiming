import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { buildContextBlock, buildSystemPrompt, instructionFiles } from "../src/prompt.ts";
import { tempWorkdir } from "./helpers.ts";

const IMAGE_PART = '{"type":"image","mediaType":"image/png","data":"<base64>"}';

describe("system prompt", () => {
  test("is English by default and stays small", () => {
    const prompt = buildSystemPrompt("/tmp/session/transcript.json");
    expect(prompt).toContain("Tool: bash.");
    expect(prompt).toContain("/tmp/session/transcript.json");
    expect(prompt).toContain("Nothing else is decided for you");
    expect(prompt).toContain("We do not restrict how you complete the task");
    expect(prompt).toContain("delivering your best performance");
    expect(prompt).toContain("Good context management should reduce overhead");
    expect(prompt).toContain("do not call a tool — reply directly");
    // 数百 token，不是策略手册。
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

  test("speaks Chinese when asked, and stays as small as the English one", () => {
    const prompt = buildSystemPrompt("/tmp/session/transcript.json", "zh");
    expect(prompt).toContain("工具：bash。");
    expect(prompt).toContain("除此之外不替你决定任何事");
    expect(prompt).toContain("我们不限制你完成任务的方式");
    expect(prompt).toContain("拿出最好的表现");
    expect(prompt).toContain("好的上下文管理应当降低开销");
    expect(prompt).toContain("不要调用工具，直接回复");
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
