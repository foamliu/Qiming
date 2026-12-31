import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

/**
 * Build the Python wheel: one self-contained executable (Bun's runtime, OpenTUI's native library and
 * the tree-sitter grammars all embedded) plus the launcher that execs it, so `pip install qiming-agent`
 * needs nothing else.
 *
 *   bun run build:pypi        # the wheel for this machine
 *   bun run build:pypi --keep # only stage the tree under dist/pypi/
 *   bun run build:pypi --musl # Linux only: build with the musl target instead of glibc
 *
 * The executable is compiled for this platform, so a wheel for another platform is built on that
 * platform (a CI matrix, the way OpenCode ships `opencode-<os>-<arch>` packages).
 */
const root = join(import.meta.dir, "..");
const stageRoot = join(root, "dist", "pypi");
const outDir = join(root, "dist", "pypi-dist");

/** Host platform -> Bun compile target and wheel platform tag. */
const TARGETS: Record<string, { bun: string; wheel: string }> = {
  "win32-x64": { bun: "bun-windows-x64", wheel: "win_amd64" },
  "win32-arm64": { bun: "bun-windows-arm64", wheel: "win_arm64" },
  "linux-x64": { bun: "bun-linux-x64", wheel: "manylinux_2_17_x86_64" },
  "linux-arm64": { bun: "bun-linux-arm64", wheel: "manylinux_2_17_aarch64" },
  "darwin-x64": { bun: "bun-darwin-x64", wheel: "macosx_10_9_x86_64" },
  "darwin-arm64": { bun: "bun-darwin-arm64", wheel: "macosx_11_0_arm64" },
};

const args = process.argv.slice(2);
const keepOnly = args.includes("--keep");
const musl = args.includes("--musl");

function hostPlatform(): string {
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  if (process.platform === "win32") return `win32-${arch}`;
  if (process.platform === "darwin") return `darwin-${arch}`;
  return `linux-${arch}`;
}

export function version(): string {
  const text = readFileSync(join(root, "packages/cli/src/version.ts"), "utf8");
  const match = /VERSION = "([^"]+)"/.exec(text);
  if (!match) throw new Error("cannot read the version from packages/cli/src/version.ts");
  return match[1]!;
}

interface Target {
  bun: string;
  wheel: string;
  executable: string;
  mcpExecutable: string;
}

function target(): Target {
  const platform = hostPlatform();
  const found = TARGETS[platform];
  if (!found) throw new Error(`no wheel target for ${platform}`);
  const linux = platform.startsWith("linux-");
  const bun = musl && linux ? `${found.bun}-musl` : found.bun;
  const muslWheel = `musllinux_1_2_${platform.endsWith("arm64") ? "aarch64" : "x86_64"}`;
  const wheel = musl && linux ? muslWheel : found.wheel;
  const suffix = process.platform === "win32" ? ".exe" : "";
  return { bun, wheel, executable: `qiming${suffix}`, mcpExecutable: `qiming-mcp${suffix}` };
}

function compile(source: string, outfile: string, bunTarget: string): void {
  const result = Bun.spawnSync(
    [process.execPath, "build", "--compile", source, "--target", bunTarget, "--outfile", outfile],
    { cwd: root, stdout: "inherit", stderr: "inherit" },
  );
  if (result.exitCode !== 0) throw new Error(`bun build --compile exited with ${result.exitCode}`);
}

/** Lay out the package tree: the launcher and the compiled executables. */
export function assemble(build: Target): string {
  const stage = join(stageRoot, build.bun);
  rmSync(stage, { recursive: true, force: true });
  const pack = join(stage, "qiming_agent");
  mkdirSync(join(pack, "bin"), { recursive: true });
  cpSync(join(root, "packaging/qiming_agent/__init__.py"), join(pack, "__init__.py"));
  compile(join(root, "packages/cli/src/index.ts"), join(pack, "bin", build.executable), build.bun);
  // The MCP bridge ships beside qiming so the bash tool can call `qiming-mcp` from a wheel install.
  compile(join(root, "packages/mcp/src/index.ts"), join(pack, "bin", build.mcpExecutable), build.bun);
  return stage;
}

function python(): string {
  return process.env.PYTHON?.trim() || "python";
}

function buildWheel(build: Target, stage: string): void {
  const result = Bun.spawnSync(
    [
      python(),
      join(root, "packaging/make_wheel.py"),
      "--stage",
      stage,
      "--out",
      outDir,
      "--version",
      version(),
      "--plat",
      build.wheel,
      "--readme",
      join(root, "README.md"),
      "--license",
      join(root, "LICENSE"),
    ],
    { cwd: root, stdout: "inherit", stderr: "inherit" },
  );
  if (result.exitCode !== 0) throw new Error(`make_wheel.py exited with ${result.exitCode}`);
}

function main(): number {
  const build = target();
  const stage = assemble(build);
  if (keepOnly) {
    console.log(`staged ${stage}`);
    return 0;
  }
  buildWheel(build, stage);
  console.log(`\nartifacts in ${outDir}`);
  console.log(`publish with: python -m twine upload ${outDir}/*`);
  return 0;
}

if (import.meta.main) {
  try {
    process.exitCode = main();
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 1;
  }
}

