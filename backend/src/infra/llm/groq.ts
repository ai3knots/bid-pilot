import { LlmError, postJson, transportOf, type GatewayOptions, type LlmGateway, type LlmRequest, type LlmResult, type Transport } from "./gateway.js";

const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";

/**
 * Groq's chat completions API (OpenAI-compatible). The key is held in a private field and sent only as a header; it never
 * appears in an error.
 *
 * Only the parameters every Groq model accepts are sent. Groq's reasoning models (such as gpt-oss and Qwen3) spend part of
 * `max_completion_tokens` on reasoning before the answer, so with a small cap they can return no text at all; that is
 * reported as a retryable failure like any other empty answer (a proposal then falls back to a template, and an AI project
 * match fails closed). A non-reasoning model such as llama-3.3-70b-versatile avoids it.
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
