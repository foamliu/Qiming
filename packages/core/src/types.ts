/** Shared types for the Qiming kernel. The message format is a small superset of Chat Completions. */

export type ProviderName = "openai" | "anthropic";

export interface Pricing {
  /** US dollars per million input tokens. */
  inputPerMTok?: number;
  /** US dollars per million output tokens. */
  outputPerMTok?: number;
  /** US dollars per million cached input tokens. */
  cachedPerMTok?: number;
}

export interface QimingConfig {
  provider: ProviderName;
  model: string;
  /** Base URL of the API. OpenAI: includes /v1. Anthropic: host, or a gateway path such as /anthropic. */
  apiBase: string;
  /** Name of the environment variable that holds the key. */
  apiKeyEnv: string;
  apiKey: string | null;
  /** Extra headers sent with every model request (Cline provider settings). */
  headers: Record<string, string>;
  anthropicVersion: string;
  maxOutputTokens: number | null;
  temperature: number | null;
  /** Sent as `reasoning_effort` on OpenAI-compatible requests; null leaves the provider default. */
  reasoningEffort: string | null;
  /** Working directory of the bash tool and the base for relative paths. */
  cwd: string;
  /** Explicit shell command; null lets the kernel pick bash, else PowerShell on Windows. */
  shell: string | null;
  bashTimeoutMs: number;
  toolOutputMaxChars: number;
  maxTurns: number;
  maxRetries: number;
  streamIdleTimeoutMs: number;
  statusLine: boolean;
  pricing: Pricing | null;
  contextWindow: number | null;
  /** Directory that holds session directories. */
  home: string;
}

export type TextPart = { type: "text"; text: string };
export type ImagePart = { type: "image"; mediaType: string; data: string };
export type ContentPart = TextPart | ImagePart;
/** An image attached to a user message, as it crosses the API boundary. */
export type ImageAttachment = { mediaType: string; data: string };

export interface ToolCall {
  id: string;
  name: string;
  /** Raw JSON string exactly as the model emitted it. */
  arguments: string;
}

export interface UserMessage {
  role: "user";
  content: string | ContentPart[];
}

export interface AssistantMessage {
  role: "assistant";
  content: string;
  /** Display-only reasoning text; never sent back to a provider. */
  reasoning?: string;
  toolCalls?: ToolCall[];
}

export interface ToolMessage {
  role: "tool";
  toolCallId: string;
  content: string;
}

export type Message = UserMessage | AssistantMessage | ToolMessage;

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
}

export function emptyUsage(): Usage {
  return { inputTokens: 0, outputTokens: 0, cachedTokens: 0, reasoningTokens: 0 };
}

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cachedTokens: a.cachedTokens + b.cachedTokens,
    reasoningTokens: a.reasoningTokens + b.reasoningTokens,
  };
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ModelRequest {
  system: string;
  messages: Message[];
  tools: ToolSpec[];
  signal: AbortSignal;
  onText?: (delta: string) => void;
  onReasoning?: (delta: string) => void;
  /** Receives the parsed stream event count; used only for diagnostics. */
  onStreamEvent?: (kind: string) => void;
}

export interface ModelResult {
  message: AssistantMessage;
  usage: Usage;
  finishReason: string;
}

export interface Provider {
  readonly name: ProviderName;
  complete(request: ModelRequest): Promise<ModelResult>;
}

export type AgentStatus = "done" | "error" | "aborted" | "max-turns" | "empty-reply";

export type AgentEvent =
  | { type: "turn-start"; turn: number }
  | { type: "text-delta"; delta: string }
  | { type: "reasoning-delta"; delta: string }
  | { type: "tool-start"; name: string; args: Record<string, unknown> }
  | { type: "tool-output"; delta: string }
  | { type: "tool-end"; name: string; exitCode: number | null; durationMs: number; result: string; outputPath?: string }
  | { type: "note"; text: string }
  | {
      type: "turn-end";
      turn: number;
      usage: Usage;
      contextTokens: number;
      costUsd: number | null;
      elapsedMs: number;
    }
  | { type: "done"; text: string; status: AgentStatus }
  | { type: "error"; message: string };

export interface TurnResult {
  status: AgentStatus;
  text: string;
}

export interface SessionMeta {
  turn: number;
  usage: Usage;
  costUsd: number | null;
  cwd: string;
  model: string;
  provider: string;
  createdAt: string;
  updatedAt: string;
  createdMs?: number;
  sequence?: number;
  /** A user-chosen name; the first user message stands in when it is absent. */
  title?: string;
}
