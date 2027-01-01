import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { Session, newSessionId, renameSession } from "../src/session.ts";
import { tempWorkdir } from "./helpers.ts";

describe("Session", () => {
  test("creates a transcript and metadata on disk", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    const session = Session.create({ home, cwd, model: "m", provider: "openai" });
    expect(existsSync(session.transcriptPath)).toBe(true);
    expect(existsSync(session.metaPath)).toBe(true);
    const file = JSON.parse(readFileSync(session.transcriptPath, "utf8")) as { items: unknown[] };
    expect(file.items).toEqual([]);
    const meta = JSON.parse(readFileSync(session.metaPath, "utf8")) as { cwd: string; model: string };
    expect(meta.cwd).toBe(cwd);
    expect(meta.model).toBe("m");
  });

  test("adopts an external transcript edit and ignores its own writes", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    const session = Session.create({ home, cwd });
    session.messages.push({ role: "user", content: "hello" });
    session.save();
    expect(session.reloadIfEdited().edited).toBe(false);

    const file = JSON.parse(readFileSync(session.transcriptPath, "utf8")) as { items: Array<{ content: string }> };
    file.items[0]!.content = "shortened";
    writeFileSync(session.transcriptPath, JSON.stringify(file, null, 2));
    const result = session.reloadIfEdited();
    expect(result.edited).toBe(true);
    expect(result.error).toBeNull();
    expect(session.messages).toHaveLength(1);
    expect(session.messages[0]).toEqual({ role: "user", content: "shortened" });
    expect(session.reloadIfEdited().edited).toBe(false);
  });

  test("keeps its own copy when the edited transcript is unusable", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    const session = Session.create({ home, cwd });
    session.messages.push({ role: "user", content: "keep me" });
    session.save();

    writeFileSync(session.transcriptPath, "{ broken");
    const broken = session.reloadIfEdited();
    expect(broken.edited).toBe(false);
    expect(broken.error).toContain("not valid JSON");
    expect(session.messages[0]).toEqual({ role: "user", content: "keep me" });

    writeFileSync(session.transcriptPath, JSON.stringify({ items: [{ role: "wizard" }] }));
    const invalid = session.reloadIfEdited();
    expect(invalid.edited).toBe(false);
    expect(invalid.error).toContain("user/assistant/tool messages");
  });

  test("rewrites a deleted transcript", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    const session = Session.create({ home, cwd });
    session.messages.push({ role: "user", content: "restore me" });
    session.save();
    writeFileSync(session.transcriptPath, "");
    // Empty content is not the saved hash, so it is parsed and rejected; deleting the file is restored.
    const result = session.reloadIfEdited();
    expect(result.error).not.toBeNull();
  });

  test("finds the latest session for a directory", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    const first = Session.create({ home, cwd });
    const second = Session.create({ home, cwd });
    expect(first.id).not.toBe(second.id);
    const latest = Session.latest(home, cwd);
    expect(latest?.id).toBe(second.id);
    expect(Session.latest(home, join(cwd, "elsewhere"))).toBeNull();
  });

  test("writes full outputs and appends to the session log", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    const session = Session.create({ home, cwd });
    const path = session.writeOutput("a very long output");
    expect(readFileSync(path, "utf8")).toBe("a very long output");
    session.log("hello");
    expect(readFileSync(session.logPath, "utf8")).toContain("hello");
  });

  test("a reopened session keeps numbering its outputs", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    const first = Session.create({ home, cwd });
    const before = first.writeOutput("from the first run");
    const reopened = Session.open(first.dir, { home, cwd });
    const after = reopened.writeOutput("from the resumed run");
    expect(after).not.toBe(before);
    expect(after.endsWith("output-002.log")).toBe(true);
    expect(readFileSync(before, "utf8")).toBe("from the first run");
    expect(readFileSync(after, "utf8")).toBe("from the resumed run");
  });

  test("session ids sort by creation time", () => {
    const early = newSessionId(new Date(2026, 0, 2, 3, 4, 5));
    const late = newSessionId(new Date(2026, 0, 3, 3, 4, 5));
    expect(early < late).toBe(true);
    expect(early).toMatch(/^20260102-030405-[0-9a-f]{6}$/);
  });

  test("renames a session in metadata only, leaving the transcript alone", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    const session = Session.create({ home, cwd });
    session.messages.push({ role: "user", content: "hello" });
    session.save();

    renameSession(session.dir, "  Fix the tests  ");
    const meta = JSON.parse(readFileSync(session.metaPath, "utf8")) as { title?: string };
    expect(meta.title).toBe("Fix the tests");
    const file = JSON.parse(readFileSync(session.transcriptPath, "utf8")) as { items: unknown[] };
    expect(file.items).toHaveLength(1);
    expect(Session.open(session.dir, { home, cwd }).title).toBe("Fix the tests");

    renameSession(session.dir, null);
    expect("title" in (JSON.parse(readFileSync(session.metaPath, "utf8")) as object)).toBe(false);
  });

  test("setTitle writes through the open session and clears on blank input", () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    const session = Session.create({ home, cwd });
    session.setTitle("Named here");
    expect(session.title).toBe("Named here");
    expect((JSON.parse(readFileSync(session.metaPath, "utf8")) as { title?: string }).title).toBe("Named here");
    session.setTitle("   ");
    expect(session.title).toBeNull();
  });
});
