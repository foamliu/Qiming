/** Wording and arithmetic for tool rows and their work summaries; pure so it can be tested. */

const TEST_RUNNERS = { pytest: "Test", jest: "Test", vitest: "Test", mocha: "Test", tsc: "Check" };
const PACKAGE_MANAGERS = ["npm", "bun", "pnpm", "yarn", "deno", "npx", "bunx"];
const READ_COMMANDS = ["ls", "find", "cat", "head", "tail", "wc", "tree", "bat"];
const SEARCH_COMMANDS = ["rg", "grep", "ag", "ack"];

/** A short human label and icon for a tool row, derived from the shell command's first word. */
export function classifyTool(name, command) {
  if (name && name !== "bash") return { label: name, icon: "wrench" };
  const text = String(command ?? "").trim();
  const first = (text.split(/\s+/)[0] ?? "").toLowerCase();
  const lower = text.toLowerCase();
  if (first === "git") return { label: "Git", icon: "git-branch" };
  if (PACKAGE_MANAGERS.includes(first)) {
    if (/\b(test|spec)\b/.test(lower)) return { label: "Test", icon: "flask" };
    if (/\b(install|add|ci|i)\b/.test(lower)) return { label: "Install", icon: "package" };
    return { label: "Run", icon: "terminal" };
  }
  if (first in TEST_RUNNERS) return { label: TEST_RUNNERS[first], icon: first === "tsc" ? "check" : "flask" };
  if (READ_COMMANDS.includes(first)) return { label: "Read", icon: "file-text" };
  if (SEARCH_COMMANDS.includes(first)) return { label: "Search", icon: "search" };
  return { label: "Run", icon: "terminal" };
}

export function formatToolDuration(ms) {
  if (ms === null || ms === undefined) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/** Compact "3s" / "4m 12s" / "1h 3m" duration for work summaries, like Cline's. */
export function formatWorkDuration(durationMs) {
  const totalSeconds = Math.max(1, Math.round(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  if (minutes > 0) return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  return `${seconds}s`;
}

/** Right-hand status of a tool row: exit outcome plus the duration when it was measured live. */
export function toolMetaLabel(exitCode, durationMs) {
  const outcome = exitCode === null || exitCode === undefined ? "No exit code" : `Exit ${exitCode}`;
  if (durationMs === null || durationMs === undefined) return outcome;
  return `${outcome} · ${formatToolDuration(durationMs)}`;
}

/**
 * Summary row for a run of consecutive tool calls. Cline's wording: "Worked for 12s and made
 * 3 tool calls"; replayed history has no duration, so it falls back to "Made 3 tool calls".
 */
export function workSummaryLabel({ count, durationMs = null, running = false }) {
  const calls = count ? `${count} ${count === 1 ? "tool call" : "tool calls"}` : "";
  const timed = durationMs !== null && durationMs !== undefined && durationMs >= 0;
  if (running) {
    if (timed && calls) return `Working for ${formatWorkDuration(durationMs)} · ${calls}`;
    return calls ? `Working… · ${calls}` : "Working…";
  }
  if (timed && calls) return `Worked for ${formatWorkDuration(durationMs)} and made ${calls}`;
  if (timed) return `Worked for ${formatWorkDuration(durationMs)}`;
  if (calls) return `Made ${calls}`;
  return "Worked";
}
