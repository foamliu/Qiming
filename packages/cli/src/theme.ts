import type { Span, Style } from "./text.ts";

const ESC = "\x1b[";
const RESET = `${ESC}0m`;

/** A dark terminal palette in the spirit of OpenCode. */
export const palette = {
  text: "#e6e6e6",
  dim: "#7c7c7c",
  faint: "#4b4b4b",
  accent: "#fab283",
  accentSoft: "#c79a7a",
  code: "#9ecbff",
  heading: "#ffffff",
  reasoning: "#8a8a8a",
  error: "#f07178",
  success: "#7fd88f",
  warning: "#e5c07b",
  user: "#f2f2f2",
  border: "#3a3a3a",
  borderSoft: "#2a2a2a",
} as const;

const STYLE_CODES: Record<Style, string> = {
  text: hex(palette.text),
  dim: hex(palette.dim),
  accent: hex(palette.accent),
  code: hex(palette.code),
  heading: `${ESC}1m${hex(palette.heading)}`,
  reasoning: `${ESC}3m${hex(palette.reasoning)}`,
  error: hex(palette.error),
  success: hex(palette.success),
  warning: hex(palette.warning),
  user: hex(palette.user),
};

/** Border colour, kept separate so the frame reads as chrome, not text. */
export const borderColor = hex(palette.border);

export function hex(color: string): string {
  const value = color.replace("#", "");
  const r = Number.parseInt(value.slice(0, 2), 16);
  const g = Number.parseInt(value.slice(2, 4), 16);
  const b = Number.parseInt(value.slice(4, 6), 16);
  return `${ESC}38;2;${r};${g};${b}m`;
}

export function paint(spans: Span[], styleOverride?: Style): string {
  let out = "";
  for (const part of spans) {
    if (!part.text) continue;
    out += STYLE_CODES[styleOverride ?? part.style] + part.text + RESET;
  }
  return out;
}

export function paintText(text: string, style: Style): string {
  return STYLE_CODES[style] + text + RESET;
}

export function dim(text: string): string {
  return paintText(text, "dim");
}

export function bold(text: string): string {
  return `${ESC}1m${text}${RESET}`;
}
