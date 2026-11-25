import type { AiTemplatesService } from "../ai-templates/index.js";
import type { SkillsService } from "../skills/index.js";
import type { TemplatesService } from "../templates/index.js";
import type { SetupChecks } from "./setup-checks.types.js";

export class SetupChecksService {
  constructor(
    private readonly skills: SkillsService,
    private readonly templates: TemplatesService,
    private readonly aiTemplates: AiTemplatesService,
  ) {}

  async check(accountId: number): Promise<SetupChecks> {
    const [skills, withTemplate, withAiTemplate] = await Promise.all([this.skills.list(accountId), this.templates.skillIdsWithTemplates(accountId), this.aiTemplates.skillIdsWithTemplates(accountId)]);
    const used = skills.filter((s) => s.state === "included" && s.enabled).sort((a, b) => a.name.localeCompare(b.name));
    const covered = new Set(withTemplate);
    const aiCovered = new Set(withAiTemplate);
    const missing = (has: Set<number>) => used.filter((s) => !has.has(s.skillId)).map((s) => ({ skillId: s.skillId, name: s.name }));
    const withoutTemplate = missing(covered);
    const withoutAiTemplate = missing(aiCovered);
    return {
      includedSkills: used.length,
      withoutTemplate: { count: withoutTemplate.length, skills: withoutTemplate },
      withoutAiTemplate: { count: withoutAiTemplate.length, skills: withoutAiTemplate },
      ready: used.length > 0 && !withoutTemplate.length && !withoutAiTemplate.length,
    };
  }
}
