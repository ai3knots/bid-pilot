import { LlmError, postJson, transportOf, type GatewayOptions, type LlmGateway, type LlmRequest, type LlmResult, type Transport } from "./gateway.js";

const ENDPOINT = "https://api.anthropic.com/v1/messages";

/** Anthropic's Messages API. The key is held in a private field and sent only as a header; it never appears in an error. */
export class AnthropicGateway implements LlmGateway {
  readonly provider = "anthropic";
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
      { "x-api-key": this.#key, "anthropic-version": "2023-06-01" },
      { model: this.#model, max_tokens: req.maxOutputTokens, system: req.system, messages: [{ role: "user", content: req.user }] },
      this.#transport,
    );
    const r = body as { content?: { type?: string; text?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } } | null;
    const text = (r?.content ?? []).filter((c) => c.type === "text" && typeof c.text === "string").map((c) => c.text).join("").trim();
    if (!text) throw new LlmError("the model returned no text", { retryable: true });
    return { text, usage: { model: this.#model, inputTokens: r?.usage?.input_tokens ?? null, outputTokens: r?.usage?.output_tokens ?? null } };
  }
}