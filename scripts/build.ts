import { cpSync, mkdirSync } from "node:fs";

import { $ } from "bun";

const outDir = "packages/cli/dist";
await $`mkdir -p ${outDir}`;
await $`bun build packages/cli/src/index.ts --target node --outfile ${outDir}/index.js`;

const sidecarName = process.platform === "win32" ? "qiming-sidecar.exe" : "qiming-sidecar";
const sidecarDir = "apps/desktop/src-tauri/binaries";
mkdirSync(sidecarDir, { recursive: true });
await $`bun build --compile apps/desktop/sidecar/index.ts --outfile ${sidecarDir}/${sidecarName}`;
// The compiled sidecar looks for a webview next to itself.
cpSync("apps/desktop/webview", `${sidecarDir}/webview`, { recursive: true });

console.log("\nbuilt:");
console.log(`  ${outDir}/index.js`);
console.log(`  ${sidecarDir}/${sidecarName}`);
console.log(`  ${sidecarDir}/webview`);
