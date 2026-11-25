import type { FilterSettings } from "../filters/index.js";
import type { ClientFacts, ProjectFacts, ProjectReport, ReportCheck } from "../projects/index.js";
import { budgetUsd, evaluateStage1, evaluateStage2, firstExcludedKeyword } from "./matching.rules.js";
import type { MatchProfile } from "./matching.types.js";

export interface ReportInputs {
  project: ProjectFacts;
  client: ClientFacts | null;
  bidProfile: MatchProfile | null;
  aiProfile: MatchProfile | null;
  /** Skill ids that have at least one live basic (non-AI) template. */
  basicTemplateSkillIds: readonly number[];
  /** Skill ids that have at least one live AI template. */
  aiTemplateSkillIds: readonly number[];
  now: Date;
  maxAgeSeconds: number;
}

const languageName = (code: string | null): string => {
  if (!code) return "Unknown";
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
};

const countryName = (client: ClientFacts | null): string => client?.countryName ?? client?.countryCode ?? "Unknown";

/**
 * Bidman-style Project Report checklist. Re-evaluates the stored project against the account's filters *as they are
 * now*, so the report explains current settings rather than only the historical evaluation row.
 */
export function buildProjectReport(input: ReportInputs): ProjectReport {
  const { project, client, bidProfile, aiProfile, basicTemplateSkillIds, aiTemplateSkillIds, now, maxAgeSeconds } = input;
  const f: FilterSettings | null = bidProfile?.filters ?? null;
  const projectChecks: ReportCheck[] = [];
  const clientChecks: ReportCheck[] = [];
  const templateChecks: ReportCheck[] = [];

  const stage1 = bidProfile ? evaluateStage1(project, bidProfile, now, maxAgeSeconds) : null;
  const stage2 = bidProfile ? evaluateStage2(client, bidProfile) : null;
  const reasonCodes = new Set([...(stage1?.reasons.map((r) => r.code) ?? []), ...(stage2?.reasons.map((r) => r.code) ?? [])]);

  const typeLabel = project.type === "hourly" ? "Hourly" : "Fixed";
  const min = project.budgetMin;
  const max = project.budgetMax;
  const budgetStr =
    min != null && max != null
      ? `$${min.toLocaleString()} - $${max.toLocaleString()}`
      : min != null
        ? `$${min.toLocaleString()}+`
        : max != null
          ? `≤ $${max.toLocaleString()}`
          : "n/a";
  const threshold = f ? (project.type === "hourly" ? f.minHourlyUsd : f.minFixedUsd) : null;
  const usd = budgetUsd(project);
  const budgetOk = !reasonCodes.has("BUDGET_TOO_LOW") && !reasonCodes.has("BUDGET_UNCONVERTIBLE");
  projectChecks.push({
    ok: budgetOk,
    text:
      threshold == null
        ? `${typeLabel} Budget: ${budgetStr} ${project.currencyCode}`
        : `${typeLabel} Budget: ${budgetStr} ${project.currencyCode} (Minimum: ${threshold} USD${usd != null ? `, ≈ ${Math.round(usd)} USD` : ""})`,
  });

  projectChecks.push({ ok: !reasonCodes.has("LANGUAGE_EXCLUDED"), text: `Language: ${languageName(project.language)}` });
  projectChecks.push({ ok: !reasonCodes.has("CURRENCY_EXCLUDED"), text: `Currency: ${project.currencyCode}` });

  const aiEligible = (() => {
    if (!aiProfile) return false;
    const a1 = evaluateStage1(project, aiProfile, now, Number.MAX_SAFE_INTEGER);
    const a2 = evaluateStage2(client, aiProfile);
    return a1.pass && a2.pass;
  })();
  projectChecks.push({
    ok: aiEligible,
    text: aiEligible
      ? "AI Match: AI filters would match this project."
      : "AI Match: AI has not matched this project and your profiles.",
  });

  const matched = bidProfile ? project.skills.filter((s) => bidProfile.includedSkillIds.has(s.id)) : [];
  const excluded = bidProfile ? project.skills.filter((s) => bidProfile.excludedSkillIds.has(s.id)) : [];
  const skillsOk = !reasonCodes.has("NO_MATCHING_SKILL") && !reasonCodes.has("TOO_FEW_SKILLS") && !reasonCodes.has("LOW_SKILL_RATIO");
  const target = f?.minMatchingSkills ?? 1;
  projectChecks.push({
    ok: skillsOk,
    text:
      matched.length > 0
        ? `Skills Match: Included skills: ${matched.map((s) => s.name).join(", ")}; Has minimum number of included skills (Your target is ${target} and project contains ${matched.length} matching skill${matched.length === 1 ? "" : "s"}).`
        : "Skills Match: none of the project's skills is included on this account.",
  });

  projectChecks.push({
    ok: excluded.length === 0,
    text: excluded.length === 0 ? "No excluded skills." : `Excluded skills present: ${excluded.map((s) => s.name).join(", ")}.`,
  });

  if (f) {
    const titleHit = firstExcludedKeyword({ title: project.title, description: "" }, f.excludedKeywords.filter((k) => k.scope !== "description"));
    const descHit = firstExcludedKeyword({ title: "", description: project.description }, f.excludedKeywords.filter((k) => k.scope !== "title"));
    projectChecks.push({
      ok: !titleHit,
      text: titleHit ? `Excluded keyword in project title: "${titleHit.keyword}".` : "No excluded keyword in project title.",
    });
    projectChecks.push({
      ok: !descHit,
      text: descHit ? `Excluded keyword in project description: "${descHit.keyword}".` : "No excluded keyword in project description.",
    });
  } else {
    projectChecks.push({ ok: true, text: "No excluded keyword in project title." });
    projectChecks.push({ ok: true, text: "No excluded keyword in project description." });
  }

  if (!client) {
    clientChecks.push({ ok: false, text: "Client details are not available yet for this project." });
  } else if (f) {
    clientChecks.push({
      ok: !reasonCodes.has("COUNTRY_EXCLUDED") && !reasonCodes.has("COUNTRY_NOT_ALLOWED"),
      text: `Country: ${countryName(client)}`,
    });

    const rating = client.rating.entireHistory;
    if (f.minRating == null) {
      clientChecks.push({ ok: true, text: `Rating: ${rating == null ? "0" : rating.toFixed(2)} star (Does not matter)` });
    } else {
      clientChecks.push({
        ok: !reasonCodes.has("RATING_TOO_LOW") && !reasonCodes.has("CLIENT_UNRATED"),
        text: `Rating: ${rating == null ? "unrated" : `${rating.toFixed(2)} star`} (Minimum: ${f.minRating})`,
      });
    }

    const reviews = client.reviewCount.entireHistory;
    if (f.minClientReviews <= 0) {
      clientChecks.push({ ok: true, text: `Projects: ${reviews ?? "unknown"} (Does not matter)` });
    } else if (reviews === null) {
      clientChecks.push({ ok: true, text: `Projects: unknown (Minimum: ${f.minClientReviews}, skipped when unavailable)` });
    } else {
      clientChecks.push({
        ok: !reasonCodes.has("TOO_FEW_REVIEWS"),
        text: `Projects: ${reviews} (Minimum: ${f.minClientReviews})`,
      });
    }

    const payLabel = client.paymentVerified ? "Payment verified" : "Payment not verified";
    clientChecks.push({
      ok: !reasonCodes.has("PAYMENT_NOT_VERIFIED"),
      text: f.requirePaymentVerified ? payLabel : `${payLabel} (Does not matter)`,
    });
    const depLabel = client.depositMade ? "Deposit made" : "Deposit not made";
    clientChecks.push({
      ok: !reasonCodes.has("NO_DEPOSIT"),
      text: f.requireDepositMade ? depLabel : `${depLabel} (Does not matter)`,
    });
    const emailLabel = client.emailVerified ? "Email verified" : "Email not verified";
    clientChecks.push({
      ok: !reasonCodes.has("EMAIL_NOT_VERIFIED"),
      text: f.requireEmailVerified ? emailLabel : `${emailLabel} (Does not matter)`,
    });
  }

  const projectSkillIds = new Set(project.skills.map((s) => s.id));
  const hasBasic = basicTemplateSkillIds.some((id) => projectSkillIds.has(id));
  const hasAi = aiTemplateSkillIds.some((id) => projectSkillIds.has(id));
  templateChecks.push({
    ok: aiEligible,
    text: aiEligible
      ? "AI bids filters passed. BidPilot may generate an AI bid for this project."
      : "AI bids filters did not pass for this project.",
  });
  templateChecks.push({
    ok: hasAi,
    text: hasAi ? "AI templates saved for skills in this project." : "No AI templates saved for skills in this project.",
  });
  templateChecks.push({
    ok: hasBasic,
    text: hasBasic ? "Non AI templates saved for skills in this project." : "No non-AI templates saved for skills in this project.",
  });

  return {
    sections: { project: projectChecks, client: clientChecks, templates: templateChecks },
    footer:
      "AI only matches when you have enabled AI matching, all filters are passed, and the project is posted while your auto bidding is active.",
  };
}
