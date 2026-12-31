import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Draw the SWE-bench comparison as a hand-written SVG: one panel per model, horizontal bars, Qiming
 * in the brand peach. No plotting library: it is four bars per model, and the picture should follow
 * the README's Catppuccin palette and keep its text selectable and crisp at any zoom.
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
const HEADER = 44;
const TITLE = 30;
const BAR = 18;
const GAP = 10;
const NOTE = 30;
const PANEL_TAIL = 20;
const LABEL_W = 84;
const VALUE_W = 56;
const TRACK_X = PAD + LABEL_W + 10;
const TRACK_W = W - TRACK_X - VALUE_W - PAD;

const rows = data.harnesses.length;
const panelH = TITLE + rows * BAR + (rows - 1) * GAP + PANEL_TAIL;
const H = PAD + HEADER + data.models.length * panelH + NOTE + PAD;

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const ACCENT = "#fab387";
const TEXT = "#cdd6f4";
const DIM = "#a6adc8";
const FAINT = "#7f849c";
const TRACK = "#181825";
const OTHER = "#585b70";

const parts: string[] = [];
parts.push(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" ` +
    `font-family="Inter, 'Helvetica Neue', Arial, sans-serif" role="img" ` +
    `aria-label="${escape(data.benchmark)}">`,
);
parts.push(`<rect width="${W}" height="${H}" rx="14" fill="#1e1e2e"/>`);

parts.push(
  `<text x="${PAD}" y="${PAD + 14}" fill="${DIM}" font-size="13" letter-spacing=".04em">` +
    `${escape(data.benchmark)}</text>`,
);
parts.push(`<circle cx="${W - PAD - 62}" cy="${PAD + 9}" r="5" fill="${ACCENT}"/>`);
parts.push(
  `<text x="${W - PAD - 50}" y="${PAD + 14}" fill="${DIM}" font-size="13">Qiming</text>`,
);

data.models.forEach((model, index) => {
  const top = PAD + HEADER + index * panelH;
  parts.push(
    `<text x="${PAD}" y="${top + 16}" fill="${TEXT}" font-size="13" font-weight="600" ` +
      `letter-spacing=".06em">${escape(model.name)}</text>`,
  );
  const entries = Object.entries(model.scores).sort((left, right) => right[1] - left[1]);
  entries.forEach(([harness, score], row) => {
    const y = top + TITLE + row * (BAR + GAP);
    const highlighted = harness === "Qiming";
    const width = Math.max(4, Math.round((TRACK_W * score) / 100));
    parts.push(
      `<text x="${TRACK_X - 10}" y="${y + 13}" text-anchor="end" font-size="12" ` +
        `fill="${highlighted ? ACCENT : DIM}" font-weight="${highlighted ? 600 : 400}">` +
        `${escape(harness)}</text>`,
    );
    parts.push(`<rect x="${TRACK_X}" y="${y}" width="${TRACK_W}" height="${BAR}" rx="5" fill="${TRACK}"/>`);
    parts.push(
      `<rect x="${TRACK_X}" y="${y}" width="${width}" height="${BAR}" rx="5" fill="${highlighted ? ACCENT : OTHER}"/>`,
    );
    parts.push(
      `<text x="${TRACK_X + TRACK_W + 10}" y="${y + 13}" font-size="12" ` +
        `fill="${highlighted ? ACCENT : TEXT}" font-weight="${highlighted ? 600 : 400}">` +
        `${score.toFixed(1)}%</text>`,
    );
  });
});

parts.push(
  `<text x="${PAD}" y="${H - PAD + 4}" fill="${FAINT}" font-size="11.5">${escape(data.note)}</text>`,
);
parts.push("</svg>");

writeFileSync(out, `${parts.join("\n")}\n`, "utf8");
console.log(`wrote ${out}`);
