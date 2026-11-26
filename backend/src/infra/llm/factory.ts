import type { Env } from "../../config/env.js";
import { AnthropicGateway } from "./anthropic.js";
import { GeminiGateway } from "./gemini.js";
import { GroqGateway } from "./groq.js";
import type { LlmGateway } from "./gateway.js";
import { OpenAiGateway } from "./openai.js";

/** The configured gateway, or undefined when AI proposals are off (every bid is then built from templates). */
export function createLlmGateway(env: Pick<Env, "LLM_PROVIDER" | "LLM_API_KEY" | "LLM_MODEL" | "LLM_TIMEOUT_SECONDS">, fetchImpl?: typeof fetch): LlmGateway | undefined {
  if (env.LLM_PROVIDER === "none" || !env.LLM_API_KEY || !env.LLM_MODEL) return undefined;
  const options = { apiKey: env.LLM_API_KEY, model: env.LLM_MODEL, timeoutMs: env.LLM_TIMEOUT_SECONDS * 1000, ...(fetchImpl ? { fetchImpl } : {}) };
  if (env.LLM_PROVIDER === "anthropic") return new AnthropicGateway(options);
  if (env.LLM_PROVIDER === "gemini") return new GeminiGateway(options);
  if (env.LLM_PROVIDER === "groq") return new GroqGateway(options);
  return new OpenAiGateway(options);
}
