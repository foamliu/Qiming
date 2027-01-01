// Hand over to the prebuilt binary for this platform. The binary embeds Bun, OpenTUI's native
// library and the tree-sitter assets, so the user's Node version does not matter: Node only runs
// this file, and nothing needs an FFI module on the host.
const { spawn } = require("node:child_process");
const { existsSync } = require("node:fs");
const { dirname, join } = require("node:path");

/** Platforms a release ships binaries for, one package `qiming-<key>` each. */
const SUPPORTED = ["win32-x64", "win32-arm64", "darwin-x64", "darwin-arm64", "linux-x64", "linux-arm64"];

/** Path of the platform binary for *name* ("qiming" or "qiming-mcp"), or null when it is missing. */
function binaryPath(name, platform = process.platform, arch = process.arch) {
  const key = `${platform}-${arch}`;
  if (!SUPPORTED.includes(key)) return null;
  const file = platform === "win32" ? `${name}.exe` : name;
  try {
    // require.resolve walks the node_modules chain, so a hoisted install works as well as a nested one.
    return join(dirname(require.resolve(`qiming-${key}/package.json`)), "bin", file);
  } catch {
    return null;
  }
}

function launch(name) {
  const key = `${process.platform}-${process.arch}`;
  const binary = binaryPath(name);
  if (!binary || !existsSync(binary)) {
    const version = require("../package.json").version;
    process.stderr.write(
      `${name}: no prebuilt binary for ${key}.\n` +
        `  expected the optional dependency qiming-${key}@${version}\n` +
        `  reinstall without --no-optional:  npm install -g qiming --force\n` +
        `  supported platforms: ${SUPPORTED.join(", ")}\n`,
    );
    process.exit(1);
  }
  const child = spawn(binary, process.argv.slice(2), { stdio: "inherit" });
  child.on("error", (error) => {
    process.stderr.write(`${name}: cannot start ${binary}: ${error.message}\n`);
    process.exit(1);
  });
  child.on("exit", (code, signal) => {
    // A killed child is reported as a signal, so the shell sees the same thing it would have seen.
    if (signal) process.kill(process.pid, signal);
    else process.exit(code ?? 0);
  });
}

module.exports = { launch, binaryPath, SUPPORTED };
