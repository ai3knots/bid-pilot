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

const skills = await api("GET", "/accounts/1/skills");
const idOf = Object.fromEntries(skills.map((s) => [s.name, s.skillId]));

const desired = [
  {
    name: "Full-Stack Web",
    names: [
      "CSS",
      "HTML",
      "JavaScript",
      "MongoDB",
      "Node.js",
      "PHP",
      "PostgreSQL",
      "React.js",
      "React.js Framework",
      "RESTful API",
      "Typescript",
      "Web Development",
    ],
  },
  {
    name: "Conversational AI / Voice Agents",
    names: ["AI Automation", "AI Chatbot Development", "Artificial Intelligence"],
  },
  {
    name: "Automation & Scraping",
    names: ["Python", "Workflow Automation"],
  },
  {
    name: "SEO & Discovery",
    names: ["SEO"],
  },
];

const existing = await api("GET", "/accounts/1/skill-sets?pageSize=100");
for (const s of existing) {
  await api("DELETE", `/accounts/1/skill-sets/${s.id}`);
}

const created = [];
for (const set of desired) {
  const skillIds = set.names.map((n) => idOf[n]).filter(Boolean);
  if (!skillIds.length) continue;
  const row = await api("POST", "/accounts/1/skill-sets", { name: set.name, skillIds });
  created.push({ id: row.id, name: row.name, skills: row.skills.map((x) => x.name) });
}

// Ensure AI showcase template + AI template include the 3 AI skills
const aiSkillIds = ["AI Automation", "AI Chatbot Development", "Artificial Intelligence"].map((n) => idOf[n]).filter(Boolean);
const templates = await api("GET", "/accounts/1/templates?pageSize=100");
for (const t of templates) {
  if (!(t.content ?? "").includes("conversational and voice")) continue;
  await api("PUT", `/accounts/1/templates/${t.id}`, {
    categoryId: t.categoryId,
    content: t.content,
    skillIds: aiSkillIds,
  });
}
const aiTemplates = await api("GET", "/accounts/1/ai-templates?pageSize=100");
for (const t of aiTemplates) {
  if (!(t.content ?? "").toLowerCase().includes("conversational ai and voice")) continue;
  await api("PUT", `/accounts/1/ai-templates/${t.id}`, {
    wordCount: t.wordCount,
    content: t.content,
    portfolioLinks: t.portfolioLinks ?? [],
    skillIds: aiSkillIds,
  });
}

const summaryPath = path.join(backendRoot, "scripts", "setup-account-summary.json");
const summary = JSON.parse(fs.readFileSync(summaryPath, "utf8"));
summary.skillSets = created;
summary.setupChecks = await api("GET", "/accounts/1/setup-checks");
fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ skillSets: created, setupChecks: summary.setupChecks }, null, 2));
