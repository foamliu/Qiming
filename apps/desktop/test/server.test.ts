import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { FakeProvider, tempWorkdir, testEnv, writeConfig } from "../../../packages/core/test/helpers.ts";
import { createDesktopServer, type DesktopOptions, type DesktopServer } from "../sidecar/server.ts";

const WEB_ROOT = join(import.meta.dir, "..", "webview");

function start(
  turns: ConstructorParameters<typeof FakeProvider>[0],
  extra: Partial<DesktopOptions> = {},
): {
  server: DesktopServer;
  home: string;
  cwd: string;
} {
  const { cwd, home } = tempWorkdir();
  mkdirSync(cwd, { recursive: true });
  const server = createDesktopServer({
    cwd,
    port: 0,
    webRoot: WEB_ROOT,
    env: testEnv(home),
    providerImpl: new FakeProvider(turns),
    ...extra,
  });
  return { server, home, cwd };
}

/** Read an SSE response until the predicate is satisfied. */
async function readUntil(
  response: Response,
  predicate: (buffer: string) => boolean,
  timeoutMs = 8000,
): Promise<string> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const chunk = await Promise.race([
      reader.read(),
      Bun.sleep(Math.max(1, deadline - Date.now())).then(() => null),
    ]);
    if (!chunk || chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    if (predicate(buffer)) break;
  }
  await reader.cancel().catch(() => undefined);
  return buffer;
}

