import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { TextAttributes, type CapturedFrame, type CapturedSpan } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";

import { createAgent } from "../packages/core/src/index.ts";
import { Tui } from "../packages/cli/src/tui.ts";
import { FakeProvider, tempWorkdir, testEnv } from "../packages/core/test/helpers.ts";

/**
 * Render the real interface into a README hero image.
 *
 *   bun run scripts/screenshot.ts          # docs/screenshot.html + docs/screenshot.png
 *   bun run scripts/screenshot.ts --no-png # only the HTML
 *
 * The frame comes from the OpenTUI renderer itself (`createTestRenderer` + `captureSpans`), so the
 * colors and layout in the image are the ones a terminal shows. The picture is the terminal window
 * alone (the README carries the words), drawn by a headless Chrome/Edge found on this machine.
 */
const root = join(import.meta.dir, "..");
const args = process.argv.slice(2);
const htmlOut = args.find((arg) => arg.endsWith(".html")) ?? join(root, "docs", "screenshot.html");
const pngOut = join(root, "docs", "screenshot.png");
const wantPng = !args.includes("--no-png");

const WIDTH = 100;
const ROWS = 30;
const LINE_HEIGHT = 22;

const { cwd, home } = tempWorkdir();
mkdirSync(cwd, { recursive: true });
const agent = createAgent({
  cwd,
  env: testEnv(home),
  providerImpl: new FakeProvider([{ text: "unused" }]),
});
// A readable path, model and session: the screenshot should show a real session, not the fixtures.
const config = agent.config as { cwd: string; model: string; provider: string; apiBase: string };
config.cwd = "/Users/you/project";
config.model = "deepseek-v4.1-flash";
config.provider = "deepseek";
agent.lastContextTokens = 4200;
agent.costUsd = 0.0031;

const setup = await createTestRenderer({ width: WIDTH, height: ROWS });
const tui = new Tui({ agent, version: "0.1.0", renderer: setup.renderer });
tui.attach(setup.renderer);

const internal = tui as unknown as {
  onEvent: (event: unknown) => void;
  refresh: () => void;
  blocks: unknown[];
  input: { setText: (value: string) => void };
};
internal.blocks.push({ kind: "user", text: "add a regression test for the prompt parser" });
internal.onEvent({ type: "turn-start", turn: 1 });
internal.onEvent({
  type: "text-delta",
  delta:
    "## Prompt parser test\n\n" +
    "The parser now pins both template lines:\n\n" +
    "```ts\nexport function buildSystemPrompt(session: Session): string {\n" +
    "  return PROMPT.replace(\"{{transcript}}\", session.transcriptPath);\n}\n```\n\n" +
    "- `PROMPT.md` is 41 lines\n- the rendered prompt is 43\n",
});
internal.onEvent({ type: "tool-start", name: "bash", args: { command: "bun test packages/core/test/prompt.test.ts" } });
internal.onEvent({ type: "tool-output", delta: "3 pass\n" });
internal.onEvent({
  type: "tool-end",
  name: "bash",
  exitCode: 0,
  durationMs: 1200,
  result: "3 pass\n\n[exit 0]",
});
internal.onEvent({ type: "text-delta", delta: "Added the case; the suite is **green**." });
internal.onEvent({
  type: "turn-end",
  turn: 1,
  contextTokens: 4200,
  usage: { inputTokens: 3100, outputTokens: 420 },
  costUsd: 0.0031,
  elapsedMs: 6900,
});
internal.onEvent({ type: "done", text: "", status: "done" });
internal.input.setText("now run the linter");
internal.refresh();
await setup.renderOnce();
await new Promise((resolve) => setTimeout(resolve, 700));
await setup.renderOnce();
const frame = setup.captureSpans();
await setup.dispose();

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function spanHtml(span: CapturedSpan): string {
  if (!span.text) return "";
  const [r, g, b] = span.fg.toInts();
  const styles = [`color:rgb(${r},${g},${b})`];
  const attrs = span.attributes;
  if (attrs & TextAttributes.BOLD) styles.push("font-weight:600");
  if (attrs & TextAttributes.ITALIC) styles.push("font-style:italic");
  if (attrs & TextAttributes.UNDERLINE) styles.push("text-decoration:underline");
  if (attrs & TextAttributes.DIM) styles.push("opacity:.6");
  return `<span style="${styles.join(";")}">${escape(span.text)}</span>`;
}

