import { LlmError, postJson, transportOf, type GatewayOptions, type LlmGateway, type LlmRequest, type LlmResult, type Transport } from "./gateway.js";

const ENDPOINT = "https://api.openai.com/v1/chat/completions";

/** OpenAI's Chat Completions API. The key is held in a private field and sent only as a header; it never appears in an error. */
export class OpenAiGateway implements LlmGateway {
  readonly provider = "openai";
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