import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Draw the SWE-bench comparison as a hand-written SVG: pass@1 and average tokens per task side by
 * side, one row per model, horizontal bars with a shared axis, one Catppuccin colour per harness.
 * No plotting library: it is a handful of bars and the picture should follow the README palette,
 * stay crisp at any zoom, and pick its light or dark colours from the reader's theme.
 *
 *   bun run chart        # writes docs/benchmarks.svg
 *
 * GitHub proxies README images through camo, which caches by URL: after a redraw, bump the `?v=`
 * query on the <img> in both READMEs so the new file is fetched instead of the cached one.
 */
const root = join(import.meta.dir, "..");
const out = join(root, "docs", "benchmarks.svg");

interface Model {
  name: string;
  passAt1: Record<string, number>;
  avgTokens: Record<string, number>;
}

interface Benchmarks {
  benchmark: string;
  note: string;
  harnesses: string[];
  models: Model[];
}

interface Metric {
  key: "passAt1" | "avgTokens";
  title: string;
  max: number;
  ticks: number[];
  formatTick: (value: number) => string;
  formatValue: (value: number) => string;
  /** Lower is better for tokens, so those bars are sorted ascending. */
  ascending: boolean;
}

const data = JSON.parse(readFileSync(join(root, "docs", "benchmarks.json"), "utf8")) as Benchmarks;

const W = 880;
const PAD = 28;
const HEADER = 52;
const SECTION_TITLE = 36;
const MODEL_TITLE = 26;
const BAR = 16;
const GAP = 8;
const PANEL_TAIL = 20;
const AXIS = 24;
const NOTE = 26;
const GUTTER = 28;
const LABEL_W = 84;
const VALUE_W = 48;
const LABEL_GAP = 10;

const COL_W = Math.floor((W - 2 * PAD - GUTTER) / 2);
const TRACK_W = COL_W - LABEL_W - LABEL_GAP - VALUE_W;

const rows = data.harnesses.length;
const panelH = MODEL_TITLE + rows * BAR + (rows - 1) * GAP + PANEL_TAIL;

