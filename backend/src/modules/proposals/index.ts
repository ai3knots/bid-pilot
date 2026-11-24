export { assembleProposal, selectSkill } from "./assemble.js";
export type { AccountSkill, AssembleInput, AssembleResult, CategoryInput, ProjectSkill, SkillSelection, TemplateInput } from "./assemble.js";
export { checkProposalQuality, countWords, normalizeLink, similarity } from "./quality.js";
export type { IssueCode, QualityIssue, QualityOptions, QualityResult } from "./quality.js";
export { AI_WILDCARDS, BASIC_WILDCARDS, WILDCARD_KEYS, WILDCARD_LABELS, findWildcards, resolveWildcards } from "./wildcards.js";
export type { ResolveOptions, ResolveResult, WildcardContext, WildcardKey } from "./wildcards.js";
