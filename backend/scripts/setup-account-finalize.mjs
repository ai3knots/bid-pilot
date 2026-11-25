import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const f of [".env", ".env.keys", ".env.local"]) {
  const p = path.join(backendRoot, f);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!process.env[m[1]]) process.env[m[1]] = v;
  }
}

const BASE = "http://127.0.0.1:3000/api/v1";
let cookie = "";
async function api(method, urlPath, body) {
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers: {
      Accept: "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const set = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  for (const c of set) {
    const part = c.split(";")[0];
    if (part.startsWith("bp_sid=")) cookie = part;
  }
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${urlPath} → ${res.status}: ${JSON.stringify(json.error ?? json)}`);
  return json.data;
}

await api("POST", "/auth/login", { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD, rememberMe: true });

const acct = await api("GET", "/accounts/1");
if (acct.label === "string") {
  await api("PATCH", "/accounts/1", { label: `FLN #${acct.freelancerUserId}` });
}

const skills = await api("GET", "/accounts/1/skills");
const byName = Object.fromEntries(skills.map((s) => [s.name, s.skillId]));

const sets = await api("GET", "/accounts/1/skill-sets?pageSize=100");
const aiSet = sets.find((s) => s.name.startsWith("Conversational"));
const other = sets.find((s) => s.name.includes("Other") || s.name.includes("SEO"));
if (aiSet) {
  const aiFull = await api("GET", `/accounts/1/skill-sets/${aiSet.id}`);
  const ids = [...new Set([...(aiFull.skillIds ?? []), byName["Artificial Intelligence"]].filter(Boolean))];
  await api("PUT", `/accounts/1/skill-sets/${aiSet.id}`, { name: aiFull.name, skillIds: ids });
}
if (other) {
  const otherFull = await api("GET", `/accounts/1/skill-sets/${other.id}`);
  const ids = (otherFull.skillIds ?? []).filter((id) => id !== byName["Artificial Intelligence"]);
  if (ids.length) await api("PUT", `/accounts/1/skill-sets/${other.id}`, { name: "SEO & Discovery", skillIds: ids });
  else await api("DELETE", `/accounts/1/skill-sets/${other.id}`);
}

// Also attach Artificial Intelligence to Conversational AI template + AI template
const templates = await api("GET", "/accounts/1/templates?pageSize=100");
const showcaseAi = templates.find((t) => (t.content ?? "").includes("conversational and voice"));
if (showcaseAi && byName["Artificial Intelligence"]) {
  const full = await api("GET", `/accounts/1/templates/${showcaseAi.id}`);
  const skillIds = [...new Set([...(full.skillIds ?? []), byName["Artificial Intelligence"]])];
  await api("PUT", `/accounts/1/templates/${showcaseAi.id}`, {
    categoryId: full.categoryId,
    content: full.content,
    skillIds,
  });
}

const aiTemplates = await api("GET", "/accounts/1/ai-templates?pageSize=100");
const aiTpl = aiTemplates.find((t) => (t.content ?? "").toLowerCase().includes("conversational ai"));
const catchAll = aiTemplates.find((t) => (t.content ?? "").toLowerCase().includes("broad freelance"));
if (aiTpl && byName["Artificial Intelligence"]) {
  const full = await api("GET", `/accounts/1/ai-templates/${aiTpl.id}`);
  const skillIds = [...new Set([...(full.skillIds ?? []), byName["Artificial Intelligence"]])];
  await api("PUT", `/accounts/1/ai-templates/${aiTpl.id}`, {
    wordCount: full.wordCount,
    content: full.content,
    portfolioLinks: full.portfolioLinks ?? [],
    skillIds,
  });
}
if (catchAll && byName["Artificial Intelligence"]) {
  const full = await api("GET", `/accounts/1/ai-templates/${catchAll.id}`);
  const skillIds = (full.skillIds ?? []).filter((id) => id !== byName["Artificial Intelligence"]);
  if (skillIds.length) {
    await api("PUT", `/accounts/1/ai-templates/${catchAll.id}`, {
      wordCount: full.wordCount,
      content: full.content,
      portfolioLinks: full.portfolioLinks ?? [],
      skillIds,
    });
  }
}

const refreshed = await api("GET", "/accounts/1");
const sets2 = await api("GET", "/accounts/1/skill-sets?pageSize=100");
const out = {
  account: {
    id: refreshed.id,
    label: refreshed.label,
    status: refreshed.status,
    executionMode: refreshed.executionMode,
    freelancerUserId: refreshed.freelancerUserId,
    autobidEnabled: refreshed.autobidEnabled,
    bidAllowancePerMonth: refreshed.bidAllowancePerMonth,
    allowanceResetDay: refreshed.allowanceResetDay,
    showExcludedSkillsInSearch: refreshed.showExcludedSkillsInSearch,
    token: refreshed.token
      ? {
          kind: refreshed.token.kind,
          daysLeft: refreshed.token.daysLeft,
          expired: refreshed.token.expired,
          expiringSoon: refreshed.token.expiringSoon,
        }
      : null,
  },
  skillSets: [],
  setupChecks: await api("GET", "/accounts/1/setup-checks"),
  filtersBid: await api("GET", "/accounts/1/filters/bid"),
  filtersAi: await api("GET", "/accounts/1/filters/ai"),
  pricing: await api("GET", "/accounts/1/pricing"),
  priceRules: await api("GET", "/accounts/1/pricing/price-rules"),
  periodRules: await api("GET", "/accounts/1/pricing/period-rules"),
  autobid: await api("GET", "/accounts/1/autobid"),
  categories: await api("GET", "/accounts/1/template-categories"),
  templates: (await api("GET", "/accounts/1/templates?pageSize=100")).map((t) => ({
    id: t.id,
    categoryId: t.categoryId,
    skillCount: (t.skillIds ?? []).length,
    content: t.content,
  })),
  aiTemplates: (await api("GET", "/accounts/1/ai-templates?pageSize=100")).map((t) => ({
    id: t.id,
    wordCount: t.wordCount,
    skillCount: (t.skillIds ?? []).length,
    contentPreview: String(t.content).slice(0, 180) + "…",
  })),
  skills: skills.map((s) => ({ skillId: s.skillId, name: s.name, enabled: s.enabled, state: s.state })),
};
for (const s of sets2) {
  const full = await api("GET", `/accounts/1/skill-sets/${s.id}`);
  out.skillSets.push({
    id: full.id,
    name: full.name,
    skills: (full.skills ?? []).map((x) => x.name),
  });
}

fs.writeFileSync(path.join(backendRoot, "scripts", "setup-account-summary.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ account: out.account, skillSets: out.skillSets, setupChecks: out.setupChecks, autobidEnabled: out.autobid.enabled }, null, 2));
