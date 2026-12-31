import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { createAgent } from "../packages/core/src/index.ts";
import { Tui } from "../packages/cli/src/tui.ts";
import { FakeProvider, tempWorkdir, testEnv } from "../packages/core/test/helpers.ts";

/**
 * Render one realistic TUI frame to HTML for the README screenshot.
 *
 *   bun run scripts/screenshot.ts [out.html]
 *
 * The frame is produced by the real renderer (including its ANSI colours), then converted
 * to spans so the browser shows exactly what a terminal would.
 */
const out = process.argv[2] ?? join(import.meta.dir, "..", "docs", "screenshot.html");

const { cwd, home } = tempWorkdir();
mkdirSync(cwd, { recursive: true });
const agent = createAgent({
  cwd,
  env: testEnv(home),
  providerImpl: new FakeProvider([{ text: "unused" }]),
});
// Show a readable path in the screenshot instead of the test temp directory.
(agent.config as { cwd: string }).cwd = "/Users/you/project";
const tui = new Tui({ agent, version: "0.1.0" });
const internal = tui as unknown as {
  buildFrame: (w: number, r: number) => string[];
  onEvent: (e: unknown) => void;
  busy: boolean;
  input: string;
  caret: number;
};

internal.busy = false;
internal.onEvent({ type: "turn-start", turn: 1 });
internal.onEvent({ type: "text-delta", delta: "I'll check the failing test first.\n\n" });
internal.onEvent({ type: "tool-start", name: "bash", args: { command: "bun test packages/core" } });
internal.onEvent({
  type: "tool-output",
  delta: "14 pass\n2 fail\n(fail) prompt > matches PROMPT.md\n",
});
internal.onEvent({
  type: "tool-end",
  name: "bash",
  exitCode: 1,
  durationMs: 2400,
  result: "14 pass\\n2 fail",
});
internal.onEvent({ type: "text-delta", delta: "The prompt template drifted from the code.\n" });
internal.input = "fix the failing prompt test";
internal.caret = internal.input.length;

const WIDTH = 100;
const ROWS = 30;
const frame = internal.buildFrame(WIDTH, ROWS);

/** Turn one ANSI-coloured frame line into HTML, keeping the 24-bit colours the renderer chose. */
function toHtml(line: string): string {
  let out = "";
  let open = false;
  const re = /\x1b\[([0-9;]*)m/g;
  let last = 0;
  let match: RegExpExecArray | null;
  const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  while ((match = re.exec(line))) {
    out += escape(line.slice(last, match.index));
    last = re.lastIndex;
    const parts = (match[1] ?? "").split(";");
    if (parts[0] === "0" || parts[0] === "") {
      if (open) {
        out += "</span>";
        open = false;
      }
      continue;
    }
    if (parts[0] === "38" && parts[1] === "2" && parts.length >= 5) {
      if (open) out += "</span>";
      out += `<span style="color:rgb(${parts[2]},${parts[3]},${parts[4]})">`;
      open = true;
      continue;
    }
    if (parts[0] === "1" || parts[0] === "3") {
      if (open) out += "</span>";
      out += `<span style="${parts[0] === "1" ? "font-weight:600" : "font-style:italic"}">`;
      open = true;
    }
  }
  out += escape(line.slice(last));
  if (open) out += "</span>";
  return out;
}

const body = frame.map(toHtml).join("\n");

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>qiming</title>
<style>
  :root {
    --bg: #08080a;
    --panel: #0e0e11;
    --border: #2a2a30;
    --text: #dcdcdf;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; }
  body {
    background: radial-gradient(1200px 600px at 20% -10%, #1b1410 0%, transparent 60%), #08080a;
    display: flex; align-items: center; justify-content: center;
    font-family: "JetBrains Mono", "Cascadia Code", Menlo, monospace;
  }
  .window {
    width: 1080px; padding: 0 0 26px;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 14px;
    box-shadow: 0 30px 80px rgba(0,0,0,.65), 0 0 0 1px rgba(255,255,255,.02) inset;
    overflow: hidden;
  }
  .bar {
    display: flex; align-items: center; gap: 8px;
    padding: 12px 16px; border-bottom: 1px solid var(--border);
    background: #101013;
  }
  .dot { width: 11px; height: 11px; border-radius: 50%; }
  .r { background: #ff5f57; } .y { background: #febc2e; } .g { background: #28c840; }
  .title { margin-left: 10px; color: #6f6f77; font-size: 12px; letter-spacing: .04em; }
  pre {
    margin: 0; padding: 18px 22px 4px;
    font-family: "Cascadia Mono", Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace;
    font-size: 12.6px; line-height: 1.5;
    color: var(--text); white-space: pre; overflow: hidden;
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

writeFileSync(out, html, "utf8");
console.log(`wrote ${out}`);
