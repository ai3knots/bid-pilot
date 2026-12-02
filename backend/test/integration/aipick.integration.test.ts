import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FakeLlm, llmFailure } from "../helpers/fakeLlm.js";
import { startWorld, type World } from "../helpers/world.js";

const llm = new FakeLlm();
let w: World;
const PHP = { id: 3, name: "PHP" };
const MYSQL = { id: 9, name: "MySQL" };
const PYTHON = { id: 14, name: "Python" };
const A = () => `/api/v1/accounts/${w.accountId}`;
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await w.pool.query(sql, params)).rows[0] as T;
const bidFor = (freelancerId: number) => one<{ kind: string; ai_template_id: string | null; skill_id: string | null } | undefined>("SELECT kind, ai_template_id, skill_id FROM bids WHERE account_id = $1 AND freelancer_project_id = $2", [w.accountId, freelancerId]);
const place = (projectId: number, body: object = {}) => w.api.post(`${A()}/projects/${projectId}/bids`).send(body);

let pythonTemplate: number;
let webTemplate: number;
const makeTemplate = async (skillIds: number[]) => (await w.container.services.aiTemplates.create(w.accountId, { wordCount: 60, skillIds, portfolioLinks: [], content: "Write warmly about {{project_title}} using {{matching_job_skills}}." })).id;

beforeAll(async () => {
  // The world's account has PHP, MySQL and Python switched on; its basic templates cover PHP and MySQL only.
  w = await startWorld({ llm }, 51_000_000);
  pythonTemplate = await makeTemplate([PYTHON.id]);
  webTemplate = await makeTemplate([PHP.id, MYSQL.id]);
}, 240_000);

afterAll(async () => {
  await w.stop();
});

beforeEach(() => {
  llm.script = [];
});

describe("which AI template writes a bid", () => {
  it("is the one covering the most of the project's skills, on every project, and the bid is written around a skill it covers", async () => {
    for (let i = 0; i < 6; i++) {
      const m = await w.match({ project: { jobs: [PYTHON, PHP, MYSQL] } });
      expect((await place(m.projectId)).status).toBe(201);
      const bid = (await bidFor(m.freelancerId))!;
      expect(Number(bid.ai_template_id)).toBe(webTemplate);
      expect([PHP.id, MYSQL.id]).toContain(Number(bid.skill_id));
    }
  });

  it("is the only one that fits when the project has just its skill", async () => {
    const m = await w.match({ project: { jobs: [PYTHON] } });
    await place(m.projectId);
    expect(Number((await bidFor(m.freelancerId))!.ai_template_id)).toBe(pythonTemplate);
  });
});

describe("a skill without a template no longer decides the bid", () => {
  beforeAll(async () => {
    await w.container.services.aiTemplates.remove(w.accountId, webTemplate); // only Python has an AI template now
  });

  it("the covered skill is always the one drawn, so every such project gets an AI bid", async () => {
    for (let i = 0; i < 6; i++) {
      const m = await w.match({ project: { jobs: [PHP, PYTHON] } });
      expect((await place(m.projectId)).status).toBe(201);
      const bid = (await bidFor(m.freelancerId))!;
      expect(bid.kind).toBe("ai");
      expect(Number(bid.skill_id)).toBe(PYTHON.id);
    }
  });

  it("if the AI then fails and its skill has no basic template, the template bid is written around a skill that has one", async () => {
    const m = await w.match({ project: { jobs: [PHP, PYTHON] } });
    llm.script = [llmFailure(503, true)];
    const res = await place(m.projectId);
    expect(res.status).toBe(201);
    const bid = (await bidFor(m.freelancerId))!;
    expect(bid.kind).toBe("basic");
    expect(Number(bid.skill_id)).toBe(PHP.id);
  });

  it("a skill link the person chose is respected: asking for AI on a skill without a template says so", async () => {
    const m = await w.match({ project: { jobs: [PHP, PYTHON] } });
    const res = await w.api.post(`${A()}/projects/${m.projectId}/preview-bid`).send({ skillId: PHP.id, mode: "ai" });
    expect(res.body.data.plan).toMatchObject({ ok: false, reason: "NO_AI_TEMPLATE" });
    expect(res.body.data.plan.detail).toContain('"PHP"');
  });

  it("the preview shows the same skill the bid would be written around", async () => {
    const m = await w.match({ project: { jobs: [PHP, PYTHON] } });
    const plan = (await w.api.post(`${A()}/projects/${m.projectId}/preview-bid`).send({})).body.data.plan;
    expect(plan.skill.id).toBe(PYTHON.id);
    expect(plan.proposal.kind).toBe("ai");
  });

  describe("on an account that bids with AI only", () => {
    beforeAll(async () => {
      await w.api.put(`${A()}/bids/settings`).send({ aiOnly: true });
    });
    afterAll(async () => {
      await w.api.put(`${A()}/bids/settings`).send({ aiOnly: false });
    });

    it("a project with one covered skill among others is bid on", async () => {
      for (let i = 0; i < 4; i++) {
        const m = await w.match({ project: { jobs: [PHP, MYSQL, PYTHON] } });
        expect((await place(m.projectId)).status).toBe(201);
        expect((await bidFor(m.freelancerId))!.kind).toBe("ai");
      }
    });

    it("only a project with no covered skill at all is refused, and the reason says so", async () => {
      const m = await w.match({ project: { jobs: [PHP, MYSQL] } });
      const res = await place(m.projectId);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(JSON.stringify(res.body)).toContain("any of the project's skills");
      expect(await bidFor(m.freelancerId)).toBeUndefined();
    });
  });
});
