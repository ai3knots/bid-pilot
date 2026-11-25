export interface SkillRef {
  skillId: number;
  name: string;
}

/**
 * What is missing for an account to bid well, from the skills autobid would use (included and switched on). A skill with no
 * template gets an empty paragraph; one with no AI template falls back to a template bid (the "fix your templates" and
 * "fix your AI templates" notices on the reference home page).
 */
export interface SetupChecks {
  includedSkills: number;
  withoutTemplate: { count: number; skills: SkillRef[] };
  withoutAiTemplate: { count: number; skills: SkillRef[] };
  /** True when every included skill has both kinds of template. */
  ready: boolean;
}
