import { mkdirSync } from "node:fs";
import { join } from "node:path";

/**
 * One self-contained executable, the way OpenCode ships: Bun's runtime, OpenTUI's native library and
 * the tree-sitter assets end up inside the file, so `qiming` runs with nothing else installed.
 *
 *   bun run build:bin                        # this platform -> dist/qiming[.exe]
 *   bun run build:bin --target bun-linux-x64 # another target (needs that platform's @opentui package)
 */
const root = join(import.meta.dir, "..");
const args = process.argv.slice(2);
const targetIndex = args.indexOf("--target");
const target = targetIndex >= 0 ? args[targetIndex + 1] : undefined;

const outDir = join(root, "dist");
mkdirSync(outDir, { recursive: true });

const windows = target ? target.includes("windows") : process.platform === "win32";
const outfile = join(outDir, windows ? "qiming.exe" : "qiming");
const command = [
  process.execPath,
  "build",
  "--compile",
  join(root, "packages/cli/src/index.ts"),
  ...(target ? ["--target", target] : []),
  "--outfile",
  outfile,
];
const result = Bun.spawnSync(command, { cwd: root, stdout: "inherit", stderr: "inherit" });
if (result.exitCode !== 0) process.exit(result.exitCode ?? 1);
console.log(`\nbuilt ${outfile}`);
