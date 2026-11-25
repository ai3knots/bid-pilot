import { LlmError, postJson, transportOf, type GatewayOptions, type LlmGateway, type LlmRequest, type LlmResult, type Transport } from "./gateway.js";

const endpoint = (model: string): string =>
  `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

/** Google's Gemini generateContent API. The key is held in a private field and sent only as a header; it never appears in an error. */
export class GeminiGateway implements LlmGateway {
  readonly provider = "gemini";
  readonly #key: string;
  readonly #model: string;
  readonly #transport: Transport;

  constructor(options: GatewayOptions) {
    this.#key = options.apiKey;
    this.#model = options.model;
    this.#transport = transportOf(options);
  }

  async generate(req: LlmRequest): Promise<LlmResult> {
    // Gemini 2.5/3 Flash models count internal thinking tokens against maxOutputTokens, starving short 700-token proposals.
    const disableThinking = /^gemini-(?:2\.5|3)/i.test(this.#model) && !/-pro\b/i.test(this.#model);
    const body = await postJson(
      endpoint(this.#model),
      { "x-goog-api-key": this.#key },
      {
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: "user", parts: [{ text: req.user }] }],
        generationConfig: {
          maxOutputTokens: req.maxOutputTokens,
          ...(disableThinking ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
        },
      },
      this.#transport,
    );
    const r = body as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    } | null;
    const text = (r?.candidates?.[0]?.content?.parts ?? [])
      .map((p) => (typeof p.text === "string" ? p.text : ""))
      .join("")
      .trim();
    if (!text) throw new LlmError("the model returned no text", { retryable: true });
    return {
      text,
      usage: {
        model: this.#model,
        inputTokens: r?.usageMetadata?.promptTokenCount ?? null,
        outputTokens: r?.usageMetadata?.candidatesTokenCount ?? null,
      },
    };
  }
}
