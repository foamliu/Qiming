import { existsSync } from "node:fs";
import { join } from "node:path";

import { $ } from "bun";

/**
 * Upload the built package to npm.
 *
 *   npm login && bun run upload:npm
 *   bun run upload:npm -- --dry-run          # show the tarball without publishing
 *   bun run upload:npm -- --tag next         # publish under a dist-tag
 *
 * Credentials come from `npm login` (~/.npmrc); npm does not read a token from the environment on
 * its own. The package is `qiming`, the same name the README tells people to install.
 */
const root = join(import.meta.dir, "..");
const staging = join(root, "dist", "npm");

async function main(argv: string[]): Promise<number> {
  if (!existsSync(join(staging, "package.json")) || !existsSync(join(staging, "dist/index.js"))) {
    process.stderr.write("no package in dist/npm; run `bun run build:npm` first\n");
    return 2;
  }
  const dryRun = argv.includes("--dry-run");
  if (!dryRun) {
    const who = Bun.spawnSync(["npm", "whoami"], { stdout: "pipe", stderr: "pipe" });
    if (who.exitCode !== 0) {
      process.stderr.write("npm is not logged in. Run `npm login` first, then `bun run upload:npm`.\n");
      return 2;
    }
  }
  await $`npm publish ${staging} ${argv}`;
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
