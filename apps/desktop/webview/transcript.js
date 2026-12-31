/**
 * Helpers that read harness-written transcript text in the webview. The harness text follows
 * the system prompt language, so both English and Chinese notes are recognised here.
 */

/** Remove the <context> block the harness prepended to the first user message. */
export function stripContext(text) {
  return String(text ?? "").replace(/^<context>[\s\S]*?<\/context>\n\n/, "");
}

/**
 * The exit code a tool result ends with, or null when the harness reported no code
 * (a timeout or a command that never ran). A result with no note at all counts as success.
 */
export function toolExitCode(content) {
  const text = String(content ?? "");
  const match = /\[(?:exit code|退出码)\s+(-?\d+)/.exec(text);
  if (match) return Number(match[1]);
  if (/exit code none|退出码\s+无/.test(text)) return null;
  if (/killed after .* timeout|超时.*后被终止/.test(text)) return null;
  return 0;
}
