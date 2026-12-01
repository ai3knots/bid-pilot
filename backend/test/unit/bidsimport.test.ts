import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import type { FreelancerReader } from "../../src/infra/freelancer/reader.js";
import { toXlsx } from "../../src/infra/files/xlsx.js";
import { fetchMyBids } from "../../src/infra/freelancer/projectsApi.js";
import { EXPORT_HEADERS, exportRows, localStamp } from "../../src/modules/bids/bids.export.js";
import { judgeSealed } from "../../src/modules/bids/bids.import.js";
import type { BidRecord } from "../../src/modules/bids/index.js";
import { seoPathFromLink } from "../../src/modules/projects/index.js";

describe("judgeSealed: the list from Freelancer is the truth about which bids are sealed", () => {
  const mine = [
    { id: 1, freelancerBidId: 11, sealed: true },
    { id: 2, freelancerBidId: 12, sealed: false },
    { id: 3, freelancerBidId: 13, sealed: true },
    { id: 4, freelancerBidId: 14, sealed: false },
    { id: 5, freelancerBidId: 15, sealed: true },
  ];
  it("records a bid asked to be sealed but held open as open, a sealed one as sealed, and leaves the agreeing and the unlisted alone", () => {
    const listed = [
      { bidId: 11, sealed: false }, // asked sealed, held open
      { bidId: 12, sealed: true }, // recorded open, held sealed
      { bidId: 13, sealed: true }, // agrees
      { bidId: 14, sealed: false }, // agrees
      // 15 is not on the list: no judgement
    ];
    expect(judgeSealed({ listed, mine })).toEqual({ nowSealed: [2], nowOpen: [1] });
  });
  it("judges nothing for an empty list", () => {
    expect(judgeSealed({ listed: [], mine })).toEqual({ nowSealed: [], nowOpen: [] });
  });
});

describe("seoPathFromLink", () => {
  it("takes the path out of a freelancer.com project address, however it was pasted", () => {
    const want = "software-development/Fix-Python-CSV-Export-Bug";
    for (const link of [
      "https://www.freelancer.com/projects/software-development/Fix-Python-CSV-Export-Bug",
      "https://www.freelancer.com/projects/software-development/Fix-Python-CSV-Export-Bug/",
      "  https://www.freelancer.com/projects/software-development/Fix-Python-CSV-Export-Bug?ref=email#details ",
      "http://freelancer.com/projects/software-development/Fix-Python-CSV-Export-Bug",
      "HTTPS://WWW.FREELANCER.COM/projects/software-development/Fix-Python-CSV-Export-Bug",
    ]) {
      expect(seoPathFromLink(link), link).toBe(want);
    }
  });

  it("refuses anything that is not a project on freelancer.com", () => {
    for (const link of [
      "",
      "not a link",
      "https://evil.example/projects/software-development/Fix-Bug",
      "https://www.freelancer.com.evil.example/projects/a/b",
      "https://evil.example/https://www.freelancer.com/projects/a/b",
      "https://www.freelancer.com/u/someone",
      "https://www.freelancer.com/projects/",
      "https://www.freelancer.com/projects/a/../../b",
      "javascript:alert(1)",
      "ftp://www.freelancer.com/projects/a/b",
    ]) {
      expect(seoPathFromLink(link), link).toBeNull();
    }
  });
});

const reader = (body: unknown): FreelancerReader => ({ get: () => Promise.resolve({ status: 200, body: body as never, rateLimit: { limit: null, remaining: 100, windows: [] }, ms: 1 }) });
const rawBid = (over: Record<string, unknown> = {}) => ({ id: 1, bidder_id: 9, project_id: 100, retracted: false, amount: 250, period: 7, description: "My proposal", time_submitted: 1_795_520_000, sealed: false, ...over });
const rawProject = (over: Record<string, unknown> = {}) => ({ title: "Build a shop", type: "fixed", currency: { code: "USD" }, budget: { minimum: 100, maximum: 300 }, time_submitted: 1_795_519_900, ...over });

