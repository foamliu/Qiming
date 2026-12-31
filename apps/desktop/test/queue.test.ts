import { describe, expect, test } from "bun:test";

// @ts-expect-error - the webview is plain JavaScript with no build step, so it ships no types.
import * as queue from "../webview/queue.js";

describe("prompt queue", () => {
  test("is first-in first-out and removes by id", () => {
    const items: Array<{ id: number; text: string }> = [];
    queue.enqueue(items, { id: 1, text: "one" });
    queue.enqueue(items, { id: 2, text: "two" });
    expect(queue.dequeue(items)).toEqual({ id: 1, text: "one" });
    const cleared = queue.removeQueued(items, 2);
    expect(cleared).toEqual([]);
    expect(queue.dequeue(cleared)).toBeNull();
  });

  test("labels chips with the first line, capped, with an image fallback", () => {
    expect(queue.queueLabel("first line\nsecond line")).toBe("first line");
    expect(queue.queueLabel("x".repeat(100)).length).toBe(80);
    expect(queue.queueLabel("   ")).toBe("(image)");
  });
});
