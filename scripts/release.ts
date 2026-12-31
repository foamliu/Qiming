import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { $ } from "bun";

/**
 * Bump the one version number, tag it and push the tag.
 *
 *   bun run scripts/release.ts 0.2.0        # bump + commit + tag
 *   bun run scripts/release.ts --dry-run    # show what would change
 *
 * The version lives in every `package.json`, `packages/cli/src/version.ts`,
 * `apps/desktop/sidecar/server.ts`, `apps/desktop/src-tauri/Cargo.toml` and
 * `apps/desktop/src-tauri/tauri.conf.json`; they must stay equal.
 */
const VERSION_FILES: Array<{ path: string; replace: (text: string, version: string) => string }> = [
  { path: "package.json", replace: replaceJsonVersion },
  { path: "packages/core/package.json", replace: replaceJsonVersion },
  { path: "packages/cli/package.json", replace: replaceJsonVersion },
  { path: "packages/mcp/package.json", replace: replaceJsonVersion },
  { path: "apps/desktop/package.json", replace: replaceJsonVersion },
  { path: "apps/desktop/src-tauri/tauri.conf.json", replace: replaceJsonVersion },
  {
    path: "packages/cli/src/version.ts",
    replace: (text, version) => text.replace(/VERSION = "[^"]+"/, `VERSION = "${version}"`),
  },
  {
    path: "apps/desktop/sidecar/server.ts",
    replace: (text, version) => text.replace(/const VERSION = "[^"]+"/, `const VERSION = "${version}"`),
  },
  {
    path: "apps/desktop/src-tauri/Cargo.toml",
    replace: (text, version) => text.replace(/^version = "[^"]+"/m, `version = "${version}"`),
  },
];

function replaceJsonVersion(text: string, version: string): string {
  return text.replace(/"version":\s*"[^"]+"/, `"version": "${version}"`);
}

export function currentVersion(): string {
  const match = /VERSION = "([^"]+)"/.exec(
    readFileSync(join(import.meta.dir, "..", "packages/cli/src/version.ts"), "utf8"),
  );
  if (!match) throw new Error("cannot find the version in packages/cli/src/version.ts");
  return match[1]!;
}

export function bumpVersion(version: string, dryRun: boolean): void {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`version must look like 0.1.0, got "${version}"`);
  const root = join(import.meta.dir, "..");
  for (const file of VERSION_FILES) {
    const path = join(root, file.path);
    if (!existsSync(path)) throw new Error(`missing ${file.path}`);
    const before = readFileSync(path, "utf8");
    const after = file.replace(before, version);
    if (after === before) {
      console.log(`unchanged ${file.path}`);
      continue;
    }
    console.log(`${dryRun ? "would update" : "updated"} ${file.path}`);
    if (!dryRun) writeFileSync(path, after, "utf8");
  }
}

async function main(argv: string[]): Promise<number> {
  const dryRun = argv.includes("--dry-run");
  const version = argv.find((arg) => !arg.startsWith("-"));
  if (!version) {
    process.stderr.write(`current version: ${currentVersion()}\nusage: bun run scripts/release.ts <version>\n`);
    return 2;
  }
  bumpVersion(version, dryRun);
  if (dryRun) return 0;

  await $`bun run typecheck`;
  await $`bun test`;
  await $`git add ${VERSION_FILES.map((file) => file.path)}`;
  await $`git commit -m ${`release: v${version}`}`;
  await $`git tag -a ${`v${version}`} -m ${`Qiming v${version}`}`;
  await $`bun run build:pypi`;
  process.stdout.write(
    `tagged v${version}. Push it with:\n  git push origin main --tags\n` +
      `then attach the wheels to the GitHub release and upload them to PyPI\n` +
      `(docs/publish-pypi.md).\n`,
  );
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
