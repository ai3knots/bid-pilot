import { describe, expect, it } from "vitest";
import { parseCategories } from "../../src/infra/freelancer/categoriesApi.js";

// Synthetic payloads. The first test has the shape verified live on 2026-11-27 (spikes/categories-probe.mjs); the others are the
// alternative shapes the parser also tolerates.
describe("reading Freelancer's categories", () => {
  it("reads the verified shape: a list of categories and, separately, a map from category id to its jobs", () => {
    const job = (id: number, name: string, category: number) => ({ id, name, category: { id: category, name: "x" }, active_project_count: null, seo_url: "s", seo_info: null, local: false, questions: null });
    const body = {
      status: "success",
      result: {
        categories: [{ id: 1, name: "Websites, IT & Software" }, { id: 9, name: "Mobile Phones & Computing" }, { id: 105, name: "Global Fleet" }],
        jobs: { "1": [job(3, "PHP", 1), job(9, "MySQL", 1)], "9": [job(20, "Android", 9)] },
      },
    };
    expect(parseCategories(body)).toEqual({
      categories: [{ id: 1, name: "Websites, IT & Software", skillIds: [3, 9] }, { id: 9, name: "Mobile Phones & Computing", skillIds: [20] }, { id: 105, name: "Global Fleet", skillIds: [] }],
      unreadable: 0,
    });
  });

  it("answers no skills when the jobs map is null (a call made without job_details)", () => {
    expect(parseCategories({ result: { categories: [{ id: 1, name: "A" }], jobs: null } })).toEqual({ categories: [{ id: 1, name: "A", skillIds: [] }], unreadable: 0 });
  });

  it("reads a list of categories whose jobs are objects", () => {
    const body = { status: "success", result: { categories: [{ id: 1, name: "Websites, IT & Software", jobs: [{ id: 3, name: "PHP" }, { id: 9, name: "MySQL" }] }, { id: 2, name: "Writing", jobs: [{ id: 20, name: "Copywriting" }] }] } };
    expect(parseCategories(body)).toEqual({ categories: [{ id: 1, name: "Websites, IT & Software", skillIds: [3, 9] }, { id: 2, name: "Writing", skillIds: [20] }], unreadable: 0 });
  });

  it("reads categories keyed by id, with jobs as bare ids", () => {
    const body = { result: { categories: { "1": { name: "Design", jobs: [5, 6, 6] }, "2": { id: 2, name: "Data", jobs: { a: 7 } } } } };
    expect(parseCategories(body)).toEqual({ categories: [{ id: 1, name: "Design", skillIds: [5, 6] }, { id: 2, name: "Data", skillIds: [7] }], unreadable: 0 });
  });

  it("keeps a category with no jobs, and skips (and counts) one with no usable id or name", () => {
    const body = { result: { categories: [{ id: 4, name: "Empty" }, { id: "x", name: "Bad id", jobs: [1] }, { id: 5, name: "", jobs: [1] }, "nonsense", { id: 4, name: "Duplicate", jobs: [2] }] } };
    expect(parseCategories(body)).toEqual({ categories: [{ id: 4, name: "Empty", skillIds: [] }], unreadable: 3 });
  });

  it("ignores job entries it cannot read, and cleans control characters out of a name", () => {
    const body = { result: { categories: [{ id: 1, name: "Cat\u0007egory", jobs: [{ id: 3 }, { name: "no id" }, null, -4, 1.5] }] } };
    expect(parseCategories(body)).toEqual({ categories: [{ id: 1, name: "Cat egory", skillIds: [3] }], unreadable: 0 });
  });

  it.each([[null], [undefined], ["text"], [{}], [{ result: null }], [{ result: { categories: 5 } }]])("answers an empty list for %j instead of failing", (body) => {
    expect(parseCategories(body)).toEqual({ categories: [], unreadable: 0 });
  });
});