const lines = frame.lines.map((line) => line.spans.map(spanHtml).join("").replace(/\s+$/, ""));
while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();

const body = lines.join("\n");

// The picture is the terminal window alone: the headline and tagline live in the README, where
// they can be selected, translated and indexed. A transparent page lets the window's soft shadow
// sit on whichever GitHub theme the reader uses.
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>qiming</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; background: transparent; }
  body { padding: 48px; }
  .window {
    display: inline-block;
    background: #1e1e2e;
    border: 1px solid #313244;
    border-radius: 14px;
    box-shadow: 0 10px 32px rgba(0,0,0,.40);
    overflow: hidden;
  }
  .bar {
    display: flex; align-items: center; gap: 8px;
    height: 40px; padding: 0 16px;
    background: #181825; border-bottom: 1px solid #313244;
  }
  .dot { width: 11px; height: 11px; border-radius: 50%; }
  .r { background: #ff5f57; } .y { background: #febc2e; } .g { background: #28c840; }
  .title { margin-left: 10px; color: #7f849c; font-size: 12px; letter-spacing: .04em; }
  pre {
    margin: 0; padding: 14px 20px;
    font-family: Consolas, "Cascadia Mono", "DejaVu Sans Mono", monospace;
    font-size: 15px; line-height: ${LINE_HEIGHT}px;
    font-variant-ligatures: none;
    color: #cdd6f4; white-space: pre; overflow: hidden;
  }
</style>
</head>
<body>
  <div class="window">
    <div class="bar">
      <span class="dot r"></span><span class="dot y"></span><span class="dot g"></span>
      <span class="title">qiming — ~/project</span>
    </div>
    <pre>${body}</pre>
  </div>
</body>
</html>
`;

writeFileSync(htmlOut, html, "utf8");
console.log(`wrote ${htmlOut}`);

function findBrowser(): string | null {
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
        ]
      : process.platform === "darwin"
        ? [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
          ]
        : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  return candidates.find((path) => existsSync(path)) ?? null;
}

if (!wantPng) {
  process.exit(0);
}
const browser = findBrowser();
if (!browser) {
  console.log("no Chrome or Edge found: open the HTML and export it as docs/screenshot.png");
  process.exit(0);
}

// The page has no fixed size any more, so the picture is clipped to the window plus its shadow:
// Page.captureScreenshot with a clip taken from the measured box does that exactly.
// A random DevTools port: a fixed one sits in TIME_WAIT after a previous run and Chrome will not
// bind it again right away.
const port = 9300 + Math.floor(Math.random() * 600);
const chrome = Bun.spawn(
  [
    browser,
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--window-size=1600,1600",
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
if (!pageUrl) {
  chrome.kill();
  throw new Error("Chrome did not open a DevTools page target");
}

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
  new Promise<any>((resolve) => {
    const id = ++sequence;
    waiting.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });

await call("Page.enable");
// Transparency comes from the DevTools override: Chrome's own --default-background-color flag stops
// the headless page target from being created at all.
await call("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
await call("Page.navigate", { url: pathToFileURL(htmlOut).href });
const measured = await call("Runtime.evaluate", {
  expression: `(async () => {
    await document.fonts.ready;
    const r = document.querySelector(".window").getBoundingClientRect();
    return { width: r.width, height: r.height };
  })()`,
  awaitPromise: true,
  returnByValue: true,
});
const box = measured?.result?.value as { width: number; height: number } | undefined;
if (!box) {
  socket.close();
  chrome.kill();
  throw new Error("could not measure the terminal window");
}
const shot = (await call("Page.captureScreenshot", {
  format: "png",
  captureBeyondViewport: true,
  // body padding (48px on each side) keeps the soft shadow inside the picture
  clip: { x: 0, y: 0, width: Math.ceil(box.width + 96), height: Math.ceil(box.height + 96), scale: 2 },
})) as { data: string };
writeFileSync(pngOut, Buffer.from(shot.data, "base64"));
socket.close();
chrome.kill();
console.log(`wrote ${pngOut}`);

