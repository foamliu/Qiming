/** Small display layer: styles are names, ANSI is applied only at the edge. */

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
  | "user";

export interface Span {
  text: string;
  style: Style;
}

export function span(text: string, style: Style = "text"): Span {
  return { text, style };
}

/** Frame width for a CJK-aware terminal: East Asian wide and emoji take two cells. */
export function charWidth(codePoint: number): number {
  if (codePoint === 0) return 0;
  if (codePoint < 32 || (codePoint >= 0x7f && codePoint < 0xa0)) return 0;
  if (codePoint >= 0x300 && codePoint <= 0x36f) return 0;
  if (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe4f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1f64f) ||
    (codePoint >= 0x1f900 && codePoint <= 0x1f9ff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  ) {
    return 2;
  }
  return 1;
}

export function stringWidth(text: string): number {
  let width = 0;
  for (const char of text) width += charWidth(char.codePointAt(0) ?? 0);
  return width;
}

/** Split spans into display lines of at most *width* cells, keeping each span's style. */
export function wrapSpans(spans: Span[], width: number): Span[][] {
  const lines: Span[][] = [[]];
  let column = 0;
  const push = (text: string, style: Style) => {
    if (!text) return;
    const line = lines[lines.length - 1]!;
    const last = line[line.length - 1];
    if (last && last.style === style) last.text += text;
    else line.push({ text, style });
  };
  for (const piece of spans) {
    let buffer = "";
    for (const char of piece.text) {
      if (char === "\n") {
        push(buffer, piece.style);
        buffer = "";
        lines.push([]);
        column = 0;
        continue;
      }
      const w = charWidth(char.codePointAt(0) ?? 0);
      if (column + w > width && column > 0) {
        push(buffer, piece.style);
        buffer = "";
        lines.push([]);
        column = 0;
      }
      buffer += char;
      column += w;
    }
    push(buffer, piece.style);
  }
  return lines;
}

/** Markdown-lite: headings, inline code, bold, fenced blocks and lists. */
export function markdownSpans(text: string): Span[] {
  const spans: Span[] = [];
  const lines = text.split("\n");
  let fence: string | null = null;
  lines.forEach((line, index) => {
    const newline = index < lines.length - 1 ? "\n" : "";
    const fenceMatch = /^\s*(```|~~~)/.exec(line);
    if (fenceMatch) {
      fence = fence ? null : fenceMatch[1]!;
      spans.push({ text: line + newline, style: "code" });
      return;
    }
    if (fence) {
      spans.push({ text: line + newline, style: "code" });
      return;
    }
    if (/^#{1,6}\s/.test(line)) {
      spans.push({ text: line.replace(/^#+\s*/, ""), style: "heading" }, { text: newline, style: "heading" });
      return;
    }
    inline(line, spans);
    if (newline) spans.push({ text: newline, style: "text" });
  });
  return spans;
}

function inline(line: string, out: Span[]): void {
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
  let last = 0;
  for (const match of line.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > last) out.push({ text: line.slice(last, index), style: "text" });
    const token = match[0];
    if (token.startsWith("`")) out.push({ text: token.slice(1, -1), style: "code" });
    else out.push({ text: token.slice(2, -2), style: "heading" });
    last = index + token.length;
  }
  if (last < line.length) out.push({ text: line.slice(last), style: "text" });
}

/** A rounded header for a block of already-wrapped spans. */
export function blockHeader(title: string, meta: string | null, width: number): Span[] {
  const used = stringWidth(title) + (meta ? stringWidth(meta) + 3 : 0);
  const rule = Math.max(0, width - used - 4);
  const spans: Span[] = [{ text: `╭─ ${title}`, style: "accent" }];
  if (meta) spans.push({ text: ` · ${meta}`, style: "dim" });
  spans.push({ text: ` ${"─".repeat(rule)}`, style: "dim" });
  return spans;
}

/** Cut a string to at most *width* cells, ending in an ellipsis when shortened. */
export function clip(text: string, width: number): string {
  if (stringWidth(text) <= width) return text;
  let out = "";
  let used = 0;
  for (const char of text) {
    const w = charWidth(char.codePointAt(0) ?? 0);
    if (used + w > width - 1) break;
    out += char;
    used += w;
  }
  return `${out}…`;
}

export function oneLine(text: string, width: number): string {
  return clip(text.replace(/\s+/g, " ").trim(), width);
}

/** Truncate spans to a display width, ending with an ellipsis when something was cut. */
export function fitSpans(spans: Span[], width: number): Span[] {
  let used = 0;
  const out: Span[] = [];
  for (const piece of spans) {
    if (used >= width) break;
    let text = "";
    let cut = false;
    for (const char of piece.text) {
      const w = charWidth(char.codePointAt(0) ?? 0);
      if (used + w > width) {
        cut = true;
        break;
      }
      text += char;
      used += w;
    }
    if (text) out.push({ text, style: piece.style });
    if (cut) {
      if (used < width) out.push({ text: "…", style: piece.style });
      break;
    }
  }
  return out;
}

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

/** Blue box-drawing pieces used by cards and the frame. */
export const glyphs = {
  bar: "│",
  corner: "╭",
  topRight: "╮",
  end: "╰",
  bottomRight: "╯",
  arrow: "›",
  bullet: "·",
  caret: "▌",
  diamond: "◆",
  spinner: ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"],
} as const;
