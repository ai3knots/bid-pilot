// A read-only check of the Groq API with your own key, before relying on it (the adapter is built from Groq's docs, not yet run live).
//   node --env-file=backend/.env.keys backend/spikes/groq-probe.mjs
// Needs LLM_API_KEY (your Groq key) and, optionally, LLM_MODEL (default openai/gpt-oss-20b) in the environment.
// It lists the model ids your key can use, then sends one tiny request (about 30 tokens). It prints statuses, model ids, token
// usage, finish reason and the rate-limit headers. Never the key.
const key = process.env.LLM_API_KEY;
const model = process.env.LLM_MODEL || "openai/gpt-oss-20b";
if (!key) {
  console.error("LLM_API_KEY is not set. Run with: node --env-file=backend/.env.keys backend/spikes/groq-probe.mjs");
  process.exit(1);
}
const base = "https://api.groq.com/openai/v1";
const headers = { authorization: `Bearer ${key}`, "content-type": "application/json" };
const clean = (v, n = 160) => (typeof v === "string" ? v.replace(/[^\x20-\x7e]/g, "?").slice(0, n) : null);

const models = await fetch(`${base}/models`, { headers });
const modelBody = await models.json().catch(() => null);
console.log(`GET /models -> HTTP ${models.status}`);
if (models.ok) {
  const ids = (modelBody?.data ?? []).map((m) => m.id).sort();
  console.log(`${ids.length} models. The one configured (${model}) is ${ids.includes(model) ? "available" : "NOT in the list"}.`);
  console.log(ids.join("\n"));
} else {
  console.log(`error type=${clean(modelBody?.error?.type)} code=${clean(modelBody?.error?.code)} message=${clean(modelBody?.error?.message)}`);
  process.exit(2);
}

const res = await fetch(`${base}/chat/completions`, {
  method: "POST",
  headers,
  body: JSON.stringify({ model, max_completion_tokens: 200, messages: [{ role: "system", content: "Answer in one short sentence." }, { role: "user", content: "Say that the connection works." }] }),
});
const body = await res.json().catch(() => null);
console.log(`\nPOST /chat/completions (${model}) -> HTTP ${res.status}`);
for (const h of ["retry-after", "x-ratelimit-limit-requests", "x-ratelimit-remaining-requests", "x-ratelimit-limit-tokens", "x-ratelimit-remaining-tokens"]) console.log(`${h}: ${res.headers.get(h) ?? "(absent)"}`);
if (!res.ok) {
  console.log(`error type=${clean(body?.error?.type)} code=${clean(body?.error?.code)} message=${clean(body?.error?.message)}`);
  process.exit(3);
}
const choice = body?.choices?.[0];
const text = choice?.message?.content ?? "";
console.log(`finish_reason: ${choice?.finish_reason}  usage: ${JSON.stringify(body?.usage && { prompt: body.usage.prompt_tokens, completion: body.usage.completion_tokens })}`);
console.log(`answer (${text.trim().length} chars): ${clean(text, 120)}`);
console.log(text.trim() ? "RESULT: works." : "RESULT: the answer was empty. A reasoning model can spend the whole cap thinking: the adapter turns the thinking down for gpt-oss and qwen models; for another reasoning model raise LLM_MAX_OUTPUT_TOKENS.");
