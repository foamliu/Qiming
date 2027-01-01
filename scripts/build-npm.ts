import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { $ } from "bun";

/**
 * Build the npm distribution: the `qiming` package, with the CLI and the MCP bridge.
 *
 *   bun run build:npm        # assemble dist/npm/
 *
 * The package is `qiming` and installs `qiming` and `qiming-mcp`. `@opentui/core` and
 * `web-tree-sitter` stay dependencies instead of being bundled: the renderer resolves its platform
 * package (`@opentui/core-<platform>-<arch>`) and the tree-sitter grammars at run time, which only
 * npm can install for the host.
 */
const root = join(import.meta.dir, "..");
const staging = join(root, "dist", "npm");

export function version(): string {
  const text = readFileSync(join(root, "packages/cli/src/version.ts"), "utf8");
  const match = /VERSION = "([^"]+)"/.exec(text);
  if (!match) throw new Error("cannot read the version from packages/cli/src/version.ts");
  return match[1]!;
}

/** npm runs the bin through its shebang; the sources say `bun`, the package must run on Node. */
export function asNodeShebang(text: string): string {
  const body = text.replace(/^#!.*\r?\n/, "");
  return `#!/usr/bin/env node\n${body}`;
}

export async function assemble(): Promise<void> {
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(join(staging, "dist"), { recursive: true });

  // Both bundles keep their native dependencies external so npm installs them for this platform.
  await $`bun build ${join(root, "packages/cli/src/index.ts")} --target node --outfile ${join(
    staging,
    "dist/index.js",
  )} --external @opentui/core --external web-tree-sitter`;
  await $`bun build ${join(root, "packages/mcp/src/index.ts")} --target node --outfile ${join(
    staging,
    "dist/mcp.js",
  )}`;

  for (const name of ["index.js", "mcp.js"]) {
    const path = join(staging, "dist", name);
    writeFileSync(path, asNodeShebang(readFileSync(path, "utf8")), "utf8");
  }

  const manifest = JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf8"));
  manifest.version = version();
  manifest.files = ["dist/index.js", "dist/mcp.js"];
  // The source and its build scripts are not shipped; an install must never try to rebuild.
  delete manifest.scripts;
  // Dev-only links (`@qiming/core` is bundled into dist/index.js) cannot be installed from npm.
  delete manifest.devDependencies;
  writeFileSync(join(staging, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  cpSync(join(root, "README.md"), join(staging, "README.md"));
  cpSync(join(root, "LICENSE"), join(staging, "LICENSE"));
  console.log(`staged ${staging} (qiming ${version()})`);
}

export async function main(): Promise<number> {
  await assemble();
  if (!existsSync(join(staging, "dist/index.js"))) throw new Error("bundle was not produced");
  if (!existsSync(join(staging, "dist/mcp.js"))) throw new Error("MCP bundle was not produced");
  console.log(`\npublish with: bun run upload:npm`);
  return 0;
}

if (import.meta.main) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`${(error as Error).message}\n`);
      process.exitCode = 1;
    },
  );
}