const compact = (value: number) =>
  value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)}M` : `${(value / 1000).toFixed(1)}K`;

const metrics: Metric[] = [
  {
    key: "passAt1",
    title: "Pass@1 ↑ · higher is better",
    max: 100,
    ticks: [0, 25, 50, 75, 100],
    formatTick: (value) => `${value}%`,
    formatValue: (value) => `${value.toFixed(1)}%`,
    ascending: false,
  },
  {
    key: "avgTokens",
    title: "Average tokens per task ↓ · lower is better",
    max: 8_000_000,
    ticks: [0, 2_000_000, 4_000_000, 6_000_000, 8_000_000],
    formatTick: (value) => (value === 0 ? "0" : compact(value)),
    formatValue: (value) => compact(value),
    ascending: true,
  },
];

const H = PAD + HEADER + SECTION_TITLE + data.models.length * panelH + AXIS + NOTE + PAD;

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Harness -> class name used for both the legend dot and the bars. */
const HARNESS_CLASS: Record<string, string> = {
  Qiming: "qiming",
  Pi: "pi",
  OpenCode: "opencode",
  Cline: "cline",
};

const body: string[] = [];
body.push(`<text class="title" x="${PAD}" y="${PAD + 16}">${escape(data.benchmark)}</text>`);

const legendItemW = 92;
const legendX = W - PAD - data.harnesses.length * legendItemW;
data.harnesses.forEach((harness, index) => {
  const cls = HARNESS_CLASS[harness] ?? "other";
  const x = legendX + index * legendItemW;
  body.push(`<circle class="dot-${cls}" cx="${x + 6}" cy="${PAD + 11}" r="5"/>`);
  body.push(`<text class="legend" x="${x + 18}" y="${PAD + 16}">${escape(harness)}</text>`);
});

const barsTop = PAD + HEADER + SECTION_TITLE;
const barsBottom = barsTop + data.models.length * panelH - PANEL_TAIL;

metrics.forEach((metric, column) => {
  const colX = PAD + column * (COL_W + GUTTER);
  const trackX = colX + LABEL_W + LABEL_GAP;
  body.push(`<text class="section" x="${colX}" y="${barsTop - 16}">${escape(metric.title)}</text>`);

  for (const tick of metric.ticks) {
    const x = trackX + Math.round((TRACK_W * tick) / metric.max);
    body.push(`<line class="grid" x1="${x}" y1="${barsTop - 6}" x2="${x}" y2="${barsBottom + 6}"/>`);
    const anchor = tick === 0 ? "start" : tick === metric.max ? "end" : "middle";
    body.push(`<text class="tick" x="${x}" y="${barsBottom + 20}" text-anchor="${anchor}">${metric.formatTick(tick)}</text>`);
  }

  data.models.forEach((model, index) => {
    const top = barsTop + index * panelH;
    body.push(`<text class="model" x="${colX}" y="${top + 15}">${escape(model.name)}</text>`);
    const entries = Object.entries(model[metric.key]).sort((left, right) =>
      metric.ascending ? left[1] - right[1] : right[1] - left[1],
    );
    entries.forEach(([harness, value], row) => {
      const cls = HARNESS_CLASS[harness] ?? "other";
      const y = top + MODEL_TITLE + row * (BAR + GAP);
      const width = Math.max(3, Math.round((TRACK_W * value) / metric.max));
      const lead = harness === "Qiming";
      body.push(
        `<text class="label${lead ? " label-lead" : ""}" x="${trackX - 8}" y="${y + 12}" ` +
          `text-anchor="end">${escape(harness)}</text>`,
      );
      body.push(`<rect class="track" x="${trackX}" y="${y}" width="${TRACK_W}" height="${BAR}" rx="4"/>`);
      body.push(`<rect class="bar-${cls}" x="${trackX}" y="${y}" width="${width}" height="${BAR}" rx="4"/>`);
      body.push(
        `<text class="value${lead ? " value-lead" : ""}" x="${trackX + TRACK_W + 8}" y="${y + 12}">` +
          `${escape(metric.formatValue(value))}</text>`,
      );
    });
  });
});

body.push(`<text class="note" x="${PAD}" y="${H - PAD + 2}">${escape(data.note)}</text>`);

const STYLE = `
  text { font-family: Inter, "Helvetica Neue", Arial, sans-serif; }
  .card { fill: #1e1e2e; }
  .title { fill: #a6adc8; font-size: 13px; letter-spacing: .04em; }
  .legend { fill: #a6adc8; font-size: 13px; }
  .section { fill: #cdd6f4; font-size: 12px; font-weight: 600; letter-spacing: .08em; }
  .grid { stroke: #313244; stroke-width: 1; }
  .tick { fill: #6c7086; font-size: 11px; }
  .model { fill: #cdd6f4; font-size: 12.5px; font-weight: 600; letter-spacing: .05em; }
  .label { fill: #a6adc8; font-size: 11.5px; }
  .label-lead { fill: #fab387; font-weight: 600; }
  .track { fill: #181825; }
  .value { fill: #cdd6f4; font-size: 11.5px; }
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
    .section, .model, .value { fill: #4c4f69; }
    .track { fill: #e6e9ef; }
    .grid { stroke: #ccd0da; }
    .label-lead, .value-lead, .dot-qiming { fill: #b04705; }
    .dot-pi { fill: #1656d6; }
    .dot-opencode { fill: #256b1a; }
    .dot-cline { fill: #8839ef; }
    .dot-other { fill: #7f849c; }
    /* Bars are colour fields rather than text, so the light theme keeps Latte's brighter accents. */
    .bar-qiming { fill: #ea7433; }
    .bar-pi { fill: #3f74e0; }
    .bar-opencode { fill: #3f9a45; }
    .bar-cline { fill: #8e63e8; }
    .bar-other { fill: #9ca0b0; }
  }
`;

const parts: string[] = [];
parts.push(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" ` +
    `role="img" aria-label="${escape(data.benchmark)}">`,
);
parts.push(`<style>${STYLE}</style>`);
parts.push(`<rect class="card" width="${W}" height="${H}" rx="14"/>`);
parts.push(...body);
parts.push("</svg>");

writeFileSync(out, `${parts.join("\n")}\n`, "utf8");
console.log(`wrote ${out}`);

