/** Tiny FIFO for messages typed while a turn is still running. */

export function enqueue(queue, item) {
  queue.push(item);
  return queue;
}

export function dequeue(queue) {
  return queue.length ? queue.shift() : null;
}

export function removeQueued(queue, id) {
  return queue.filter((item) => item.id !== id);
}

/** One-line chip label for a queued message; image-only messages get a fallback. */
export function queueLabel(text, limit = 80) {
  const first = String(text ?? "")
    .trim()
    .split("\n")[0]
    .trim();
  if (!first) return "(image)";
  return first.length > limit ? `${first.slice(0, limit - 1)}…` : first;
}