describe("fetchMyBids", () => {
  it("reads a bid and its project from the list call", async () => {
    const res = await fetchMyBids(reader({ result: { bids: [rawBid()], projects: { "100": rawProject() } } }), { bidderId: 9, limit: 50 });
    expect(res.malformed).toBe(0);
    expect(res.bids).toEqual([
      {
        bidId: 1,
        freelancerProjectId: 100,
        amount: 250,
        periodDays: 7,
        description: "My proposal",
        submittedAt: new Date(1_795_520_000 * 1000),
        sealed: false,
        profileId: null,
        project: {
          title: "Build a shop",
          type: "fixed",
          currencyCode: "USD",
          budget: { min: 100, max: 300 },
          postedAt: new Date(1_795_519_900 * 1000),
          seoUrl: null,
        },
      },
    ]);
  });

  it("keeps the project's seo_url when Freelancer sends it", async () => {
    const res = await fetchMyBids(
      reader({ result: { bids: [rawBid()], projects: { "100": rawProject({ seo_url: "/web-dev/Shop-Build/" }) } } }),
      { bidderId: 9, limit: 50 },
    );
    expect(res.bids[0]?.project?.seoUrl).toBe("web-dev/Shop-Build");
  });

  it("asks for the account's bids with their projects, from the verified request", async () => {
    const calls: { path: string; params: unknown }[] = [];
    const spy: FreelancerReader = { get: (path, params) => (calls.push({ path, params }), Promise.resolve({ status: 200, body: { result: { bids: [], projects: {} } } as never, rateLimit: { limit: null, remaining: null, windows: [] }, ms: 1 })) };
    await fetchMyBids(spy, { bidderId: 95650018, limit: 50 });
    expect(calls).toEqual([{ path: "/api/projects/0.1/bids/", params: { bidders: [95650018], project_details: true, limit: 50 } }]);
    await fetchMyBids(spy, { bidderId: 95650018, limit: 50, offset: 50 });
    expect(calls[1]?.params).toEqual({ bidders: [95650018], project_details: true, limit: 50, offset: 50 });
  });

  it("leaves out a bid that was withdrawn, and counts one it cannot read instead of failing", async () => {
    const res = await fetchMyBids(reader({ result: { bids: [rawBid({ id: 1 }), rawBid({ id: 2, retracted: true }), { id: 3, project_id: 5 }, rawBid({ id: 4, amount: "lots" }), "junk"], projects: { "100": rawProject() } } }), { bidderId: 9, limit: 50 });
    expect(res.bids.map((b) => b.bidId)).toEqual([1]);
    expect(res.malformed).toBe(3);
    // A withdrawn bid still exists on Freelancer, so it is reported (it is not a vanished one), and every entry is counted.
    expect(res.retractedBidIds).toEqual([2]);
    expect(res.entries).toBe(5);
  });

  it("accepts nulls where the docs allow them, instead of calling the bid unreadable", async () => {
    const res = await fetchMyBids(reader({ result: { bids: [rawBid({ period: null, description: null, sealed: null, retracted: null })], projects: { "100": rawProject({ type: null, currency: null, budget: null, time_submitted: null, seo_url: null }) } } }), { bidderId: 9, limit: 5 });
    expect(res.malformed).toBe(0);
    expect(res.bids[0]).toMatchObject({ periodDays: 1, sealed: false, project: { type: "fixed", currencyCode: "USD", postedAt: null } });
  });

  it("uses submitdate when time_submitted is missing, rounds the period, and sees a sealed bid", async () => {
    const res = await fetchMyBids(reader({ result: { bids: [rawBid({ time_submitted: undefined, submitdate: 1_795_500_000, period: 2.6, sealed: true })], projects: {} } }), { bidderId: 9, limit: 5 });
    expect(res.bids[0]).toMatchObject({ submittedAt: new Date(1_795_500_000 * 1000), periodDays: 3, sealed: true });
  });

  it("still returns a bid whose project the response does not describe, and accepts the projects as a list", async () => {
    const orphan = await fetchMyBids(reader({ result: { bids: [rawBid({ project_id: 777 })], projects: { "100": rawProject() } } }), { bidderId: 9, limit: 5 });
    expect(orphan.bids[0]).toMatchObject({ freelancerProjectId: 777, project: null });
    const listed = await fetchMyBids(reader({ result: { bids: [rawBid()], projects: [{ id: 100, ...rawProject() }] } }), { bidderId: 9, limit: 5 });
    expect(listed.bids[0]?.project?.title).toBe("Build a shop");
  });

  it("reads the profile a bid was made with (profile_id), and treats a missing, null or invalid one as none", async () => {
    const res = await fetchMyBids(reader({ result: { bids: [rawBid({ id: 1, profile_id: 14159 }), rawBid({ id: 2, profile_id: null }), rawBid({ id: 3 }), rawBid({ id: 4, profile_id: 0 })], projects: {} } }), { bidderId: 9, limit: 50 });
    expect(res.bids.map((b) => b.profileId)).toEqual([14159, null, null]);
    expect(res.malformed).toBe(1); // profile_id 0 is not an id: the bid is reported unreadable instead of guessed
  });

  it("fills in a project's missing fields with safe defaults, and never keeps the proposal as anything but text", async () => {
    const res = await fetchMyBids(reader({ result: { bids: [rawBid({ description: null, period: undefined })], projects: { "100": { title: "Bare" } } } }), { bidderId: 9, limit: 5 });
    expect(res.bids[0]).toMatchObject({
      description: "",
      periodDays: 1,
      project: { title: "Bare", type: "fixed", currencyCode: "USD", budget: { min: null, max: null }, postedAt: null, seoUrl: null },
    });
  });

  it("refuses a response with no list of bids", async () => {
    await expect(fetchMyBids(reader({ result: {} }), { bidderId: 9, limit: 5 })).rejects.toThrow(/unexpected response shape/);
  });
});

