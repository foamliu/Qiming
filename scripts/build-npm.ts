import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { $ } from "bun";

/**
 * Build the npm distribution: the `qiming` package plus one prebuilt binary package per platform.
 *
 *   bun run build:npm                    # this platform + the launcher package
 *   bun run build:npm -- --all           # every platform (each needs its own @opentui package installed)
 *   bun run build:npm -- --launcher-only # just the `qiming` package, no binaries
 *
 * `qiming` ships no JavaScript beyond a launcher: `npm install -g qiming` pulls the matching
 * `qiming-<os>-<arch>` package, whose binary embeds Bun, OpenTUI's native library and the
 * tree-sitter assets. That is the same shape opencode and cline ship, and it is why the install
 * works on any Node version — a package that only copies JavaScript needs `node:ffi` (Node 26.4+)
 * to load the renderer at run time.
 */
const root = join(import.meta.dir, "..");
const staging = join(root, "dist", "npm");
const platforms = join(root, "dist", "npm-platforms");

export interface Target {
  /** `<os>-<arch>`: the package suffix and the `os`/`cpu` fields. */
  key: string;
  /** The `bun build --compile` target for it. */
  bun: string;
}

// win32-arm64 is not here: npm's spam filter rejects the name `qiming-win32-arm64` (403), and
// Windows on ARM is rare enough to wait for that to clear. The launcher reports the gap by name.
export const TARGETS: Target[] = [
  { key: "win32-x64", bun: "bun-windows-x64" },
  { key: "darwin-x64", bun: "bun-darwin-x64" },
  { key: "darwin-arm64", bun: "bun-darwin-arm64" },
  { key: "linux-x64", bun: "bun-linux-x64" },
  { key: "linux-arm64", bun: "bun-linux-arm64" },
];

const BINARIES = [
  { source: "packages/cli/src/index.ts", name: "qiming" },
  { source: "packages/mcp/src/index.ts", name: "qiming-mcp" },
];

const LAUNCHERS = ["bin/launch.js", "bin/qiming.js", "bin/qiming-mcp.js"];

export function version(): string {
  const text = readFileSync(join(root, "packages/cli/src/version.ts"), "utf8");
  const match = /VERSION = "([^"]+)"/.exec(text);
  if (!match) throw new Error("cannot read the version from packages/cli/src/version.ts");
  return match[1]!;
}

export function hostTarget(): Target {
  const key = `${process.platform}-${process.arch}`;
  const target = TARGETS.find((item) => item.key === key);
  if (!target) throw new Error(`no prebuilt target for ${key}; add it to TARGETS in scripts/build-npm.ts`);
  return target;
}

/** The manifest of one `qiming-<os>-<arch>` package: a payload, not a command. */
export function platformManifest(target: Target, packageVersion: string): Record<string, unknown> {
  const [os, cpu] = target.key.split("-");
  return {
    name: `qiming-${target.key}`,
    version: packageVersion,
    description: `Prebuilt qiming binaries for ${target.key}`,
    license: "MIT",
    os: [os],
    cpu: [cpu],
    files: ["bin"],
  };
}

/** The manifest of the published `qiming` package: launchers plus one binary per platform. */
export function stagedManifest(packageVersion: string): Record<string, unknown> {
  const source = JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf8")) as {
    description?: string;
    license?: string;
  };
  return {
    name: "qiming",
    version: packageVersion,
    description: source.description,
    license: source.license ?? "MIT",
    // Node only runs the launcher; the binary brings its own runtime, so no Node 26.4 gate.
    engines: { node: ">=18" },
    bin: { qiming: "bin/qiming.js", "qiming-mcp": "bin/qiming-mcp.js" },
    files: LAUNCHERS,
    optionalDependencies: Object.fromEntries(TARGETS.map((target) => [`qiming-${target.key}`, packageVersion])),
  };
}

/** Compile the two binaries for *target* into its own package directory. */
export async function buildPlatform(target: Target, packageVersion: string): Promise<string> {
  const dir = join(platforms, `qiming-${target.key}`);
  const binDir = join(dir, "bin");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(binDir, { recursive: true });
  const suffix = target.key.startsWith("win32") ? ".exe" : "";
  for (const binary of BINARIES) {
    const outfile = join(binDir, `${binary.name}${suffix}`);
    await $`bun build --compile ${join(root, binary.source)} --target ${target.bun} --outfile ${outfile}`;
    console.log(`built ${outfile}`);
  }
  const manifest = platformManifest(target, packageVersion);
  writeFileSync(join(dir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  cpSync(join(root, "LICENSE"), join(dir, "LICENSE"));
  return dir;
}

export async function assemble(targets: Target[] = [hostTarget()]): Promise<string[]> {
  const packageVersion = version();
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(join(staging, "bin"), { recursive: true });
  cpSync(join(root, "packages/cli/bin"), join(staging, "bin"), { recursive: true });
  const manifest = stagedManifest(packageVersion);
  writeFileSync(join(staging, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  cpSync(join(root, "README.md"), join(staging, "README.md"));
  cpSync(join(root, "LICENSE"), join(staging, "LICENSE"));

  const built: string[] = [];
  for (const target of targets) built.push(await buildPlatform(target, packageVersion));
  return built;
}

export async function main(argv: string[]): Promise<number> {
  const targets = argv.includes("--all")
    ? TARGETS
    : argv.includes("--launcher-only")
      ? []
      : [hostTarget()];
  const built = await assemble(targets);
  for (const name of LAUNCHERS) {
    if (!existsSync(join(staging, name))) throw new Error(`launcher ${name} was not staged`);
  }
  console.log(`\nstaged ${staging} (qiming ${version()})`);
  for (const dir of built) console.log(`staged ${dir}`);
  if (targets.length < TARGETS.length) {
    console.log(`\nbuilt ${targets.length} of ${TARGETS.length} platforms; --all builds the rest`);
  }
  console.log("\npublish with: bun run upload:npm");
  return 0;
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`${(error as Error).message}\n`);
      process.exitCode = 1;
    },
  );
}
