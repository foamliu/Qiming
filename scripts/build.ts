import { cpSync, mkdirSync, rmSync } from "node:fs";

import { $ } from "bun";

const outDir = "packages/cli/dist";
await $`mkdir -p ${outDir}`;
await $`bun build packages/cli/src/index.ts --target node --outfile ${outDir}/index.js`;

const ext = process.platform === "win32" ? ".exe" : "";
const triple = await hostTriple();
const sidecarDir = "apps/desktop/src-tauri/binaries";
mkdirSync(sidecarDir, { recursive: true });
await $`bun build --compile apps/desktop/sidecar/index.ts --outfile ${sidecarDir}/qiming-sidecar-${triple}${ext}`;
// Tauri's externalBin wants the triple suffix; cargo run finds the plain name.
cpSync(`${sidecarDir}/qiming-sidecar-${triple}${ext}`, `${sidecarDir}/qiming-sidecar${ext}`);

const resourceDir = "apps/desktop/src-tauri/resources";
rmSync(resourceDir, { recursive: true, force: true });
rmSync(`${sidecarDir}/webview`, { recursive: true, force: true });
mkdirSync(resourceDir, { recursive: true });
cpSync("apps/desktop/webview", `${resourceDir}/webview`, { recursive: true });
cpSync("apps/desktop/webview", `${sidecarDir}/webview`, { recursive: true });

console.log("\nbuilt:");
console.log(`  ${outDir}/index.js`);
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
