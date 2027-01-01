import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

import { TARGETS, platformManifest, stagedManifest, version } from "../../../scripts/build-npm.ts";

const PACKAGE_ROOT = join(import.meta.dir, "..");

describe("published qiming package", () => {
  test("installs the two commands as launchers that spawn a prebuilt binary", () => {
    const manifest = stagedManifest("1.2.3");
    expect(manifest.name).toBe("qiming");
    expect(manifest.version).toBe("1.2.3");
    expect(manifest.bin).toEqual({ qiming: "bin/qiming.js", "qiming-mcp": "bin/qiming-mcp.js" });
    expect(manifest.files).toContain("bin/launch.js");
    for (const launcher of ["qiming.js", "qiming-mcp.js"]) {
      expect(existsSync(join(PACKAGE_ROOT, "bin", launcher))).toBe(true);
    }
  });

  test("ships no code that needs a runtime on the host", () => {
    // A JavaScript bundle would need node:ffi (Node 26.4+) to load the renderer; a binary embeds Bun.
    const manifest = stagedManifest("1.2.3");
    expect(manifest.dependencies).toBeUndefined();
    expect(manifest.optionalDependencies).toEqual(
      Object.fromEntries(TARGETS.map((target) => [`qiming-${target.key}`, "1.2.3"])),
    );
    expect(manifest.engines).toEqual({ node: ">=18" });
  });

  test("asks for one binary package per supported platform", () => {
    const manifest = stagedManifest("1.2.3");
    const names = Object.keys(manifest.optionalDependencies as Record<string, string>);
    expect(names).toEqual(TARGETS.map((target) => `qiming-${target.key}`));
    expect(TARGETS.map((target) => target.key)).toEqual([
      "win32-x64",
      "win32-arm64",
      "darwin-x64",
      "darwin-arm64",
      "linux-x64",
      "linux-arm64",
    ]);
  });

  test("takes its version from version.ts", () => {
    expect(version()).toMatch(/^\d+\.\d+\.\d+$/);
    expect(stagedManifest("1.2.3").version).toBe("1.2.3");
  });
});

describe("platform binary packages", () => {
  test("carry the os and cpu npm has to match", () => {
    const manifest = platformManifest({ key: "win32-x64", bun: "bun-windows-x64" }, "1.2.3");
    expect(manifest.name).toBe("qiming-win32-x64");
    expect(manifest.version).toBe("1.2.3");
    expect(manifest.os).toEqual(["win32"]);
    expect(manifest.cpu).toEqual(["x64"]);
    expect(manifest.files).toEqual(["bin"]);
    // A payload, not a command: only the launcher package declares bin entries.
    expect(manifest.bin).toBeUndefined();
  });
});

describe("launcher", () => {
  const load = createRequire(import.meta.url);
  const { binaryPath, SUPPORTED } = load("../bin/launch.js") as {
    binaryPath: (name: string, platform?: string, arch?: string) => string | null;
    SUPPORTED: string[];
  };

  test("covers exactly the targets the build script publishes", () => {
    expect([...SUPPORTED].sort()).toEqual(TARGETS.map((target) => target.key).sort());
  });

  test("reports a gap instead of guessing when a platform package is missing", () => {
    expect(binaryPath("qiming", "sunos", "sparc")).toBeNull();
    expect(binaryPath("qiming", "win32", "x64")).toBeNull();
  });
});