describe("desktop sidecar", () => {
  test("serves the webview and its assets", async () => {
    const { server } = start([{ text: "hi" }]);
    try {
      const index = await fetch(`${server.url}/`);
      expect(index.status).toBe(200);
      expect(index.headers.get("content-type")).toContain("text/html");
      const html = await index.text();
      expect(html).toContain("Qiming");
      expect(html).toContain('id="model-dialog"');
      expect(html).toContain('id="workspace-dialog"');
      expect(html).toContain('id="offline"');
      expect(html).toContain('id="scroll-bottom"');
      // The saved theme is applied by an inline script before the stylesheet loads, so a dark
      // window never paints light first.
      expect(html).toContain('localStorage.getItem("qiming.theme")');
      expect(html).toContain('localStorage.getItem("qiming.accent")');
      expect(html.indexOf("qiming.theme")).toBeLessThan(html.indexOf("/style.css"));
      expect(html).toContain('class="accent-option"');
      expect(html).toContain('id="context-window-input"');

      const font = await fetch(`${server.url}/fonts/inter-latin-variable.woff2`);
      expect(font.status).toBe(200);
      expect(font.headers.get("content-type")).toBe("font/woff2");

      const mermaidView = await fetch(`${server.url}/mermaid-view.js`);
      expect(mermaidView.status).toBe(200);
      const mermaidVendor = await fetch(`${server.url}/vendor/mermaid.min.js`);
      expect(mermaidVendor.status).toBe(200);
      expect(mermaidVendor.headers.get("content-type")).toContain("javascript");

      const script = await fetch(`${server.url}/app.js`);
      expect(script.status).toBe(200);
      expect(await script.text()).toContain("EventSource");

      const markdown = await fetch(`${server.url}/markdown.js`);
      expect(markdown.status).toBe(200);
      expect(await markdown.text()).toContain("export function markdown");

      const css = await fetch(`${server.url}/style.css`);
      expect(css.status).toBe(200);

      const missing = await fetch(`${server.url}/nope.js`);
      expect(missing.status).toBe(404);
      const traversal = await fetch(`${server.url}/../package.json`);
      expect(traversal.status).toBe(404);
    } finally {
      server.stop();
    }
  });

  test("streams a turn over SSE", async () => {
    const { server, cwd } = start([{ text: "Hello from the sidecar." }]);
    try {
      const state = (await fetch(`${server.url}/api/state`).then((r) => r.json())) as {
        cwd: string;
        model: string;
        busy: boolean;
      };
      expect(state.cwd).toBe(cwd);
      expect(state.model).toBe("fake-model");
      expect(state.busy).toBe(false);

      const stream = await fetch(`${server.url}/api/events`);
      expect(stream.headers.get("content-type")).toContain("text/event-stream");

      const read = readUntil(stream, (buffer) => buffer.includes('"type":"done"'));
      await Bun.sleep(20);
      const posted = await fetch(`${server.url}/api/message`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "say hello" }),
      });
      expect(posted.status).toBe(202);

      const buffer = await read;
      expect(buffer).toContain("event: state");
      expect(buffer).toContain("event: agent");
      expect(buffer).toContain('"type":"text-delta"');
      expect(buffer).toContain('"status":"done"');
      expect(buffer).toContain("Hello from the sidecar.");

      // The first state event carries the transcript; the turn's own broadcasts stay light.
      const states = buffer
        .split("event: state\n")
        .slice(1)
        .map((chunk) => {
          const payload = chunk.slice(chunk.indexOf("data: ") + 6, chunk.indexOf("\n\n"));
          return JSON.parse(payload) as Record<string, unknown>;
        });
      expect(states[0]).toHaveProperty("messages");
      expect(states.length).toBeGreaterThan(1);
      for (const state of states.slice(1)) expect(state).not.toHaveProperty("messages");

      await Bun.sleep(20);
      const after = (await fetch(`${server.url}/api/state`).then((r) => r.json())) as {
        messages: Array<{ role: string; content: string }>;
        busy: boolean;
      };
      expect(after.busy).toBe(false);
      expect(after.messages.some((message) => message.role === "user")).toBe(true);
      expect(after.messages.some((message) => message.role === "assistant")).toBe(true);
    } finally {
      server.stop();
    }
  }, 20_000);

  test("rejects a message while a turn is running and aborts on request", async () => {
    const { server } = start([
      { text: "first", beforeReturn: () => Bun.sleep(400) },
      { text: "second" },
    ]);
    try {
      const first = await fetch(`${server.url}/api/message`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "one" }),
      });
      expect(first.status).toBe(202);
      const second = await fetch(`${server.url}/api/message`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "two" }),
      });
      expect(second.status).toBe(409);
      const bad = await fetch(`${server.url}/api/message`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "  " }),
      });
      expect(bad.status).toBe(400);
      const abort = await fetch(`${server.url}/api/abort`, { method: "POST" });
      expect(abort.status).toBe(200);
    } finally {
      server.stop();
    }
  });

  test("stop clears busy even when the command left a background job behind", async () => {
    const { server } = start([
      { toolCalls: [{ name: "bash", args: { command: "(sleep 8 &) ; sleep 30" } }] },
      { text: "second turn" },
    ]);
    try {
      const posted = await fetch(`${server.url}/api/message`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "start a background job" }),
      });
      expect(posted.status).toBe(202);
      await Bun.sleep(400);
      const running = (await fetch(`${server.url}/api/state`).then((r) => r.json())) as { busy: boolean };
      expect(running.busy).toBe(true);

      const abortedAt = Date.now();
      expect((await fetch(`${server.url}/api/abort`, { method: "POST" })).status).toBe(200);
      // The orphaned background job keeps the command's pipes open; the turn must still end now.
      let idle = false;
      while (Date.now() - abortedAt < 5000) {
        const state = (await fetch(`${server.url}/api/state`).then((r) => r.json())) as { busy: boolean };
        if (!state.busy) {
          idle = true;
          break;
        }
        await Bun.sleep(100);
      }
      expect(idle).toBe(true);
      expect(Date.now() - abortedAt).toBeLessThan(4000);

      // Once the turn is released the composer can send again instead of queueing forever.
      const next = await fetch(`${server.url}/api/message`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "after stop" }),
      });
      expect(next.status).toBe(202);
    } finally {
      server.stop();
    }
  }, 20_000);

  test("switches model and starts a new session", async () => {
    const { server } = start([{ text: "ok" }]);
    try {
      const model = await fetch(`${server.url}/api/model`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "other-model" }),
      });
      expect(model.status).toBe(200);
      const state = (await fetch(`${server.url}/api/state`).then((r) => r.json())) as {
        model: string;
        sessionId: string;
      };
      expect(state.model).toBe("other-model");

      const created = await fetch(`${server.url}/api/new`, { method: "POST" });
      expect(created.status).toBe(200);
      const after = (await fetch(`${server.url}/api/state`).then((r) => r.json())) as {
        sessionId: string;
        messages: unknown[];
      };
      expect(after.sessionId).not.toBe(state.sessionId);
      expect(after.messages).toHaveLength(0);
    } finally {
      server.stop();
    }
  });

  test("serves settings: theme, accent and context window, each remembered on its own", async () => {
    const { server } = start([{ text: "ok" }]);
    const put = (body: unknown) =>
      fetch(`${server.url}/api/settings`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const read = async () =>
      (await (await fetch(`${server.url}/api/settings`)).json()) as {
        theme: string;
        accent: string;
        contextWindow: number | null;
        fontSize: number;
        language: string;
        reasoningEffort: string;
      };
    try {
      const initial = await read();
      expect(initial).toEqual({
        theme: "light",
        accent: "cyan",
        contextWindow: null,
        fontSize: 14,
        language: "en",
        reasoningEffort: "low",
      });

      expect((await put({ theme: "dark" })).status).toBe(200);
      // Partial updates merge: setting the accent keeps the theme.
      const accent = await put({ accent: "violet" });
      expect(accent.status).toBe(200);
      expect(await accent.json()).toMatchObject({ theme: "dark", accent: "violet", contextWindow: null });

      const windowed = await put({ contextWindow: 200000 });
      expect(windowed.status).toBe(200);
      expect(await read()).toMatchObject({ theme: "dark", accent: "violet", contextWindow: 200000 });
      const state = (await (await fetch(`${server.url}/api/state`)).json()) as { contextWindow: number | null };
      expect(state.contextWindow).toBe(200000);

      const cleared = await put({ contextWindow: null });
      expect(cleared.status).toBe(200);
      const clearedState = (await (await fetch(`${server.url}/api/state`)).json()) as {
        contextWindow: number | null;
      };
      expect(clearedState.contextWindow).toBeNull();

      // The theme is light or dark only; "auto" is no longer accepted.
      expect((await put({ theme: "auto" })).status).toBe(400);
      expect((await put({ theme: "blue" })).status).toBe(400);
      expect((await put({ accent: "orange" })).status).toBe(400);
      expect((await put({ contextWindow: -5 })).status).toBe(400);

      // Font size and language are validated the same way and merge with the rest.
      expect((await put({ fontSize: 18 })).status).toBe(200);
      expect((await put({ language: "zh" })).status).toBe(200);
      expect(await read()).toMatchObject({ fontSize: 18, language: "zh", theme: "dark" });
      // Only the offered integer sizes pass; strings, fractions and out-of-range values do not.
      expect((await put({ fontSize: "large" })).status).toBe(400);
      expect((await put({ fontSize: 40 })).status).toBe(400);
      expect((await put({ fontSize: 15.5 })).status).toBe(400);
      expect((await put({ language: "fr" })).status).toBe(400);

      // Reasoning effort is low, medium or high; a change reaches the state snapshot at once.
      expect((await put({ reasoningEffort: "high" })).status).toBe(200);
      expect(await read()).toMatchObject({ reasoningEffort: "high", theme: "dark" });
      const effortState = (await (await fetch(`${server.url}/api/state`)).json()) as {
        reasoningEffort: string;
      };
      expect(effortState.reasoningEffort).toBe("high");
      expect((await put({ reasoningEffort: "extreme" })).status).toBe(400);
      expect((await put({ reasoningEffort: null })).status).toBe(400);
      expect((await put({})).status).toBe(400);
    } finally {
      server.stop();
    }
  });

  test("lists the workspace's sessions and switches to one", async () => {
    const { server } = start([{ text: "first reply" }, { text: "second reply" }]);
    const idle = async () => {
      for (let i = 0; i < 200; i++) {
        const state = (await (await fetch(`${server.url}/api/state`)).json()) as { busy: boolean };
        if (!state.busy) return;
        await Bun.sleep(25);
      }
      throw new Error("the sidecar stayed busy");
    };
    const say = async (text: string) => {
      await fetch(`${server.url}/api/message`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
      await idle();
    };
    try {
      await say("first task");
      const firstId = ((await (await fetch(`${server.url}/api/state`)).json()) as { sessionId: string }).sessionId;

      await fetch(`${server.url}/api/new`, { method: "POST" });
      await say("second task");

      const listed = (await (await fetch(`${server.url}/api/sessions`)).json()) as {
        sessions: Array<{ id: string; title: string; turns: number; model: string; tokens: number }>;
      };
      expect(listed.sessions).toHaveLength(2);
      expect(listed.sessions[0]!.title).toBe("second task");
      expect(listed.sessions[0]!.model).toBe("fake-model");
      expect(typeof listed.sessions[0]!.tokens).toBe("number");

      const switched = await fetch(`${server.url}/api/session`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: firstId }),
      });
      expect(switched.status).toBe(200);
      const state = (await (await fetch(`${server.url}/api/state`)).json()) as {
        sessionId: string;
        messages: Array<{ role: string; content: string | unknown[] }>;
      };
      expect(state.sessionId).toBe(firstId);
      expect(JSON.stringify(state.messages)).toContain("first task");

      const missing = await fetch(`${server.url}/api/session`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "does-not-exist" }),
      });
      expect(missing.status).toBe(400);
    } finally {
      server.stop();
    }
  }, 20_000);

  test("switches workspace and starts a fresh session there", async () => {
    const { server, cwd } = start([{ text: "ok" }]);
    const other = join(cwd, "..", "other-workspace");
    mkdirSync(other, { recursive: true });
    try {
      const response = await fetch(`${server.url}/api/workspace`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd: other }),
      });
      expect(response.status).toBe(200);
      const state = (await fetch(`${server.url}/api/state`).then((r) => r.json())) as {
        cwd: string;
        messages: unknown[];
      };
      expect(state.cwd).toBe(other);
      expect(state.messages).toHaveLength(0);

      const missing = await fetch(`${server.url}/api/workspace`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd: join(other, "does-not-exist") }),
      });
      expect(missing.status).toBe(400);
    } finally {
      server.stop();
    }
  });

  test("serves images from inside the workspace only", async () => {
    const { server, cwd } = start([{ text: "ok" }]);
    const outside = join(cwd, "..", "secret.png");
    writeFileSync(join(cwd, "shot.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    writeFileSync(join(cwd, "notes.txt"), "hello");
    writeFileSync(outside, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    mkdirSync(join(cwd, "out"), { recursive: true });
    writeFileSync(join(cwd, "out", "logo.svg"), "<svg/>");
    try {
      const image = await fetch(`${server.url}/api/file?path=shot.png`);
      expect(image.status).toBe(200);
      expect(image.headers.get("content-type")).toBe("image/png");
      expect(image.headers.get("x-content-type-options")).toBe("nosniff");
      expect(new Uint8Array(await image.arrayBuffer())[0]).toBe(0x89);

      const nested = await fetch(`${server.url}/api/file?path=${encodeURIComponent("out/logo.svg")}`);
      expect(nested.status).toBe(200);
      expect(nested.headers.get("content-type")).toBe("image/svg+xml");
      expect(nested.headers.get("content-security-policy")).toContain("default-src 'none'");

      for (const path of ["notes.txt", "missing.png", "../secret.png", ""]) {
        const refused = await fetch(`${server.url}/api/file?path=${encodeURIComponent(path)}`);
        expect(refused.status).toBe(404);
      }
    } finally {
      server.stop();
    }
  });

  test("refuses a symlink that points out of the workspace", async () => {
    const { server, cwd } = start([{ text: "ok" }]);
    const outside = join(cwd, "..", "secret.png");
    writeFileSync(outside, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    try {
      try {
        symlinkSync(outside, join(cwd, "link.png"));
      } catch {
        // Creating a symlink needs a privilege Windows does not grant by default; skip there.
        return;
      }
      const throughLink = await fetch(`${server.url}/api/file?path=link.png`);
      expect(throughLink.status).toBe(404);
    } finally {
      server.stop();
    }
  });

  test("sends heartbeats so an idle event stream stays open", async () => {
    const { server } = start([{ text: "ok" }], { heartbeatMs: 50 });
    try {
      const stream = await fetch(`${server.url}/api/events`);
      const reader = stream.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const deadline = Date.now() + 2000;
      while (Date.now() < deadline && buffer.split(": ping").length <= 2) {
        const chunk = await Promise.race([
          reader.read(),
          Bun.sleep(Math.max(1, deadline - Date.now())).then(() => null),
        ]);
        if (!chunk || chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
      }
      await reader.cancel().catch(() => undefined);
      expect(buffer.split(": ping").length - 1).toBeGreaterThanOrEqual(2);
    } finally {
      server.stop();
    }
  }, 10_000);

  test("an idle event stream outlives Bun's default ten-second request timeout", async () => {
    const { server } = start([{ text: "ok" }]);
    try {
      const stream = await fetch(`${server.url}/api/events`);
      const reader = stream.body!.getReader();
      const opening = await reader.read();
      expect(opening.done ?? false).toBe(false);
      // No heartbeat arrives before 15s, so the stream has to stay open through the silence.
      const closed = await Promise.race([
        reader.read().then((chunk) => chunk.done),
        Bun.sleep(11_000).then(() => null),
      ]);
      expect(closed).toBeNull();
      await reader.cancel().catch(() => undefined);
    } finally {
      server.stop();
    }
  }, 25_000);

  test("renames and deletes sessions", async () => {
    const { server } = start([{ text: "first reply" }, { text: "second reply" }]);
    const idle = async () => {
      for (let i = 0; i < 200; i++) {
        const state = (await (await fetch(`${server.url}/api/state`)).json()) as { busy: boolean };
        if (!state.busy) return;
        await Bun.sleep(25);
      }
      throw new Error("the sidecar stayed busy");
    };
    const say = async (text: string) => {
      await fetch(`${server.url}/api/message`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
      await idle();
    };
    const jsonHeaders = { "content-type": "application/json" };
    const sessionsOf = async () =>
      ((await (await fetch(`${server.url}/api/sessions`)).json()) as {
        sessions: Array<{ id: string; title: string }>;
      }).sessions;
    try {
      await say("first task");
      const firstId = ((await (await fetch(`${server.url}/api/state`)).json()) as { sessionId: string }).sessionId;
      await fetch(`${server.url}/api/new`, { method: "POST" });
      await say("second task");
      const secondId = ((await (await fetch(`${server.url}/api/state`)).json()) as { sessionId: string }).sessionId;

      // Rename a session that is not open, then the open one.
      const closedRename = await fetch(`${server.url}/api/session`, {
        method: "PATCH",
        headers: jsonHeaders,
        body: JSON.stringify({ id: firstId, title: "Renamed session" }),
      });
      expect(closedRename.status).toBe(200);
      expect((await sessionsOf()).find((entry) => entry.id === firstId)?.title).toBe("Renamed session");

      const openRename = await fetch(`${server.url}/api/session`, {
        method: "PATCH",
        headers: jsonHeaders,
        body: JSON.stringify({ id: secondId, title: "Open session" }),
      });
      expect(openRename.status).toBe(200);
      expect((await sessionsOf()).find((entry) => entry.id === secondId)?.title).toBe("Open session");

      const badId = await fetch(`${server.url}/api/session`, {
        method: "PATCH",
        headers: jsonHeaders,
        body: JSON.stringify({ id: "../escape", title: "x" }),
      });
      expect(badId.status).toBe(400);
      const emptyTitle = await fetch(`${server.url}/api/session`, {
        method: "PATCH",
        headers: jsonHeaders,
        body: JSON.stringify({ id: firstId, title: "  " }),
      });
      expect(emptyTitle.status).toBe(400);

      // The open session cannot be deleted; a closed one can.
      const deleteOpen = await fetch(`${server.url}/api/session`, {
        method: "DELETE",
        headers: jsonHeaders,
        body: JSON.stringify({ id: secondId }),
      });
      expect(deleteOpen.status).toBe(400);
      const deleted = await fetch(`${server.url}/api/session`, {
        method: "DELETE",
        headers: jsonHeaders,
        body: JSON.stringify({ id: firstId }),
      });
      expect(deleted.status).toBe(200);
      expect((await sessionsOf()).map((entry) => entry.id)).not.toContain(firstId);
      const again = await fetch(`${server.url}/api/session`, {
        method: "DELETE",
        headers: jsonHeaders,
        body: JSON.stringify({ id: firstId }),
      });
      expect(again.status).toBe(404);
    } finally {
      server.stop();
    }
  }, 20_000);

  test("retries the last turn: the transcript shrinks and the reply is asked again", async () => {
    const { server } = start([{ text: "first answer" }, { text: "second answer" }]);
    const idle = async () => {
      for (let i = 0; i < 200; i++) {
        const state = (await (await fetch(`${server.url}/api/state`)).json()) as { busy: boolean };
        if (!state.busy) return;
        await Bun.sleep(25);
      }
      throw new Error("the sidecar stayed busy");
    };
    try {
      await fetch(`${server.url}/api/message`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "try this" }),
      });
      await idle();
      const before = (await (await fetch(`${server.url}/api/state`)).json()) as {
        messages: Array<{ role: string; content: unknown }>;
      };
      expect(before.messages.some((message) => message.role === "assistant")).toBe(true);

      const retried = await fetch(`${server.url}/api/retry`, { method: "POST" });
      expect(retried.status).toBe(202);
      await idle();

      const after = (await (await fetch(`${server.url}/api/state`)).json()) as {
        messages: Array<{ role: string; content: string }>;
      };
      expect(after.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
      expect(after.messages[1]!.content).toBe("second answer");
    } finally {
      server.stop();
    }
  }, 20_000);

  test("accepts images with a message and stores them as content parts", async () => {
    const { server } = start([{ text: "I see it." }, { text: "Just the image." }]);
    const idle = async () => {
      for (let i = 0; i < 200; i++) {
        const state = (await (await fetch(`${server.url}/api/state`)).json()) as { busy: boolean };
        if (!state.busy) return;
        await Bun.sleep(25);
      }
      throw new Error("the sidecar stayed busy");
    };
    const jsonHeaders = { "content-type": "application/json" };
    const png = "iVBORw0KGgo=";
    try {
      const posted = await fetch(`${server.url}/api/message`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ text: "what is this", images: [{ mediaType: "image/png", data: png }] }),
      });
      expect(posted.status).toBe(202);
      await idle();

      const imageOnly = await fetch(`${server.url}/api/message`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ images: [{ mediaType: "image/png", data: png }] }),
      });
      expect(imageOnly.status).toBe(202);
      await idle();

      const state = (await (await fetch(`${server.url}/api/state`)).json()) as {
        messages: Array<{ role: string; content: unknown }>;
      };
      const users = state.messages.filter((message) => message.role === "user");
      expect(users).toHaveLength(2);
      expect(JSON.stringify(users[0]?.content)).toContain('"type":"image"');
      expect(JSON.stringify(users[0]?.content)).toContain(png);
      expect(JSON.stringify(users[1]?.content)).not.toContain("what is this");

      const wrongType = await fetch(`${server.url}/api/message`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ text: "x", images: [{ mediaType: "text/plain", data: png }] }),
      });
      expect(wrongType.status).toBe(400);
      const tooMany = await fetch(`${server.url}/api/message`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({
          text: "x",
          images: Array.from({ length: 5 }, () => ({ mediaType: "image/png", data: png })),
        }),
      });
      expect(tooMany.status).toBe(400);
    } finally {
      server.stop();
    }
  }, 20_000);

  test("state carries the configured context window", async () => {
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    writeConfig(cwd, { contextWindow: 200000 });
    const server = createDesktopServer({
      cwd,
      port: 0,
      webRoot: WEB_ROOT,
      env: testEnv(home),
      providerImpl: new FakeProvider([]),
    });
    try {
      const state = (await fetch(`${server.url}/api/state`).then((r) => r.json())) as {
        contextWindow: number | null;
        contextTokens: number;
      };
      expect(state.contextWindow).toBe(200000);
      expect(state.contextTokens).toBe(0);
    } finally {
      server.stop();
    }
  });

  test("the reasoning effort setting reaches the provider request", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fake = Bun.serve({
      port: 0,
      fetch: async (request) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return new Response(
          'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n',
          { headers: { "content-type": "text/event-stream" } },
        );
      },
    });
    const { cwd, home } = tempWorkdir();
    mkdirSync(cwd, { recursive: true });
    const server = createDesktopServer({
      cwd,
      port: 0,
      webRoot: WEB_ROOT,
      env: { ...testEnv(home), QIMING_API_BASE: `http://127.0.0.1:${fake.port}/v1` },
    });
    const idle = async () => {
      for (let i = 0; i < 200; i++) {
        const state = (await (await fetch(`${server.url}/api/state`)).json()) as { busy: boolean };
        if (!state.busy) return;
        await Bun.sleep(25);
      }
      throw new Error("the sidecar stayed busy");
    };
    const say = async (text: string) => {
      await fetch(`${server.url}/api/message`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
      await idle();
    };
    try {
      // The desktop default is low, so even a fresh install sends one.
      await say("first");
      expect(bodies[0]?.reasoning_effort).toBe("low");

      const saved = await fetch(`${server.url}/api/settings`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reasoningEffort: "high" }),
      });
      expect(saved.status).toBe(200);
      await say("second");
      expect(bodies[1]?.reasoning_effort).toBe("high");
    } finally {
      server.stop();
      fake.stop(true);
    }
  }, 20_000);

  test("answers API errors as JSON and rejects an unknown method", async () => {
    const { server } = start([{ text: "ok" }]);
    try {
      const wrong = await fetch(`${server.url}/api/settings`, { method: "DELETE" });
      expect(wrong.status).toBe(405);
      expect(((await wrong.json()) as { ok: boolean }).ok).toBe(false);

      const unknown = await fetch(`${server.url}/api/nope`);
      expect(unknown.status).toBe(404);
      expect(unknown.headers.get("content-type")).toContain("application/json");
    } finally {
      server.stop();
    }
  });
});

