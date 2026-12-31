/**
 * In-conversation find: the pure parts. app.js walks the transcript's text nodes and turns these
 * offsets into Ranges, which the CSS Custom Highlight API paints without touching the markup.
 */

/** Case-insensitive, non-overlapping occurrences of *needle* in *haystack*, as start offsets. */
export function findOccurrences(haystack, needle) {
  const query = String(needle ?? "");
  if (!query) return [];
  const text = String(haystack ?? "").toLowerCase();
  const lower = query.toLowerCase();
  const starts = [];
  let from = 0;
  for (;;) {
    const index = text.indexOf(lower, from);
    if (index < 0) break;
    starts.push(index);
    from = index + lower.length;
  }
  return starts;
}

/** The counter next to the find field: "2 / 5", or "No matches" when nothing matched. */
export function matchLabel(index, count) {
  if (!count) return "No matches";
  return `${Math.max(0, Math.min(index, count - 1)) + 1} / ${count}`;
}
