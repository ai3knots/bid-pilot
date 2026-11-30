export { MatchingService, type Stage1Summary } from "./matching.service.js";
export { MatchingRepository } from "./matching.repository.js";
export { evaluateStage1, evaluateStage2, budgetUsd, firstExcludedKeyword, projectAgeSeconds, BLOCKED_UPGRADES, SUPPORTED_TYPES } from "./matching.rules.js";
export { detectOnSite, type OnSiteVerdict } from "./matching.onsite.js";
export { buildProjectReport } from "./matching.report.js";
export type { ReportInputs } from "./matching.report.js";
export { REASON } from "./matching.types.js";
export type { EvaluationRow, MatchProfile, Reason, ReasonCode, Stage1Result, Stage2Result } from "./matching.types.js";
