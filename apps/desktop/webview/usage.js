/** Context-window usage math: the status ring and its popover read the same numbers. */

export const RING_RADIUS = 8.5;

/** Usage of the last request against the context window, or null when no window is known. */
export function contextUsage(contextTokens, contextWindow) {
  if (typeof contextWindow !== "number" || !Number.isFinite(contextWindow) || contextWindow <= 0) return null;
  const used = Math.max(0, Number(contextTokens) || 0);
  const ratio = Math.min(1, used / contextWindow);
  return {
    used,
    window: contextWindow,
    ratio,
    percent: Math.round(ratio * 100),
    tone: ratio >= 0.75 ? "error" : ratio >= 0.5 ? "warning" : "normal",
  };
}

/** Stroke dash geometry for an SVG ring of *radius*. */
export function ringDash(ratio, radius = RING_RADIUS) {
  const clamped = Math.min(1, Math.max(0, ratio));
  const circumference = 2 * Math.PI * radius;
  return { circumference, offset: circumference * (1 - clamped) };
}

/**
 * Share of the session's token traffic in three parts, Cline-style: uncached input, cached
 * input and output. Cached tokens are counted inside input tokens, so they are subtracted.
 */
export function usageSegments(usage) {
  const input = Math.max(0, Number(usage?.inputTokens) || 0);
  const cached = Math.min(input, Math.max(0, Number(usage?.cachedTokens) || 0));
  const uncached = Math.max(0, input - cached);
  const output = Math.max(0, Number(usage?.outputTokens) || 0);
  const total = uncached + cached + output;
  const share = (value) => (total > 0 ? (value / total) * 100 : 0);
  return { uncached: share(uncached), cached: share(cached), output: share(output), total };
}
