/**
 * A scripted MCP server over stdio (newline-delimited JSON-RPC) for tests.
 */

interface RpcMessage {
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: "echo",
    description: "Echo a message back.\nA second line that lists do not show.",
    inputSchema: {
      type: "object",
      properties: { message: { type: "string" } },
      required: ["message"],
    },
  },
  {
    name: "add",
    description: "Add two numbers.",
    inputSchema: {
      type: "object",
      properties: { a: { type: "number" }, b: { type: "number" } },
      required: ["a", "b"],
    },
  },
  { name: "fail", description: "Always reports a tool error.", inputSchema: { type: "object", properties: {} } },
  { name: "json", description: "Returns structured content only.", inputSchema: { type: "object", properties: {} } },
  { name: "slow", description: "Sleeps before answering.", inputSchema: { type: "object", properties: {} } },
];

function send(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function handle(message: RpcMessage): void {
  if (typeof message.method !== "string" || message.id === undefined || message.id === null) return;
  const id = message.id;
  const params = message.params ?? {};
  switch (message.method) {
    case "initialize":
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: params.protocolVersion ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "fake-mcp", version: "1.0.0" },
        },
      });
      return;
    case "tools/list": {
      // Two pages, so the client's cursor loop is exercised.
      const firstPage = !params.cursor;
      send({
        jsonrpc: "2.0",
        id,
        result: firstPage ? { tools: TOOLS.slice(0, 2), nextCursor: "page2" } : { tools: TOOLS.slice(2) },
      });
      return;
    }
    case "tools/call": {
      const name = String(params.name ?? "");
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      if (name === "echo") {
        send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `echo:${String(args.message)}` }] } });
      } else if (name === "add") {
        send({
          jsonrpc: "2.0",
          id,
          result: { content: [{ type: "text", text: String(Number(args.a) + Number(args.b)) }] },
        });
      } else if (name === "fail") {
        send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "boom" }], isError: true } });
      } else if (name === "json") {
        send({ jsonrpc: "2.0", id, result: { content: [], structuredContent: { ok: true, tool: name } } });
      } else if (name === "slow") {
        setTimeout(() => send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "late" }] } }), 2000);
      } else {
        send({ jsonrpc: "2.0", id, error: { code: -32602, message: `unknown tool: ${name}` } });
      }
      return;
    }
    default:
      send({ jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${message.method}` } });
  }
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  buffer += chunk;
  let index: number;
  while ((index = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    try {
      handle(JSON.parse(line) as RpcMessage);
    } catch {
      // Ignore malformed lines in the fixture.
    }
  }
});
process.stdin.on("end", () => process.exit(0));
