/** Small display layer: styles are names, colors are applied by the renderer. */

export type Style =
  | "text"
  | "dim"
  | "accent"
  | "code"
  | "heading"
  | "reasoning"
  | "error"
  | "success"
  | "warning"
  | "user"
  | "rail";

/** Remove escape sequences and control characters from model or command output before it reaches the frame. */
export function sanitize(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}

/** Display width of *text* in terminal cells: CJK and emoji take two, combining marks none. */
export function displayWidth(text: string): number {
  const bun = (globalThis as { Bun?: { stringWidth(value: string): number } }).Bun;
  if (bun?.stringWidth) return bun.stringWidth(text);
  let width = 0;
  for (const char of text) width += cellWidth(char);
  return width;
}

/** Fallback for a runtime without Bun.stringWidth: the ranges a terminal draws double-wide. */
function cellWidth(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  if (code < 0x20 || (code >= 0x7f && code < 0xa0)) return 0;
  // Combining marks add nothing to the cell of the character they follow.
  if (code >= 0x300 && code <= 0x36f) return 0;
  if (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1f64f) ||
    (code >= 0x1f900 && code <= 0x1f9ff) ||
    (code >= 0x20000 && code <= 0x3fffd)
  ) {
    return 2;
  }
  return 1;
}

/**
 * Advance tabs to the next stop, the way a terminal does. Command output that separates columns
 * with tabs (column -t, pytest, ls) would otherwise lose its alignment: a tab is not one space.
 */
export function expandTabs(text: string, stop = 8): string {
  if (!text.includes("\t")) return text;
  return text
    .split("\n")
    .map((line) => {
      if (!line.includes("\t")) return line;
      let out = "";
      for (const char of line) {
        if (char === "\t") out += " ".repeat(stop - (displayWidth(out) % stop));
        else out += char;
      }
      return out;
    })
    .join("\n");
}

/** Split a line into chunks no wider than *width* cells, dropping nothing. */
export function wrapCells(line: string, width: number): string[] {
  if (width <= 0 || displayWidth(line) <= width) return [line];
  const chunks: string[] = [];
  let current = "";
  let used = 0;
  for (const char of line) {
    const size = displayWidth(char);
    if (used + size > width && current) {
      chunks.push(current);
      current = "";
      used = 0;
    }
    current += char;
    used += size;
  }
  if (current) chunks.push(current);
  return chunks;
}

/** Glyphs the transcript prefixes lines with. Borders and cursors are drawn by the renderer. */
export const glyphs = {
  arrow: "›",
  bullet: "·",
  caret: "▌",
  diamond: "◆",
  // The morning star on the app icon's antenna: a finished thought keeps the same mark.
  thought: "✦",
  hollow: "◌",
  spinner: ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"],
} as const;

/** Show a path the way a shell does: the home directory becomes `~`. */
export function displayPath(path: string, home: string): string {
  const trimmed = home.replace(/[\\/]+$/, "");
  if (!trimmed) return path;
  if (path === trimmed) return "~";
  for (const separator of ["/", "\\"]) {
    const prefix = `${trimmed}${separator}`;
    if (path.startsWith(prefix)) return `~${separator}${path.slice(prefix.length)}`;
  }
  return path;
}
