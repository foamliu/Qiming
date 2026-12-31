import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { $ } from "bun";

const outDir = "packages/cli/dist";
await $`mkdir -p ${outDir}`;
await $`bun build packages/cli/src/index.ts --target node --outfile ${outDir}/index.js`;
await $`bun build packages/mcp/src/index.ts --target node --outfile packages/mcp/dist/index.js`;

const ext = process.platform === "win32" ? ".exe" : "";
const triple = await hostTriple();
const sidecarDir = "apps/desktop/src-tauri/binaries";
mkdirSync(sidecarDir, { recursive: true });
await $`bun build --compile apps/desktop/sidecar/index.ts --outfile ${sidecarDir}/qiming-sidecar-${triple}${ext}`;
// Tauri's externalBin wants the triple suffix; cargo run finds the plain name.
// A running desktop sidecar locks the plain copy; warn and keep going, the next build after
// quitting the app refreshes it.
try {
  cpSync(`${sidecarDir}/qiming-sidecar-${triple}${ext}`, `${sidecarDir}/qiming-sidecar${ext}`);
} catch (error) {
  console.warn(`warning: could not replace qiming-sidecar${ext} (quit the desktop app to refresh it)`);
  console.warn(`  ${(error as Error).message}`);
}
// A checkout's `tauri dev` also keeps a copy next to the debug binary; refresh it so a restart
// never runs a stale sidecar. Windows refuses to overwrite one that is still running.
const debugSidecar = join(sidecarDir, "..", "target", "debug", `qiming-sidecar${ext}`);
try {
  if (existsSync(debugSidecar)) cpSync(`${sidecarDir}/qiming-sidecar${ext}`, debugSidecar);
} catch {
  // The running sidecar is locked; restarting the app picks up the fresh build.
}

const resourceDir = "apps/desktop/src-tauri/resources";
rmSync(resourceDir, { recursive: true, force: true });
rmSync(`${sidecarDir}/webview`, { recursive: true, force: true });
mkdirSync(resourceDir, { recursive: true });
cpSync("apps/desktop/webview", `${resourceDir}/webview`, { recursive: true });
cpSync("apps/desktop/webview", `${sidecarDir}/webview`, { recursive: true });

console.log("\nbuilt:");
console.log(`  ${outDir}/index.js`);
console.log("  packages/mcp/dist/index.js");
console.log(`  ${sidecarDir}/qiming-sidecar-${triple}${ext}`);
console.log(`  ${sidecarDir}/qiming-sidecar${ext}`);
console.log(`  ${resourceDir}/webview`);
console.log(`  ${sidecarDir}/webview`);

async function hostTriple(): Promise<string> {
  try {
    const text = await $`rustc -vV`.text();
    const match = /host:\s*(\S+)/.exec(text);
    if (match) return match[1]!;
  } catch {
    // rustc is optional for a browser-only build.
  }
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  if (process.platform === "win32") return `${arch}-pc-windows-msvc`;
  if (process.platform === "darwin") return `${arch}-apple-darwin`;
  return `${arch}-unknown-linux-gnu`;
}
