import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { $ } from "bun";

/**
 * Build the Python distribution: one bundle of the CLI plus the launcher in `packaging/`.
 *
 *   bun run build:pypi            # assemble dist/pypi/ and build a wheel + sdist
 *   bun run build:pypi --keep     # keep the staging tree, no python build
 *
 * The PyPI project is `qiming-agent`; the console script it installs is still `qiming`.
 */
const root = join(import.meta.dir, "..");
const staging = join(root, "dist", "pypi");

const args = process.argv.slice(2);
const keepOnly = args.includes("--keep");

function run(command: string[], cwd: string): void {
  const result = Bun.spawnSync(command, { cwd, stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) throw new Error(`${command.join(" ")} exited with ${result.exitCode}`);
}

export function version(): string {
  const text = readFileSync(join(root, "packages/cli/src/version.ts"), "utf8");
  const match = /VERSION = "([^"]+)"/.exec(text);
  if (!match) throw new Error("cannot read the version from packages/cli/src/version.ts");
  return match[1]!;
}

export async function assemble(): Promise<void> {
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(join(staging, "qiming_agent", "dist"), { recursive: true });

  // The CLI must not need a network install at run time, so bundle it into one file.
  await $`bun build ${join(root, "packages/cli/src/index.ts")} --target node --outfile ${join(
    staging,
    "qiming_agent/dist/qiming.js",
  )}`;

  cpSync(join(root, "packaging/qiming_agent/__init__.py"), join(staging, "qiming_agent/__init__.py"));
  cpSync(join(root, "packaging/pyproject.toml"), join(staging, "pyproject.toml"));
  cpSync(join(root, "packaging/MANIFEST.in"), join(staging, "MANIFEST.in"));
  cpSync(join(root, "README.md"), join(staging, "README.md"));
  cpSync(join(root, "LICENSE"), join(staging, "LICENSE"));

  // Keep the Python metadata version in step with the TypeScript version.
  const pyproject = join(staging, "pyproject.toml");
  const current = readFileSync(pyproject, "utf8").replace(/^version = "[^"]+"/m, `version = "${version()}"`);
  writeFileSync(pyproject, current, "utf8");
  console.log(`staged ${staging} (qiming-agent ${version()})`);
}

async function main(): Promise<number> {
  await assemble();
  if (keepOnly) return 0;
  if (!existsSync(join(staging, "qiming_agent/dist/qiming.js"))) throw new Error("bundle was not produced");
  // --no-isolation: the build backend is only setuptools + wheel, and an isolated build
  // re-resolves them over the network, which stalls behind a slow mirror.
  run([python(), "-m", "build", "--no-isolation"], staging);
  const out = join(root, "dist", "pypi-dist");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  copyArtifacts(join(staging, "dist"), out);
  console.log(`\nartifacts in ${out}`);
  console.log(`publish with: python -m twine upload ${out}/*`);
  return 0;
}

function python(): string {
  return process.env.PYTHON?.trim() || "python";
}

function copyArtifacts(from: string, to: string): void {
  for (const file of ["whl", "tar.gz"].map((ext) => readdirSync(from).find((name) => name.endsWith(ext)))) {
    if (file) cpSync(join(from, file), join(to, file));
  }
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
