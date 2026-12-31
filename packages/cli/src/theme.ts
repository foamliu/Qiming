import { TextAttributes, parseColor, type RGBA, type StyleDefinitionInput } from "@opentui/core";

import type { Style } from "./text.ts";

export type ThemeMode = "dark" | "light";

export interface Palette {
  background: string;
  panel: string;
  border: string;
  borderSoft: string;
  text: string;
  dim: string;
  faint: string;
  user: string;
  reasoning: string;
  accent: string;
  accentSoft: string;
  code: string;
  heading: string;
  success: string;
  warning: string;
  error: string;
}

/** Token colours for the tree-sitter scopes, kept apart from the chrome so neither borrows the other's name. */
export interface SyntaxPalette {
  keyword: string;
  string: string;
  number: string;
  function: string;
  type: string;
  tag: string;
  member: string;
  builtin: string;
}

export interface StyleSpec {
  color: RGBA;
  attributes: number;
}

export interface Theme {
  mode: ThemeMode;
  palette: Palette;
  syntax: SyntaxPalette;
  /** Every text style in one table: renderers ask for a Style name, never for a color. */
  styles: Record<Style, StyleSpec>;
  /** Tree-sitter scope styles for the Markdown renderable. */
  syntaxScopes: Record<string, StyleDefinitionInput>;
}

/**
 * The same palette the desktop app uses, so a terminal and a window side by side match: Catppuccin
 * Mocha for dark, and the desktop's white page with its neutral borders for light. The accent is
 * the cyan both surfaces share.
 */
const PALETTES: Record<ThemeMode, { palette: Palette; syntax: SyntaxPalette }> = {
  dark: {
    palette: {
      background: "#1e1e2e",
      panel: "#181825",
      border: "#313244",
      borderSoft: "#45475a",
      text: "#cdd6f4",
      dim: "#a6adc8",
      faint: "#7f849c",
      user: "#cdd6f4",
      reasoning: "#a6adc8",
      accent: "#89dceb",
      accentSoft: "#3f7280",
      code: "#89dceb",
      heading: "#cdd6f4",
      success: "#a6e3a1",
      warning: "#f9e2af",
      error: "#f38ba8",
    },
    syntax: {
      keyword: "#cba6f7",
      string: "#a6e3a1",
      number: "#fab387",
      function: "#89b4fa",
      type: "#f9e2af",
      tag: "#f38ba8",
      member: "#94e2d5",
      builtin: "#f38ba8",
    },
  },
  light: {
    palette: {
      background: "#ffffff",
      panel: "#f5f6f8",
      border: "#e6e8ec",
      borderSoft: "#d2d6dc",
      text: "#1b1d21",
      dim: "#646a73",
      faint: "#949aa3",
      user: "#1b1d21",
      reasoning: "#646a73",
      accent: "#0e7490",
      accentSoft: "#5aa9b8",
      code: "#0e7490",
      heading: "#1b1d21",
      success: "#15803d",
      warning: "#b45309",
      error: "#b91c1c",
    },
    syntax: {
      keyword: "#7c3aed",
      string: "#2e7d32",
      number: "#c2540a",
      function: "#1d63d8",
      type: "#a16207",
      tag: "#be123c",
      member: "#0e7490",
      builtin: "#be123c",
    },
  },
};

function build(mode: ThemeMode): Theme {
  const { palette, syntax } = PALETTES[mode];
  const styles: Record<Style, StyleSpec> = {
    text: { color: parseColor(palette.text), attributes: TextAttributes.NONE },
    dim: { color: parseColor(palette.dim), attributes: TextAttributes.NONE },
    accent: { color: parseColor(palette.accent), attributes: TextAttributes.NONE },
    code: { color: parseColor(palette.code), attributes: TextAttributes.NONE },
    heading: { color: parseColor(palette.heading), attributes: TextAttributes.BOLD },
    reasoning: { color: parseColor(palette.reasoning), attributes: TextAttributes.ITALIC },
    error: { color: parseColor(palette.error), attributes: TextAttributes.NONE },
    success: { color: parseColor(palette.success), attributes: TextAttributes.NONE },
    warning: { color: parseColor(palette.warning), attributes: TextAttributes.NONE },
    user: { color: parseColor(palette.user), attributes: TextAttributes.NONE },
    // The quiet vertical rule tool output hangs off, lighter than dim text.
    rail: { color: parseColor(palette.border), attributes: TextAttributes.NONE },
  };
  // A capture like `markup.heading.2` falls back to its base scope, so base names carry the look.
  const syntaxScopes: Record<string, StyleDefinitionInput> = {
    default: { fg: palette.text },
    keyword: { fg: syntax.keyword },
    string: { fg: syntax.string },
    comment: { fg: palette.dim, italic: true },
    number: { fg: syntax.number },
    constant: { fg: syntax.number },
    function: { fg: syntax.function },
    "function.method": { fg: syntax.function },
    constructor: { fg: syntax.type },
    type: { fg: syntax.type },
    "type.builtin": { fg: syntax.type },
    variable: { fg: palette.text },
    "variable.builtin": { fg: syntax.builtin, italic: true },
    "variable.member": { fg: syntax.member },
    property: { fg: syntax.member },
    operator: { fg: palette.dim },
    punctuation: { fg: palette.dim },
    label: { fg: palette.accent },
    tag: { fg: syntax.tag },
    attribute: { fg: syntax.type },
    markup: { fg: palette.text },
    "markup.heading": { fg: palette.heading, bold: true },
    "markup.heading.1": { fg: palette.heading, bold: true },
    "markup.heading.2": { fg: palette.heading, bold: true },
    "markup.heading.3": { fg: palette.heading, bold: true },
    "markup.heading.4": { fg: palette.heading, bold: true },
    "markup.heading.5": { fg: palette.heading, bold: true },
    "markup.heading.6": { fg: palette.heading, bold: true },
    "markup.strong": { fg: palette.heading, bold: true },
    "markup.italic": { fg: palette.text, italic: true },
    "markup.strikethrough": { fg: palette.dim, strikethrough: true },
    "markup.raw": { fg: palette.code },
    "markup.raw.block": { fg: palette.code },
    "markup.link": { fg: syntax.function, underline: true },
    "markup.link.label": { fg: syntax.function, underline: true },
    "markup.link.url": { fg: palette.dim, underline: true },
    "markup.list": { fg: palette.accent },
    "markup.list.checked": { fg: palette.success },
    "markup.list.unchecked": { fg: palette.dim },
    "markup.quote": { fg: palette.dim, italic: true },
  };
  return { mode, palette, syntax, styles, syntaxScopes };
}

const cache = new Map<ThemeMode, Theme>();

export function theme(mode: ThemeMode): Theme {
  let found = cache.get(mode);
  if (!found) {
    found = build(mode);
    cache.set(mode, found);
  }
  return found;
}

/** `QIMING_THEME=dark|light` pins the theme; anything else follows the terminal. */
export function forcedThemeMode(env: Record<string, string | undefined> = process.env): ThemeMode | null {
  const value = env.QIMING_THEME?.trim().toLowerCase();
  return value === "dark" || value === "light" ? value : null;
}
