import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { $ } from "bun";

/**
 * Upload the built artifacts to PyPI.
 *
 *   TWINE_PASSWORD=pypi-... bun run upload:pypi
 *   TWINE_PASSWORD=pypi-... bun run upload:pypi -- --repository testpypi
 *
 * The token needs the "Account settings -> API tokens" scope; TWINE_USERNAME is `__token__`.
 * `qiming` on PyPI is someone else's package, so the project is `qiming-agent` (see docs/publish-pypi.md).
 */
const root = join(import.meta.dir, "..");
const dist = join(root, "dist", "pypi-dist");

async function main(argv: string[]): Promise<number> {
  const files = existsSync(dist) ? readdirSync(dist).filter((name) => /\.(whl|tar\.gz)$/.test(name)) : [];
  if (!files.length) {
    process.stderr.write("no artifacts in dist/pypi-dist; run `bun run build:pypi` first\n");
    return 2;
  }
  const password = process.env.TWINE_PASSWORD?.trim();
  if (!password) {
    process.stderr.write(
      "TWINE_PASSWORD is not set. Create a PyPI API token and run:\n" +
        "  TWINE_PASSWORD=pypi-... bun run upload:pypi\n",
    );
    return 2;
  }
  const username = process.env.TWINE_USERNAME?.trim() || "__token__";
  await $`TWINE_USERNAME=${username} TWINE_PASSWORD=${password} python -m twine upload ${files.map(
    (name) => join(dist, name),
  )} ${argv}`;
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
