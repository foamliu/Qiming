import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Draw the SWE-bench comparison as a hand-written SVG: one panel per model, horizontal bars, a shared
 * 0-100% axis with gridlines, and one Catppuccin colour per harness. No plotting library: it is four
 * bars per model and the picture should follow the README palette, stay crisp at any zoom, and pick
 * its light or dark colours from the reader's system theme.
 *
 *   bun run chart        # writes docs/benchmarks.svg
 */
const root = join(import.meta.dir, "..");
const out = join(root, "docs", "benchmarks.svg");

interface Benchmarks {
  benchmark: string;
  note: string;
  harnesses: string[];
  models: Array<{ name: string; scores: Record<string, number> }>;
}

const data = JSON.parse(readFileSync(join(root, "docs", "benchmarks.json"), "utf8")) as Benchmarks;

const W = 880;
const PAD = 28;
const HEADER = 52;
const TITLE = 30;
const BAR = 18;
const GAP = 10;
const PANEL_TAIL = 24;
const AXIS = 26;
const NOTE = 26;
const LABEL_W = 84;
const VALUE_W = 58;
const TRACK_X = PAD + LABEL_W + 10;
const TRACK_W = W - TRACK_X - VALUE_W - PAD;

const rows = data.harnesses.length;
const panelH = TITLE + rows * BAR + (rows - 1) * GAP + PANEL_TAIL;
const bodyTop = PAD + HEADER;
const bodyBottom = bodyTop + data.models.length * panelH - PANEL_TAIL;
const H = bodyBottom + AXIS + NOTE + PAD;

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Harness -> class name and the two colours it takes (dark / light). */
const HARNESS_STYLE: Record<string, { cls: string; dark: string; light: string }> = {
  Qiming: { cls: "qiming", dark: "#fab387", light: "#b04705" },
  Pi: { cls: "pi", dark: "#89b4fa", light: "#1656d6" },
  OpenCode: { cls: "opencode", dark: "#a6e3a1", light: "#256b1a" },
  Cline: { cls: "cline", dark: "#cba6f7", light: "#8839ef" },
};

const TICKS = [0, 25, 50, 75, 100];

const parts: string[] = [];
parts.push(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" ` +
    `role="img" aria-label="${escape(data.benchmark)}">`,
);
parts.push(`<rect class="card" width="${W}" height="${H}" rx="14"/>`);

parts.push(`<text class="title" x="${PAD}" y="${PAD + 16}">${escape(data.benchmark)}</text>`);

// Legend: one dot per harness, right aligned.
const legendItemW = 92;
const legendX = W - PAD - data.harnesses.length * legendItemW;
data.harnesses.forEach((harness, index) => {
  const style = HARNESS_STYLE[harness]!;
  const x = legendX + index * legendItemW;
  parts.push(`<circle class="dot-${style.cls}" cx="${x + 6}" cy="${PAD + 11}" r="5"/>`);
  parts.push(`<text class="legend" x="${x + 18}" y="${PAD + 16}">${escape(harness)}</text>`);
});

// Grid: verticals through every panel, labels under the last one.
for (const tick of TICKS) {
  const x = TRACK_X + Math.round((TRACK_W * tick) / 100);
  parts.push(`<line class="grid" x1="${x}" y1="${bodyTop}" x2="${x}" y2="${bodyBottom + 6}"/>`);
  const anchor = tick === 0 ? "start" : tick === 100 ? "end" : "middle";
  parts.push(
    `<text class="tick" x="${x}" y="${bodyBottom + 22}" text-anchor="${anchor}">${tick}%</text>`,
  );
}

data.models.forEach((model, index) => {
  const top = bodyTop + index * panelH;
  parts.push(`<text class="model" x="${PAD}" y="${top + 16}">${escape(model.name)}</text>`);
  const entries = Object.entries(model.scores).sort((left, right) => right[1] - left[1]);
  entries.forEach(([harness, score], row) => {
    const style = HARNESS_STYLE[harness] ?? { cls: "other", dark: "#7f849c", light: "#7f849c" };
    const y = top + TITLE + row * (BAR + GAP);
    const width = Math.max(4, Math.round((TRACK_W * score) / 100));
    const lead = harness === "Qiming";
    parts.push(
      `<text class="label${lead ? " label-lead" : ""}" x="${TRACK_X - 10}" y="${y + 13}" ` +
        `text-anchor="end">${escape(harness)}</text>`,
    );
    parts.push(`<rect class="track" x="${TRACK_X}" y="${y}" width="${TRACK_W}" height="${BAR}" rx="5"/>`);
    parts.push(
      `<rect class="bar-${style.cls}" x="${TRACK_X}" y="${y}" width="${width}" height="${BAR}" rx="5"/>`,
    );
    parts.push(
      `<text class="value${lead ? " value-lead" : ""}" x="${TRACK_X + TRACK_W + 10}" y="${y + 13}">` +
        `${score.toFixed(1)}%</text>`,
    );
  });
});

parts.push(`<text class="note" x="${PAD}" y="${H - PAD + 2}">${escape(data.note)}</text>`);
parts.push("</svg>");

const STYLE = `
  text { font-family: Inter, "Helvetica Neue", Arial, sans-serif; }
  .card { fill: #1e1e2e; }
  .title { fill: #a6adc8; font-size: 13px; letter-spacing: .04em; }
  .legend { fill: #a6adc8; font-size: 13px; }
  .grid { stroke: #313244; stroke-width: 1; }
  .tick { fill: #6c7086; font-size: 11.5px; }
  .model { fill: #cdd6f4; font-size: 13px; font-weight: 600; letter-spacing: .06em; }
  .label { fill: #a6adc8; font-size: 12px; }
  .label-lead { fill: #fab387; font-weight: 600; }
  .track { fill: #181825; }
  .value { fill: #cdd6f4; font-size: 12px; }
  .value-lead { fill: #fab387; font-weight: 600; }
  .note { fill: #6c7086; font-size: 11.5px; }
  .dot-qiming, .bar-qiming { fill: #fab387; }
  .dot-pi, .bar-pi { fill: #89b4fa; }
  .dot-opencode, .bar-opencode { fill: #a6e3a1; }
  .dot-cline, .bar-cline { fill: #cba6f7; }
  .dot-other, .bar-other { fill: #7f849c; }
  @media (prefers-color-scheme: light) {
    .card { fill: #eff1f5; }
    .title, .legend, .label, .tick, .note { fill: #6c6f85; }
    .model, .value { fill: #4c4f69; }
    .track { fill: #e6e9ef; }
    .grid { stroke: #ccd0da; }
    .label-lead, .value-lead, .dot-qiming { fill: #b04705; }
    .dot-pi { fill: #1656d6; }
    .dot-opencode { fill: #256b1a; }
    .dot-cline { fill: #8839ef; }
    .dot-other { fill: #7f849c; }
    /* Bars are colour fields rather than text, so the light theme can keep Latte's brighter accents. */
    .bar-qiming { fill: #ea7433; }
    .bar-pi { fill: #3f74e0; }
    .bar-opencode { fill: #3f9a45; }
    .bar-cline { fill: #8e63e8; }
    .bar-other { fill: #9ca0b0; }
  }
`;

parts.splice(1, 0, `<style>${STYLE}</style>`);

writeFileSync(out, `${parts.join("\n")}\n`, "utf8");
console.log(`wrote ${out}`);

