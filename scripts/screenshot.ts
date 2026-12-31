import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { TextAttributes, type CapturedFrame, type CapturedSpan } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";

import { createAgent } from "../packages/core/src/index.ts";
import { Tui } from "../packages/cli/src/tui.ts";
import { theme } from "../packages/cli/src/theme.ts";
import { FakeProvider, tempWorkdir, testEnv } from "../packages/core/test/helpers.ts";

/**
 * Render the real interface into a README hero image.
 *
 *   bun run scripts/screenshot.ts          # docs/screenshot.html + docs/screenshot.png
 *   bun run scripts/screenshot.ts --no-png # only the HTML
 *
 * The frame comes from the OpenTUI renderer itself (`createTestRenderer` + `captureSpans`), so the
 * colors and layout in the image are the ones a terminal shows. The PNG is drawn by a headless
 * Chrome/Edge found on this machine.
 */
const root = join(import.meta.dir, "..");
const args = process.argv.slice(2);
const htmlOut = args.find((arg) => arg.endsWith(".html")) ?? join(root, "docs", "screenshot.html");
const pngOut = join(root, "docs", "screenshot.png");
const wantPng = !args.includes("--no-png");

const WIDTH = 100;
const ROWS = 30;
const LINE_HEIGHT = 22;
const dark = theme("dark");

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
internal.blocks.push({ kind: "user", text: "why does the prompt test fail?" });
internal.onEvent({ type: "turn-start", turn: 1 });
internal.onEvent({
  type: "text-delta",
  delta:
    "## The prompt drifted\n\n" +
    "The template gained two lines the parser does not expect:\n\n" +
    "```ts\nexport function buildSystemPrompt(session: Session): string {\n" +
    "  return PROMPT.replace(\"{{transcript}}\", session.transcriptPath);\n}\n```\n\n" +
    "- `PROMPT.md` is 41 lines\n- the rendered prompt is 43\n",
});
internal.onEvent({ type: "tool-start", name: "bash", args: { command: "bun test packages/core/test/prompt.test.ts" } });
internal.onEvent({ type: "tool-output", delta: "1 pass\n1 fail\n" });
internal.onEvent({
  type: "tool-end",
  name: "bash",
  exitCode: 1,
  durationMs: 2100,
  result: "1 pass\n1 fail\n\n[exit 1]",
});
internal.onEvent({ type: "text-delta", delta: "I'll trim those lines so the template matches **PROMPT.md** again." });
internal.onEvent({
  type: "turn-end",
  turn: 1,
  contextTokens: 4200,
  usage: { inputTokens: 3100, outputTokens: 420 },
  costUsd: 0.0031,
  elapsedMs: 6900,
});
internal.onEvent({ type: "done", text: "", status: "done" });
internal.input.setText("and add a regression test");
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

const preHeight = ROWS * LINE_HEIGHT;
const pageHeight = 56 + 20 + 34 + 128 + 16 + 56 + 38 + (40 + 14 + preHeight + 18) + 56;
const body = lines.join("\n");

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>qiming</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 1200px; height: ${pageHeight}px; }
  body {
    background: #11111b;
    color: #cdd6f4;
    font-family: "Inter", "Helvetica Neue", Arial, sans-serif;
    padding: 56px 64px;
  }
  .brand {
    font-family: Consolas, "Cascadia Mono", "DejaVu Sans Mono", monospace;
    font-size: 15px; line-height: 20px; margin-bottom: 34px;
  }
  .brand b { color: #fab387; font-weight: 600; }
  .brand span { color: #7f849c; }
  h1 {
    font-family: Consolas, "Cascadia Mono", "DejaVu Sans Mono", monospace;
    font-weight: 400; font-size: 56px; line-height: 64px;
    letter-spacing: -.02em; margin: 0 0 16px;
  }
  p.sub { font-size: 19px; line-height: 28px; color: #a6adc8; margin: 0 0 38px; max-width: 980px; }
  p.sub code { font-family: Consolas, monospace; color: #89dceb; font-size: 17px; }
  .window {
    display: inline-block;
    background: #1e1e2e;
    border: 1px solid #313244;
    border-radius: 14px;
    box-shadow: 0 24px 70px rgba(0,0,0,.45);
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
  <div class="brand"><b>qiming</b> <span>— one loop, one tool, your context</span></div>
  <h1>The open source<br/>coding agent</h1>
  <p class="sub">One loop, one <code>bash</code> tool and a transcript the model may edit.
    No plan mode, no todo list, no sub-agents, no approval prompts, no automatic compaction.</p>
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
const shot = Bun.spawnSync(
  [
    browser,
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--force-device-scale-factor=2",
    `--window-size=1200,${pageHeight}`,
    `--screenshot=${pngOut}`,
    pathToFileURL(htmlOut).href,
  ],
  { stdout: "pipe", stderr: "pipe" },
);
if (shot.exitCode !== 0 || !existsSync(pngOut)) {
  process.stderr.write(shot.stderr.toString());
  process.stderr.write("could not render docs/screenshot.png\n");
  process.exit(1);
}
console.log(`wrote ${pngOut}`);

