import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { VERSION } from "../src/version.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");

function read(relative: string): string {
  return readFileSync(join(ROOT, relative), "utf8");
}

describe("version", () => {
  test("is the same in every file that carries it", () => {
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    for (const file of [
      "package.json",
      "packages/core/package.json",
      "packages/cli/package.json",
      "packages/mcp/package.json",
      "apps/desktop/package.json",
      "apps/desktop/src-tauri/tauri.conf.json",
    ]) {
      expect(JSON.parse(read(file)).version).toBe(VERSION);
    }
    expect(read("apps/desktop/src-tauri/Cargo.toml")).toMatch(new RegExp(`^version = "${VERSION}"$`, "m"));
    expect(read("apps/desktop/sidecar/server.ts")).toContain(`const VERSION = "${VERSION}"`);
  });
});
