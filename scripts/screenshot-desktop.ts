import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createDesktopServer } from "../apps/desktop/sidecar/server.ts";
import { FakeProvider, tempWorkdir, testEnv } from "../packages/core/test/helpers.ts";

/**
 * Render the desktop webview into apps/desktop/screenshot.png.
 *
 *   bun run screenshot:desktop
 *
 * The real sidecar (with a scripted provider, so no model is called) serves the real webview; a
 * headless Chrome on this machine drives it over the DevTools protocol and takes the picture.
 */
const root = join(import.meta.dir, "..");
const out = join(root, "apps", "desktop", "screenshot.png");

const cwd = join(tmpdir(), "acme-web");
const { home } = tempWorkdir();
rmSync(cwd, { recursive: true, force: true });
mkdirSync(join(cwd, "packages", "core"), { recursive: true });
mkdirSync(join(cwd, "packages", "cli"), { recursive: true });
mkdirSync(join(cwd, "apps", "desktop"), { recursive: true });
writeFileSync(join(cwd, "package.json"), '{\n  "name": "acme-web",\n  "private": true\n}\n');
// A configured window lets the screenshot show the context ring in the status bar.
writeFileSync(join(cwd, "qiming.json"), JSON.stringify({ contextWindow: 200000 }, null, 2));
writeFileSync(join(cwd, "README.md"), "# acme-web\n");
writeFileSync(join(cwd, "packages", "core", "index.ts"), "export const core = 1;\n");
writeFileSync(join(cwd, "packages", "cli", "index.ts"), "export const cli = 1;\n");
writeFileSync(join(cwd, "apps", "desktop", "index.ts"), "export const desktop = 1;\n");

const provider = new FakeProvider([
  {
    toolCalls: [{ name: "bash", args: { command: "find . -maxdepth 3 -type f | sort" } }],
    usage: { inputTokens: 1180, outputTokens: 96 },
  },
  {
    text:
      "This is a three-package repo:\n\n" +
      "- `packages/core` —the loop, providers and the single `bash` tool\n" +
      "- `packages/cli` —the terminal interface\n" +
      "- `apps/desktop` —this window, on top of the same core\n\n" +
      "Nothing else is wired up yet (`package.json` has no scripts).",
    usage: { inputTokens: 1640, outputTokens: 176 },
  },
  { text: "Three packages, all wired through `@qiming/core`.", usage: { inputTokens: 900, outputTokens: 40 } },
]);

const server = createDesktopServer({
  cwd,
  port: 0,
  providerImpl: provider,
  // A real-looking model name: the screenshot should not say "fake-model".
  env: { ...testEnv(home), QIMING_MODEL: "deepseek-v4.1-flash" },
});

interface Snapshot {
  busy: boolean;
  sessionId: string;
  messages: unknown[];
}

const snapshot = async () => (await (await fetch(`${server.url}/api/state`)).json()) as Snapshot;

try {
  await fetch(`${server.url}/api/message`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "explain the structure of this repository in a few lines, then stop" }),
  });
  let done = false;
  for (let i = 0; i < 120 && !done; i++) {
    const current = await snapshot();
    done = !current.busy && current.messages.length >= 4;
    if (!done) await Bun.sleep(50);
  }
  if (!done) throw new Error("the scripted turn did not finish");

  // A second session so the sidebar shows more than one row, then back to the first conversation.
  const firstSession = (await snapshot()).sessionId;
  const sendTurn = async (text: string) => {
    await fetch(`${server.url}/api/message`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    for (let i = 0; i < 120; i++) {
      const current = await snapshot();
      if (!current.busy && current.messages.length >= 2) return;
      await Bun.sleep(50);
    }
    throw new Error("the scripted turn did not finish");
  };
  await fetch(`${server.url}/api/new`, { method: "POST" });
  await sendTurn("what does packages/core do?");
  await fetch(`${server.url}/api/session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: firstSession }),
  });

  // QIMING_SHOT_THEME=dark renders the dark theme; the default stays light.
  const shotTheme = process.env.QIMING_SHOT_THEME;
  if (shotTheme === "dark" || shotTheme === "light") {
    await fetch(`${server.url}/api/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ theme: shotTheme }),
    });
  }

  const chrome = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].find((path) => existsSync(path));
  if (!chrome) {
    console.log("no Chrome or Edge found: open the sidecar in a browser and export the screenshot yourself");
    process.exit(0);
  }

  const port = 9333;
  const browser = Bun.spawn(
    [
      chrome,
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--force-device-scale-factor=2",
      "--window-size=1280,860",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${join(tmpdir(), `qiming-shot-${Date.now()}`)}`,
      "about:blank",
    ],
    { stdout: "ignore", stderr: "ignore" },
  );

  let pageUrl: string | null = null;
  for (let i = 0; i < 100 && !pageUrl; i++) {
    try {
      const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Array<{
        type: string;
        webSocketDebuggerUrl?: string;
      }>;
      pageUrl = targets.find((target) => target.type === "page")?.webSocketDebuggerUrl ?? null;
    } catch {
      // Chrome is still starting up.
    }
    if (!pageUrl) await Bun.sleep(100);
  }
  if (!pageUrl) throw new Error("Chrome did not open a DevTools page target");

  const socket = new WebSocket(pageUrl);
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error("could not connect to the DevTools socket"));
  });
  let sequence = 0;
  const waiting = new Map<number, (result: unknown) => void>();
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown };
    if (message.id !== undefined && waiting.has(message.id)) {
      waiting.get(message.id)!(message.result);
      waiting.delete(message.id);
    }
  };
  const call = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<never>((resolve) => {
      const id = ++sequence;
      waiting.set(id, resolve as (result: unknown) => void);
      socket.send(JSON.stringify({ id, method, params }));
    });

  await call("Page.enable");
  await call("Page.navigate", { url: `${server.url}/` });
  await Bun.sleep(2500);
  const shot = (await call("Page.captureScreenshot", { format: "png" })) as unknown as { data: string };
  writeFileSync(out, Buffer.from(shot.data, "base64"));
  socket.close();
  browser.kill();
  console.log(`wrote ${out}`);
} finally {
  server.stop();
}