const bid = (over: Partial<BidRecord> = {}): BidRecord =>
  ({
    id: 1,
    accountId: 1,
    projectId: null,
    freelancerProjectId: 100,
    projectTitle: "Build a shop",
    projectPostedAt: new Date("2026-11-24T20:18:00Z"),
    currencyCode: "USD",
    budgetMin: "10.00",
    budgetMax: "30.00",
    avgBidAtBid: "23.00",
    bidCountAtBid: 19,
    projectType: "fixed",
    projectSummary: null,
    projectSkills: null,
    projectSeoUrl: null,
    clientCountry: null,
    clientCity: null,
    clientRating: null,
    clientReviewCount: null,
    freelancerProfileId: null,
    profileName: null,
    vanishedAt: null,
    withdrawnAt: null,
    priceSource: null,
    skillId: null,
    skillName: null,
    aiFallback: null,
    sealed: false,
    source: "quick",
    kind: "basic",
    amount: "20.00",
    periodDays: 7,
    description: "text",
    templateIds: [],
    aiTemplateId: null,
    aiModel: null,
    aiInputTokens: null,
    aiOutputTokens: null,
    status: "placed",
    freelancerBidId: 5,
    errorCode: null,
    placedAt: new Date("2026-11-24T20:20:30Z"),
    createdAt: new Date("2026-11-24T20:20:30Z"),
    updatedAt: new Date("2026-11-24T20:20:30Z"),
    ...over,
  });

