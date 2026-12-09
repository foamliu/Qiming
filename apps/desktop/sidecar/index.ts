import { resolve } from "node:path";

import { createDesktopServer } from "./server.ts";

const cwd = resolve(process.env.QIMING_CWD ?? process.cwd());
const server = createDesktopServer({ cwd });

process.stdout.write(
  `${JSON.stringify({ type: "ready", endpoint: server.url, pid: process.pid, cwd })}\n`,
);

if (process.argv.includes("--open")) {
  const opener =
    process.platform === "win32" ? ["cmd", "/c", "start", "", server.url] :
    process.platform === "darwin" ? ["open", server.url] :
    ["xdg-open", server.url];
  try {
    Bun.spawn(opener, { stdout: "ignore", stderr: "ignore" });
  } catch {
    process.stderr.write(`open ${server.url}\n`);
  }
}

const shutdown = () => {
  server.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
