import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

import { asNodeShebang } from "../../../scripts/build-npm.ts";

const CLI_PACKAGE = join(import.meta.dir, "..", "package.json");

function cliManifest(): Record<string, unknown> {
  return JSON.parse(readFileSync(CLI_PACKAGE, "utf8"));
}

describe("npm package manifest", () => {
  test("publishes as `qiming` and installs the `qiming` and `qiming-mcp` commands", () => {
    const manifest = cliManifest();
    expect(manifest.name).toBe("qiming");
    expect(manifest.private).toBeUndefined();
    expect(manifest.bin).toEqual({ qiming: "dist/index.js", "qiming-mcp": "dist/mcp.js" });
  });

  test("depends on @opentui/core and web-tree-sitter instead of bundling them", () => {
    // The renderer loads its platform package and the grammars at run time, so they must stay deps.
    const manifest = cliManifest();
    const dependencies = manifest.dependencies as Record<string, string>;
    expect(dependencies["@opentui/core"]).toBeDefined();
    expect(dependencies["web-tree-sitter"]).toBeDefined();
    const scripts = manifest.scripts as Record<string, string>;
    expect(scripts.build).toContain("--external @opentui/core");
    expect(scripts.build).toContain("--external web-tree-sitter");
  });

  test("keeps the bundled core a dev-only workspace link", () => {
    // It is bundled into dist/index.js, so it must not be a runtime dependency.
    const manifest = cliManifest();
    const devDependencies = manifest.devDependencies as Record<string, string>;
    expect(devDependencies["@qiming/core"]).toBe("workspace:*");
  });

  test("ships both bundles", () => {
    expect(cliManifest().files).toEqual(["dist/index.js", "dist/mcp.js"]);
  });
});

describe("npm package shebang", () => {
  test("runs on Node, not Bun", () => {
    expect(asNodeShebang("#!/usr/bin/env bun\nconsole.log(1)\n")).toBe("#!/usr/bin/env node\nconsole.log(1)\n");
    // A file without a shebang gets one, so the staged bundle is always executable the same way.
    expect(asNodeShebang("console.log(1)\n")).toBe("#!/usr/bin/env node\nconsole.log(1)\n");
  });
});
