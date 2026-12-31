/** Wording for a thinking trace, matching Cline's ThinkingBlock. */

/**
 * "Thinking" while the duration is unknown, "Thought for 3s" once it is. Durations round to
 * whole seconds and never drop below one, so a 0.4 s trace still reads as one second.
 */
export function formatThoughtLabel(durationMs) {
  if (durationMs === null || durationMs === undefined) return "Thinking";
  const seconds = durationMs === 0 ? 0 : Math.max(1, Math.round(durationMs / 1000));
  return `Thought for ${seconds}s`;
}
