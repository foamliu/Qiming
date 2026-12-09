import type { Provider, QimingConfig } from "../types.ts";
import { AnthropicProvider } from "./anthropic.ts";
import { OpenAIProvider } from "./openai.ts";

export function createProvider(config: QimingConfig): Provider {
  return config.provider === "anthropic" ? new AnthropicProvider(config) : new OpenAIProvider(config);
}

export { AnthropicProvider, OpenAIProvider };
