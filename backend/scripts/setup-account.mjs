/**
 * Production-ready account setup via /api/v1 (session cookie).
 * Loads ADMIN_* from .env.local — never prints secrets or tokens.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(root, "..");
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

const BASE = process.env.API_BASE ?? "http://127.0.0.1:3000/api/v1";
const email = process.env.ADMIN_EMAIL;
const password = process.env.ADMIN_PASSWORD;
if (!email || !password) throw new Error("ADMIN_EMAIL / ADMIN_PASSWORD missing");

let cookie = "";
const summary = {
  account: null,
  skills: { total: 0, included: 0, enabled: 0 },
  skillSets: [],
  categories: [],
  templates: [],
  aiTemplates: [],
  pricing: null,
  priceRules: [],
  periodRules: [],
  filtersBid: null,
  filtersAi: null,
  autobid: null,
  setupChecks: null,
  errors: [],
};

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
  if (!cookie) {
    const sc = res.headers.get("set-cookie");
    if (sc) {
      const m = sc.match(/bp_sid=[^;]+/);
      if (m) cookie = m[0];
    }
  }
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  if (!res.ok) {
    const msg = json?.error?.message ?? json?.message ?? JSON.stringify(json?.error ?? json)?.slice(0, 300) ?? res.statusText;
    const err = new Error(`${method} ${urlPath} → ${res.status}: ${msg}`);
    err.status = res.status;
    err.body = json;
    throw err;
  }
  if (json && typeof json === "object" && "data" in json) return json.data;
  return json;
}

function rowsOf(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload?.rows)) return payload.rows;
  return [];
}

function matchAny(name, words) {
  const n = name.toLowerCase();
  return words.some((w) => n.includes(w));
}

const GROUPS = [
  {
    name: "Full-Stack Web",
    words: [
      "php", "javascript", "typescript", "react", "node", "express", "next", "vue", "angular", "html", "css", "sass",
      "laravel", "wordpress", "mysql", "postgres", "mongodb", "django", "flask", "fastapi", "api", "web develop",
      "full stack", "fullstack", "bootstrap", "tailwind", "shopify", "woocommerce", "dotnet", ".net", "java", "spring",
      "ruby", "rails", "graphql", "rest", "ajax", "jquery", "sql", "redis", "docker", "aws", "azure", "firebase",
    ],
  },
  {
    name: "Conversational AI / Voice Agents",
    words: [
      "chatbot", "chat gpt", "chatgpt", "openai", "llm", "gpt", "ai ", " artificial", "nlp", "natural language",
      "voice", "speech", "dialogflow", "rasa", "bot", "conversational", "prompt", "machine learning", "deep learning",
      "tensorflow", "pytorch", "agent", "whisper", "tts", "stt", "langchain", "rag",
    ],
  },
  {
    name: "Automation & Scraping",
    words: [
      "python", "scrap", "crawl", "selenium", "playwright", "puppeteer", "automat", "zapier", "make.com", "n8n",
      "beautifulsoup", "scrapy", "data extract", "web scrap", "browser automat", "script", "etl", "pipeline",
      "excel", "spreadsheet", "google sheets", "power automate",
    ],
  },
];

function assignGroups(skills) {
  const buckets = Object.fromEntries(GROUPS.map((g) => [g.name, []]));
  const other = [];
  for (const s of skills) {
    let placed = false;
    for (const g of GROUPS) {
      if (matchAny(s.name, g.words)) {
        buckets[g.name].push(s);
        placed = true;
        break;
      }
    }
    if (!placed) other.push(s);
  }
  if (other.length) buckets["Core Specialties (Other)"] = other;
  return buckets;
}

async function safe(label, fn) {
  try {
    return await fn();
  } catch (e) {
    summary.errors.push({ step: label, message: e.message, details: e.body?.error ?? undefined });
    console.error(`! ${label}: ${e.message}`);
    return null;
  }
}

async function main() {
  console.log("Logging in…");
  await api("POST", "/auth/login", { email, password, rememberMe: true });
  if (!cookie) throw new Error("No session cookie after login");

  const accounts = rowsOf(await api("GET", "/accounts"));
  const account = accounts[0];
  if (!account?.id) throw new Error("No Freelancer account found");
  const id = account.id;
  summary.account = {
    id,
    label: account.label,
    status: account.status,
    executionMode: account.executionMode,
    freelancerUsername: account.freelancerUsername ?? account.username ?? null,
    tokenDaysLeft: account.tokenDaysLeft ?? account.tokenExpiresInDays ?? null,
  };
  console.log(`Account #${id} "${account.label}" status=${account.status} mode=${account.executionMode}`);

  // Sync skills from Freelancer
  console.log("Syncing skills…");
  await safe("skills.sync", () => api("POST", `/accounts/${id}/skills/sync`));

  let skills = rowsOf(await api("GET", `/accounts/${id}/skills`));
  summary.skills.total = skills.length;
  summary.skills.before = skills.map((s) => ({ skillId: s.skillId, name: s.name, state: s.state, enabled: s.enabled, source: s.source }));

  // Ensure all profile skills are included + enabled
  const toEnable = skills.map((s) => s.skillId);
  if (toEnable.length) {
    await safe("skills.bulk", () =>
      api("PATCH", `/accounts/${id}/skills`, { skillIds: "all", enabled: true, state: "included" }),
    );
  }
  skills = rowsOf(await api("GET", `/accounts/${id}/skills`));
  summary.skills.included = skills.filter((s) => s.state === "included").length;
  summary.skills.enabled = skills.filter((s) => s.enabled).length;
  summary.skills.names = skills.map((s) => s.name);
  console.log(`Skills: ${skills.length} total, ${summary.skills.enabled} enabled`);

  // Skill sets
  console.log("Creating skill sets…");
  const setList = rowsOf(await api("GET", `/accounts/${id}/skill-sets?pageSize=100`));
  for (const s of setList) {
    await safe(`skill-sets.delete.${s.id}`, () => api("DELETE", `/accounts/${id}/skill-sets/${s.id}`));
  }
  const buckets = assignGroups(skills.filter((s) => s.state === "included"));
  for (const [name, members] of Object.entries(buckets)) {
    if (!members.length) continue;
    const skillIds = members.map((m) => m.skillId);
    const created = await safe(`skill-sets.${name}`, () =>
      api("POST", `/accounts/${id}/skill-sets`, { name, skillIds }),
    );
    if (created) {
      summary.skillSets.push({ name, count: skillIds.length, skills: members.map((m) => m.name) });
      console.log(`  + ${name}: ${skillIds.length} skills`);
    }
  }

  // Template categories
  console.log("Ensuring template categories…");
  let catList = rowsOf(await safe("categories.list", () => api("GET", `/accounts/${id}/template-categories`)));
  if (!catList.length) {
    await safe("categories.defaults", () => api("POST", `/accounts/${id}/template-categories/defaults`));
    catList = rowsOf(await api("GET", `/accounts/${id}/template-categories`));
  }
  if (!catList.length) {
    for (const name of ["Greeting", "Introduction", "Skill Showcase", "Portfolio", "Closing Line"]) {
      const c = await safe(`categories.create.${name}`, () =>
        api("POST", `/accounts/${id}/template-categories`, { name, includeInEveryBid: true }),
      );
      if (c) catList.push(c);
    }
  }
  summary.categories = catList.map((c) => ({ id: c.id, name: c.name, priority: c.priority, includeInEveryBid: c.includeInEveryBid }));

  const byName = Object.fromEntries(catList.map((c) => [c.name.toLowerCase(), c]));
  const greeting = byName.greeting;
  const intro = byName.introduction;
  const showcase = byName["skill showcase"];
  const closing = byName["closing line"];

  // Clear existing templates (replace with clean set)
  console.log("Replacing standard templates…");
  const tplRows = rowsOf(await safe("templates.list", () => api("GET", `/accounts/${id}/templates?pageSize=100`)));
  for (const t of tplRows) {
    await safe(`templates.delete.${t.id}`, () => api("DELETE", `/accounts/${id}/templates/${t.id}`));
  }

  const allSkillIds = skills.filter((s) => s.state === "included").map((s) => s.skillId);
  const webIds = (buckets["Full-Stack Web"] ?? []).map((s) => s.skillId);
  const aiIds = (buckets["Conversational AI / Voice Agents"] ?? []).map((s) => s.skillId);
  const autoIds = (buckets["Automation & Scraping"] ?? []).map((s) => s.skillId);

  const templateSpecs = [];
  if (greeting) {
    templateSpecs.push({
      label: "Greeting",
      categoryId: greeting.id,
      skillIds: allSkillIds.slice(0, 200),
      content:
        "Hi {{owner_first_name}},\n\nI reviewed {{project_title}} and I can help you deliver this cleanly and on time.",
    });
  }
  if (intro) {
    templateSpecs.push({
      label: "Introduction — general",
      categoryId: intro.id,
      skillIds: allSkillIds.slice(0, 200),
      content:
        "I am a full-stack engineer focused on reliable delivery. For {{project_title}}, I will clarify scope quickly, share a concrete plan, and keep communication tight throughout.",
    });
  }
  if (showcase && webIds.length) {
    templateSpecs.push({
      label: "Skill Showcase — Full-Stack Web",
      categoryId: showcase.id,
      skillIds: webIds.slice(0, 200),
      content:
        "Relevant strengths for this work: {{matching_job_skills}}. I regularly ship production web apps (APIs, databases, auth, and polished UI) and can move from requirements to a working MVP without hand-holding.",
    });
  }
  if (showcase && aiIds.length) {
    templateSpecs.push({
      label: "Skill Showcase — Conversational AI",
      categoryId: showcase.id,
      skillIds: aiIds.slice(0, 200),
      content:
        "I build conversational and voice agent systems that stay grounded in real product goals. For {{project_title}}, I can design the flow, tool/API wiring, and evaluation so responses stay accurate and useful. Matching skills: {{matching_job_skills}}.",
    });
  }
  if (showcase && autoIds.length) {
    templateSpecs.push({
      label: "Skill Showcase — Automation & Scraping",
      categoryId: showcase.id,
      skillIds: autoIds.slice(0, 200),
      content:
        "I specialize in robust automation and data pipelines (scraping, browser automation, integrations). I design for retries, rate limits, and maintainability so the job keeps running after handoff. Matching skills: {{matching_job_skills}}.",
    });
  }
  if (closing) {
    templateSpecs.push({
      label: "Closing",
      categoryId: closing.id,
      skillIds: allSkillIds.slice(0, 200),
      content:
        "If this sounds like a fit, I can start as soon as we align on milestones. Happy to answer any questions about approach or timeline.\n\nBest regards",
    });
  }

  for (const spec of templateSpecs) {
    if (!spec.skillIds.length) continue;
    const created = await safe(`templates.${spec.label}`, () =>
      api("POST", `/accounts/${id}/templates`, {
        categoryId: spec.categoryId,
        content: spec.content,
        skillIds: spec.skillIds,
      }),
    );
    if (created) {
      summary.templates.push({ id: created.id, label: spec.label, categoryId: spec.categoryId, skillCount: spec.skillIds.length });
      console.log(`  + template: ${spec.label}`);
    }
  }

  // AI templates via wizard → create (a few domain-focused ones covering all skills)
  console.log("Creating AI templates…");
  const aiRows = rowsOf(await safe("ai.list", () => api("GET", `/accounts/${id}/ai-templates?pageSize=100`)));
  for (const t of aiRows) {
    await safe(`ai.delete.${t.id}`, () => api("DELETE", `/accounts/${id}/ai-templates/${t.id}`));
  }

  const aiSpecs = [
    {
      label: "General / Full-Stack",
      skillIds: (webIds.length ? webIds : allSkillIds).slice(0, 200),
      wordCount: 180,
      experience:
        "Full-stack web development: modern frontend (React/TypeScript), Node/PHP backends, SQL databases, authentication, payments, and production deployment. Strong at turning vague briefs into shippable MVPs with clear milestones.",
    },
    {
      label: "Conversational AI / Voice",
      skillIds: (aiIds.length ? aiIds : allSkillIds).slice(0, 200),
      wordCount: 200,
      experience:
        "Conversational AI and voice agents: LLM app design, retrieval-augmented answers, tool calling, dialog flows, evaluation, and safe production rollout. Comfortable integrating with APIs, CRMs, and telephony when needed.",
    },
    {
      label: "Automation & Scraping",
      skillIds: (autoIds.length ? autoIds : allSkillIds).slice(0, 200),
      wordCount: 170,
      experience:
        "Automation and data extraction: Python, browser automation, scrapers with anti-bot resilience, scheduling, and clean structured outputs. Focus on reliability, logging, and documentation so clients can operate the system after delivery.",
    },
  ];

  // Ensure every included skill is on at least one AI template
  const covered = new Set();
  for (const spec of aiSpecs) {
    const wizard = await safe(`ai.wizard.${spec.label}`, () =>
      api("POST", `/accounts/${id}/ai-templates/wizard`, {
        kind: "individual",
        yearsOfExperience: 6,
        experience: spec.experience,
        closingName: "Khizar",
        wordCount: spec.wordCount,
        portfolioLinks: [],
      }),
    );
    if (!wizard) continue;
    const created = await safe(`ai.create.${spec.label}`, () =>
      api("POST", `/accounts/${id}/ai-templates`, {
        wordCount: wizard.wordCount,
        content: wizard.content,
        portfolioLinks: wizard.portfolioLinks ?? [],
        skillIds: spec.skillIds,
      }),
    );
    if (created) {
      for (const sid of spec.skillIds) covered.add(sid);
      summary.aiTemplates.push({ id: created.id, label: spec.label, wordCount: created.wordCount, skillCount: spec.skillIds.length });
      console.log(`  + AI template: ${spec.label} (${spec.skillIds.length} skills)`);
    }
  }

  const uncovered = allSkillIds.filter((sid) => !covered.has(sid));
  if (uncovered.length) {
    const wizard = await safe("ai.wizard.catchAll", () =>
      api("POST", `/accounts/${id}/ai-templates/wizard`, {
        kind: "individual",
        yearsOfExperience: 6,
        experience:
          "Broad freelance delivery across web, automation, and AI-assisted products. I prioritize clarity, working software, and honest timelines.",
        closingName: "Khizar",
        wordCount: 160,
        portfolioLinks: [],
      }),
    );
    if (wizard) {
      const created = await safe("ai.create.catchAll", () =>
        api("POST", `/accounts/${id}/ai-templates`, {
          wordCount: wizard.wordCount,
          content: wizard.content,
          portfolioLinks: [],
          skillIds: uncovered.slice(0, 200),
        }),
      );
      if (created) {
        summary.aiTemplates.push({ id: created.id, label: "Additional Skills Coverage", wordCount: created.wordCount, skillCount: uncovered.length });
        console.log(`  + AI template: Additional Skills Coverage (${uncovered.length} skills)`);
      }
    }
  }

  // Pricing
  console.log("Configuring pricing & period rules…");
  const pricing = await safe("pricing.put", () =>
    api("PUT", `/accounts/${id}/pricing`, { lowerPct: 92, higherPct: 100, defaultPeriodDays: 7 }),
  );
  summary.pricing = pricing;

  const priceRules = await safe("price-rules", () =>
    api("PUT", `/accounts/${id}/pricing/price-rules`, {
      rules: [
        { projectType: "fixed", budgetMinUsd: 0, budgetMaxUsd: 49.99, priceUsd: 35 },
        { projectType: "fixed", budgetMinUsd: 50, budgetMaxUsd: 149.99, priceUsd: 95 },
        { projectType: "fixed", budgetMinUsd: 150, budgetMaxUsd: 499.99, priceUsd: 280 },
        { projectType: "fixed", budgetMinUsd: 500, budgetMaxUsd: 1499.99, priceUsd: 850 },
        { projectType: "fixed", budgetMinUsd: 1500, budgetMaxUsd: 100000, priceUsd: 1800 },
        { projectType: "hourly", budgetMinUsd: 0, budgetMaxUsd: 14.99, priceUsd: 18 },
        { projectType: "hourly", budgetMinUsd: 15, budgetMaxUsd: 29.99, priceUsd: 28 },
        { projectType: "hourly", budgetMinUsd: 30, budgetMaxUsd: 100000, priceUsd: 45 },
      ],
    }),
  );
  summary.priceRules = priceRules ?? [];

  const periodRules = await safe("period-rules", () =>
    api("PUT", `/accounts/${id}/pricing/period-rules`, {
      rules: [
        { lowerPriceUsd: 0, higherPriceUsd: 99.99, days: 3 },
        { lowerPriceUsd: 100, higherPriceUsd: 299.99, days: 5 },
        { lowerPriceUsd: 300, higherPriceUsd: 799.99, days: 10 },
        { lowerPriceUsd: 800, higherPriceUsd: 1999.99, days: 14 },
        { lowerPriceUsd: 2000, higherPriceUsd: 100000, days: 21 },
      ],
    }),
  );
  summary.periodRules = periodRules ?? [];

  // Filters
  console.log("Configuring filters…");
  const bidFilters = await safe("filters.bid", () =>
    api("PUT", `/accounts/${id}/filters/bid`, {
      includeCountries: [],
      excludeCountries: [],
      requirePaymentVerified: true,
      requireEmailVerified: true,
      requireDepositMade: false,
      requireIdentityVerified: false,
      minRating: 4.0,
      ratingWindow: "entire_history",
      allowUnratedClients: false,
      minFixedUsd: 40,
      minHourlyUsd: 15,
      minMatchingSkills: 1,
      minMatchRatio: 0,
      excludeLanguages: [],
      excludeCurrencies: ["INR"],
      excludedKeywords: [
        { keyword: "nda", scope: "both" },
        { keyword: "unpaid", scope: "both" },
        { keyword: "test project", scope: "title" },
      ],
      blockedClientUsernames: [],
      minClientReviews: 1,
      inheritFields: [],
    }),
  );
  summary.filtersBid = bidFilters && {
    requirePaymentVerified: bidFilters.requirePaymentVerified,
    requireEmailVerified: bidFilters.requireEmailVerified,
    minRating: bidFilters.minRating,
    minFixedUsd: bidFilters.minFixedUsd,
    minHourlyUsd: bidFilters.minHourlyUsd,
    minClientReviews: bidFilters.minClientReviews,
    excludeCurrencies: bidFilters.excludeCurrencies,
    excludedKeywords: bidFilters.excludedKeywords,
  };

  const aiFilters = await safe("filters.ai", () =>
    api("PUT", `/accounts/${id}/filters/ai`, {
      includeCountries: [],
      excludeCountries: [],
      requirePaymentVerified: true,
      requireEmailVerified: true,
      requireDepositMade: false,
      requireIdentityVerified: false,
      minRating: 4.2,
      ratingWindow: "entire_history",
      allowUnratedClients: false,
      minFixedUsd: 75,
      minHourlyUsd: 20,
      minMatchingSkills: 1,
      minMatchRatio: 0,
      excludeLanguages: [],
      excludeCurrencies: ["INR"],
      excludedKeywords: [],
      blockedClientUsernames: [],
      minClientReviews: 2,
      inheritFields: ["payment", "email", "countries", "rating"],
    }),
  );
  summary.filtersAi = aiFilters && {
    minRating: aiFilters.minRating,
    minFixedUsd: aiFilters.minFixedUsd,
    minHourlyUsd: aiFilters.minHourlyUsd,
    inheritFields: aiFilters.inheritFields,
  };

  // Autobid safe defaults, disabled
  console.log("Configuring autobid (disabled)…");
  await safe("account.patch", () => api("PATCH", `/accounts/${id}`, { executionMode: "auto", status: "active" }));
  const autobid = await safe("autobid", () =>
    api("PUT", `/accounts/${id}/autobid`, {
      enabled: false,
      delaySeconds: 45,
      intervalSeconds: 90,
      timeLimitMinutes: 180,
      bidsLimit: 25,
    }),
  );
  summary.autobid = autobid;

  summary.setupChecks = await safe("setup-checks", () => api("GET", `/accounts/${id}/setup-checks`));

  const outPath = path.join(backendRoot, "scripts", "setup-account-summary.json");
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));
  console.log(`\nDone. Summary written to scripts/setup-account-summary.json`);
  console.log(`Errors: ${summary.errors.length}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
