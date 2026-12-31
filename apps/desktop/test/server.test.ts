import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { FakeProvider, tempWorkdir, testEnv } from "../../../packages/core/test/helpers.ts";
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

  test("serves settings, light by default, and remembers a change", async () => {
    const { server } = start([{ text: "ok" }]);
    try {
      const initial = (await (await fetch(`${server.url}/api/settings`)).json()) as { theme: string };
      expect(initial.theme).toBe("light");

      const put = await fetch(`${server.url}/api/settings`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ theme: "dark" }),
      });
      expect(put.status).toBe(200);
      const after = (await (await fetch(`${server.url}/api/settings`)).json()) as { theme: string };
      expect(after.theme).toBe("dark");

      const bad = await fetch(`${server.url}/api/settings`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ theme: "blue" }),
      });
      expect(bad.status).toBe(400);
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
        sessions: Array<{ id: string; title: string; turns: number }>;
      };
      expect(listed.sessions).toHaveLength(2);
      expect(listed.sessions[0]!.title).toBe("second task");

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

