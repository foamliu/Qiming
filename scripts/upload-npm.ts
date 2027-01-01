import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { $ } from "bun";

/**
 * Upload the built packages to npm.
 *
 *   npm login && bun run upload:npm
 *   bun run upload:npm -- --dry-run          # show the tarballs without publishing
 *   bun run upload:npm -- --tag next         # publish under a dist-tag
 *
 * Credentials come from `npm login` (~/.npmrc); npm does not read a token from the environment on
 * its own. The platform packages go first: `qiming`'s optionalDependencies must already resolve.
 */
const root = join(import.meta.dir, "..");
const staging = join(root, "dist", "npm");
const platforms = join(root, "dist", "npm-platforms");

async function main(argv: string[]): Promise<number> {
  if (!existsSync(join(staging, "package.json"))) {
    process.stderr.write("no package in dist/npm; run `bun run build:npm` first\n");
    return 2;
  }
  const platformDirs = existsSync(platforms)
    ? readdirSync(platforms)
        .map((name) => join(platforms, name))
        .filter((dir) => existsSync(join(dir, "package.json")))
    : [];
  if (!platformDirs.length) {
    process.stderr.write("no platform packages in dist/npm-platforms; run `bun run build:npm` first\n");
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
  for (const dir of platformDirs) {
    console.log(`publishing ${dir}`);
    await $`npm publish ${dir} ${argv}`;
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
