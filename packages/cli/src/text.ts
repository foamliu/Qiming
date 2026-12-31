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
  | "user";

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

/** Glyphs the transcript prefixes lines with. Borders and cursors are drawn by the renderer. */
export const glyphs = {
  arrow: "›",
  bullet: "·",
  caret: "▌",
  diamond: "◆",
  spinner: ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"],
} as const;