describe("the bid spreadsheet", () => {
  it("writes a moment as the wall clock read in the person's zone", () => {
    expect(localStamp(new Date("2026-11-24T20:30:00Z"), "UTC")).toBe("2026-11-24 20:30");
    expect(localStamp(new Date("2026-11-24T20:30:00Z"), "Asia/Karachi")).toBe("2026-11-25 01:30");
    expect(localStamp(new Date("2026-11-24T00:05:00Z"), "UTC")).toBe("2026-11-24 00:05"); // midnight is 00, not 24
  });

  it("makes one row per bid with numbers as numbers, the delay in seconds, and who made it", () => {
    const [row] = exportRows([bid()], "UTC");
    expect(row?.slice(0, 16)).toEqual(["2026-11-24 20:20", "2026-11-24 20:18", 150, "Build a shop", "fixed", 20, "USD", 7, 23, 19, 10, 30, "BidPilot", "Basic", "Placed", "No"]);
    expect(row).toHaveLength(EXPORT_HEADERS.length);
    expect(exportRows([bid({ source: "external", sealed: true, status: "placed" })], "UTC")[0]?.slice(12, 16)).toEqual(["Custom bid", "Basic", "Placed", "Yes"]);
    expect(exportRows([bid({ source: "autobid", kind: "ai", status: "simulated" })], "UTC")[0]?.slice(12, 16)).toEqual(["BidPilot (auto)", "AI", "Simulated", "No"]);
  });

  it("adds the result, the reason, the profile, the skill, what set the price and how the proposal was written at the end", () => {
    const tail = (b: BidRecord) => exportRows([b], "UTC")[0]?.slice(16);
    expect(tail(bid())).toEqual(["Placed", "", "", "", "", "Template", "", 100, 5]);
    expect(tail(bid({ vanishedAt: new Date("2026-11-25T00:00:00Z"), withdrawnAt: new Date("2026-11-25T00:00:00Z") }))?.[0]).toBe("Vanished");
    expect(tail(bid({ withdrawnAt: new Date("2026-11-25T00:00:00Z") }))?.[0]).toBe("Withdrawn");
    const full = tail(bid({ source: "autobid", kind: "ai", aiModel: "m-1", profileName: "Web", skillName: "PHP", priceSource: "skill_rule", freelancerProfileId: 4 }));
    expect(full).toEqual(["Placed", "", "Web", "PHP", "Skill price", "AI", "m-1", 100, 5]);
    expect(tail(bid({ kind: "basic", aiFallback: "AI_UNAVAILABLE" }))?.[5]).toBe("Template (AI fell back)");
    expect(tail(bid({ source: "external" }))?.[5]).toBe("Written on Freelancer");
    const failed = tail(bid({ status: "failed", errorCode: "PREFERRED_ONLY", freelancerBidId: null }));
    expect(failed?.[0]).toBe("Failed");
    expect(failed?.[1]).toBe("Only Preferred Freelancers can bid on this project.");
    expect(exportRows([bid({ status: "failed" })], "UTC")[0]?.[14]).toBe("Failed");
  });

  it("copes with a bid that has no average, count or budget", () => {
    const [row] = exportRows([bid({ avgBidAtBid: null, bidCountAtBid: null, budgetMin: null, budgetMax: null, projectType: null })], "UTC");
    expect([row?.[4], row?.[8], row?.[9], row?.[10], row?.[11]]).toEqual(["", null, null, null, null]);
  });

  it("is a real .xlsx whose text is text: a title that starts with = is never a formula", async () => {
    const hostile = ["=HYPERLINK(\"http://evil.example\",\"click\")", "+SUM(1+1)", "-2+3", "@cmd", "\tTAB"];
    const bytes = await toXlsx(["Project", "Amount"], hostile.map((t, i) => [t, i + 0.5]));
    const files = unzipSync(new Uint8Array(bytes));
    expect(Object.keys(files)).toEqual(expect.arrayContaining(["[Content_Types].xml", "xl/workbook.xml"]));
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]!);
    expect(sheet).not.toMatch(/<f[ >]/); // no formula cell anywhere
    const everything = Object.entries(files).map(([, v]) => strFromU8(v)).join("\n");
    expect(everything).toContain("=HYPERLINK");
    expect(everything).toContain("+SUM(1+1)");
    expect(sheet).toMatch(/<c [^>]*t="n"|<v>0\.5<\/v>/); // the amounts are numbers
  });

  it("writes the headers first and as many rows as it was given", async () => {
    const files = unzipSync(new Uint8Array(await toXlsx(["A", "B"], [["x", 1], ["y", 2], ["z", 3]])));
    const xml = Object.values(files).map((v) => strFromU8(v)).join("\n");
    for (const text of ["A", "B", "x", "y", "z"]) expect(xml).toContain(text);
    expect((strFromU8(files["xl/worksheets/sheet1.xml"]!).match(/<row /g) ?? []).length).toBe(4);
  });
});

describe("seoPathFromLink and odd characters", () => {
  it("keeps a percent-encoded character as it is: harmless, because no stored project has one, so it simply finds nothing", () => {
    expect(seoPathFromLink("https://www.freelancer.com/projects/a b/c")).toBe("a%20b/c");
  });
});
