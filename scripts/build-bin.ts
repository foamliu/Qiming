import { mkdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Self-contained executables, the way OpenCode ships: Bun's runtime, OpenTUI's native library and
 * the tree-sitter assets end up inside the files, so `qiming` runs with nothing else installed.
 * `qiming-mcp` is built beside it: the bash tool calls it for MCP servers, so one download covers both.
 *
 *   bun run build:bin                        # this platform -> dist/qiming[.exe], dist/qiming-mcp[.exe]
 *   bun run build:bin --target bun-linux-x64 # another target (needs that platform's @opentui package)
 */
const root = join(import.meta.dir, "..");
const args = process.argv.slice(2);
const targetIndex = args.indexOf("--target");
const target = targetIndex >= 0 ? args[targetIndex + 1] : undefined;

const outDir = join(root, "dist");
mkdirSync(outDir, { recursive: true });

const windows = target ? target.includes("windows") : process.platform === "win32";
const suffix = windows ? ".exe" : "";
const binaries = [
  { source: "packages/cli/src/index.ts", name: "qiming" },
  { source: "packages/mcp/src/index.ts", name: "qiming-mcp" },
];
for (const binary of binaries) {
  const outfile = join(outDir, `${binary.name}${suffix}`);
  const command = [
    process.execPath,
    "build",
    "--compile",
    join(root, binary.source),
    ...(target ? ["--target", target] : []),
    "--outfile",
    outfile,
  ];
  const result = Bun.spawnSync(command, { cwd: root, stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) process.exit(result.exitCode ?? 1);
  console.log(`\nbuilt ${outfile}`);
}
