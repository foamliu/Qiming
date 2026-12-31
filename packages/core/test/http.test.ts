import { describe, expect, test } from "bun:test";

import { postJson } from "../src/providers/http.ts";
import { withServer } from "./provider-helpers.ts";

describe("postJson", () => {
  test("a Retry-After reply waits once instead of adding the backoff", async () => {
    let attempts = 0;
    await withServer(
      () => {
        attempts += 1;
        if (attempts === 1) return new Response("slow down", { status: 429, headers: { "retry-after": "0.2" } });
        return new Response("ok", { status: 200 });
      },
      async (base) => {
        const started = Date.now();
        const response = await postJson(
          `${base}/x`,
          {},
          {},
          { signal: new AbortController().signal, maxRetries: 2, idleTimeoutMs: 1000 },
        );
        expect(response.status).toBe(200);
        expect(attempts).toBe(2);
        // The 200 ms the server asked for, not that plus the 700 ms exponential backoff.
        expect(Date.now() - started).toBeLessThan(650);
      },
    );
  });
});
