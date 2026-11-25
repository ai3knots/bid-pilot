import { describe, expect, it } from "vitest";
import { aiEligible } from "../../src/modules/bids/index.js";
import { feedQuery } from "../../src/modules/projects/projects.dto.js";
import { listingOf, projectLink } from "../../src/modules/projects/index.js";
import { NOW, client, profile, project } from "../helpers/factories.js";

describe("projectLink", () => {
  it("builds the freelancer.com address from the path Freelancer gave us", () => {
    expect(projectLink("software-development/Fix-Python-CSV-Export-Bug")).toBe("https://www.freelancer.com/projects/software-development/Fix-Python-CSV-Export-Bug");
  });

  it("returns null with no path, and refuses a path with anything that could change where the link goes", () => {
    expect(projectLink(null)).toBeNull();
    expect(projectLink("")).toBeNull();
    for (const bad of ["a b", "x?y=1", "x#frag", "javascript:alert(1)", "../../evil", "a/../b", "a\nb", "https://evil.example/x", "<script>"]) {
      expect(projectLink(bad), bad).toBeNull();
    }
  });
});

describe("listingOf", () => {
  it("reads the six listing types from the project's flags", () => {
    const l = listingOf({ upgrades: { featured: true, sealed: false, NDA: true, urgent: false, ip_contract: true } }, null);
    expect(l).toEqual({ featured: true, sealed: false, nda: true, urgent: false, recruiter: false, ip: true, preferredOnly: false });
  });

  it("lets the client's flags (the details call) win, and finds the ones only the details call reports", () => {
    const l = listingOf({ upgrades: { featured: false, pf_only: false } }, { upgrades: { featured: true, recruiter: true, pf_only: true } });
    expect(l).toMatchObject({ featured: true, recruiter: true, preferredOnly: true });
    // A flag the client section does not mention falls back to the search result's.
    expect(listingOf({ upgrades: { urgent: true } }, { upgrades: { featured: false } }).urgent).toBe(true);
  });
});

describe("feedQuery", () => {
  it("accepts a comma list or a repeated key for listing, and a project type", () => {
    expect(feedQuery.parse({ listing: "featured,urgent", projectType: "hourly" })).toMatchObject({ listing: ["featured", "urgent"], projectType: "hourly", limit: 25 });
    expect(feedQuery.parse({ listing: ["nda", "ip"] }).listing).toEqual(["nda", "ip"]);
  });

  it("accepts a search string and trims it", () => {
    expect(feedQuery.parse({ q: "  React native  " }).q).toBe("React native");
    expect(feedQuery.safeParse({ q: "" }).success).toBe(false);
    expect(feedQuery.safeParse({ q: "x".repeat(121) }).success).toBe(false);
  });

  it("rejects an unknown listing type, project type or boolean", () => {
    expect(feedQuery.safeParse({ listing: "shiny" }).success).toBe(false);
    expect(feedQuery.safeParse({ projectType: "contest" }).success).toBe(false);
    expect(feedQuery.safeParse({ aiMismatch: "maybe" }).success).toBe(false);
  });

  it("turns aiMismatch into a real boolean", () => {
    expect(feedQuery.parse({ aiMismatch: "true" }).aiMismatch).toBe(true);
    expect(feedQuery.parse({ aiMismatch: "false" }).aiMismatch).toBe(false);
    expect(feedQuery.parse({}).aiMismatch).toBeUndefined();
  });
});

describe("aiEligible", () => {
  const item = (c = client()) => ({
    project: project({ skills: [{ id: 3, name: "PHP" }], budgetMin: 250, budgetMax: 750, exchangeRate: 1 }),
    client: c,
    evaluation: { decision: "would_bid" as const, stage: 2, reasons: [], bidState: "none" as const },
    myBid: null,
    suggested: null,
    aiEligible: null,
  });
  const ai = (filters = {}) => profile({ included: [3], filters });

  it("is true when the AI filters accept the project and its client", () => {
    expect(aiEligible(item(), ai(), NOW)).toBe(true);
  });

  it("is false when the AI filters reject it, even though the bid filters might accept it", () => {
    expect(aiEligible(item(), ai({ minFixedUsd: 5000 }), NOW)).toBe(false);
    expect(aiEligible(item(client({ paymentVerified: false })), ai({ requirePaymentVerified: true }), NOW)).toBe(false);
    expect(aiEligible(item(client({ countryCode: "PK" })), ai({ excludeCountries: ["PK"] }), NOW)).toBe(false);
  });

  it("is null when it cannot be said: no client details yet, or no usable skills", () => {
    expect(aiEligible({ ...item(), client: null }, ai(), NOW)).toBeNull();
    expect(aiEligible(item(), null, NOW)).toBeNull();
  });
});
