import { LlmError, type LlmGateway, type LlmRequest, type LlmResult } from "../../src/infra/llm/gateway.js";

/** A proposal of roughly `words` words, which passes the quality guard for an AI template targeting that length. */
export const proposalOf = (words: number, lead = "Hello there, I read the brief carefully"): string => {
  const filler = "and I can deliver clean work on time while keeping you informed at every step of the project".split(" ");
  const out = lead.split(" ");
  for (let i = 0; out.length < words; i++) out.push(filler[i % filler.length] ?? "work");
  return out.join(" ") + ".";
};

/**
 * A scripted language model. Each call takes the next entry: a string is the model's answer, an Error is a failure; with
 * nothing scripted it answers with a normal proposal. Every request is kept, so tests can inspect exactly what the model
 * would have been sent.
 */
export class FakeLlm implements LlmGateway {
  readonly provider = "fake";
  readonly requests: LlmRequest[] = [];
  /** What the model last answered, so a test can compare it with what was stored. */
  lastAnswer: string | undefined;
  script: (string | Error)[] = [];
  /** Words in the default answer. */
  words = 60;
  private counter = 0;

  generate(request: LlmRequest): Promise<LlmResult> {
    this.requests.push(request);
    const next = this.script.shift();
    if (next instanceof Error) return Promise.reject(next);
    // The default answer differs on every call, so the similarity guard has nothing to object to unless a test wants it to.
    const text = next ?? proposalOf(this.words, `Hello there, note ${++this.counter} on the brief`);
    this.lastAnswer = text;
    return Promise.resolve({ text, usage: { model: "fake-model", inputTokens: 700, outputTokens: 90 } });
  }
}

export const llmFailure = (status: number | null, retryable = false, fatal = false): LlmError => new LlmError(status ? `the model provider answered HTTP ${status}` : "network error (ECONNRESET)", { status, retryable, fatal });
