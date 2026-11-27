import { LlmError, postJson, transportOf, type GatewayOptions, type LlmGateway, type LlmRequest, type LlmResult, type Transport } from "./gateway.js";

const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";

/**
 * Groq's reasoning models think before they answer, and that thinking is counted against `max_completion_tokens`. With the
 * cap a proposal needs (a few hundred tokens) a model left on its default can use all of it and return no text: measured
 * 2026-11-26, `openai/gpt-oss-120b` returned an empty answer on 4 of 6 real proposal prompts (finish reason "length").
 * So the thinking is turned down for the families that have a setting for it:
 *   - `openai/gpt-oss-*`: `reasoning_effort: "low"` (verified live on gpt-oss-20b: 6 of 6 answered, about 145 output tokens)
 *   - `qwen/*`: `reasoning_effort: "none"` (verified live on qwen3.8-27b: 6 of 6 answered, about 115 output tokens)
 * Any other model gets neither, because a model that does not know the option may refuse the request. gpt-oss-120b with the
 * option was verified through this adapter too (6 of 6 answered).
 */
export function reasoningOptions(model: string): Record<string, string> {
  if (model.toLowerCase().startsWith("openai/gpt-oss")) return { reasoning_effort: "low" };
  if (model.toLowerCase().startsWith("qwen/")) return { reasoning_effort: "none" };
  return {};
}

/**
 * Groq's chat completions API (OpenAI-compatible). The key is held in a private field and sent only as a header; it never
 * appears in an error. An empty answer (a reasoning model that still used its whole cap) is a retryable failure, like any
 * other empty answer: a proposal then falls back to a template, and an AI project match fails closed.
 */
export class GroqGateway implements LlmGateway {
  readonly provider = "groq";
  readonly #key: string;
  readonly #model: string;
  readonly #transport: Transport;

  constructor(options: GatewayOptions) {
    this.#key = options.apiKey;
    this.#model = options.model;
    this.#transport = transportOf(options);
  }

  async generate(req: LlmRequest): Promise<LlmResult> {
    const body = await postJson(
      ENDPOINT,
      { authorization: `Bearer ${this.#key}` },
      {
        model: this.#model,
        max_completion_tokens: req.maxOutputTokens,
        ...reasoningOptions(this.#model),
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.user },
        ],
      },
      this.#transport,
    );
    const r = body as { choices?: { message?: { content?: string | null } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } } | null;
    const text = (r?.choices?.[0]?.message?.content ?? "").trim();
    if (!text) throw new LlmError("the model returned no text", { retryable: true });
    return { text, usage: { model: this.#model, inputTokens: r?.usage?.prompt_tokens ?? null, outputTokens: r?.usage?.completion_tokens ?? null } };
  }
}
