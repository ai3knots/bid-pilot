import { describe, expect, it } from "vitest";
import { REASON, detectOnSite, evaluateStage1, type ReasonCode } from "../../src/modules/matching/index.js";
import { NOW, profile, project } from "../helpers/factories.js";

const check = (title: string, description: string) => detectOnSite({ title, description });

describe("detectOnSite: projects that need someone there in person", () => {
  it.each<[string, string, string]>([
    ["Wedding photographer", "We need a photographer for our wedding at 42 Rose Street, Manchester on 14 June. Please attend the wedding from 2pm.", "attend the wedding"],
    ["Event videographer", "Looking for a videographer to film our conference. Venue: Grand Hall, 10 King Road. Must be physically present all day.", "physically present"],
    ["Product shoot", "On-location shoot at our warehouse, two days, you must travel to the site.", "on-location"],
    ["Interior measurements", "AutoCAD drawings of our shop. A site visit is required to take measurements.", "site visit"],
    ["Installer", "Install the CCTV cameras. On-site installation, work on-site for 3 days.", "on-site"],
    ["Designer in our studio", "Graphic designer wanted to work in our studio, come to our office every day.", "premises"],
    ["Promo staff", "Travel required to several cities for trade show staffing.", "travel"],
    ["Local only", "Local candidates only, must live in or near Dubai.", "nearby"],
    ["DJ needed", "Looking for a DJ for a birthday party at 15 Park Avenue on Saturday.", "DJ + address"],
    ["Relocation", "You will need to relocate to Berlin for the project duration.", "relocate"],
    ["Within miles", "Photographer within 20 miles of Leeds.", "radius"],
  ])("skips: %s", (title, description) => {
    const v = check(title, description);
    expect(v.onSite).toBe(true);
    expect(v.signals.length).toBeGreaterThan(0);
  });

  it.each<[string, string]>([
    ["Website for my restaurant in Lyon", "Build a WordPress site for my restaurant. We are in Lyon, France, and our customers are local."],
    ["Logo for a London bakery", "Design a logo and business card for my bakery in London, UK. All work is remote."],
    ["Wedding invitation design", "Design a wedding invitation card. The wedding is on 14 June at the Grand Hall, 10 King Road. Need the PDF and a PNG."],
    ["On-site SEO audit", "Fix our on-site SEO: titles, meta descriptions and internal links for a Shopify store."],
    ["Analytics report", "Grow site visits with better content and an on-page SEO plan."],
    ["Remote or on-site", "Video editor, remote or on-site is fine, you can work from anywhere."],
    ["No travel", "No travel required. Edit 20 videos for our YouTube channel."],
    ["Not on-site", "The role is not on-site, everything is done online by email."],
    ["Photographer who wants edits", "I am a photographer and need 200 photos retouched in Photoshop."],
    ["Hire a photographer to edit", "Looking for a photographer to edit and retouch our product photos remotely."],
    ["3D model", "I need a 3D model of a chair for a catalogue in Blender."],
    ["App for events", "Build a mobile app to sell tickets for concerts and festivals."],
    ["Translation", "Translate our brochure about the Berlin conference into Spanish."],
    ["Address in the footer", "Build a website. Footer shows 25 Baker Street, London and a contact form."],
    ["Virtual event", "Edit recordings of our virtual conference held online via Zoom."],
    ["Travel blog", "Write 10 travel blog articles about Italy; travel agency website content."],
  ])("keeps: %s", (title, description) => {
    const v = check(title, description);
    expect({ onSite: v.onSite, signals: v.signals }).toEqual({ onSite: false, signals: expect.any(Array) });
  });

  it("combines weak hints: an address alone passes, an address with someone to hire for an event skips", () => {
    expect(check("Site", "Our shop is at 25 Baker Street, London.").onSite).toBe(false);
    expect(check("Photographer", "Need a photographer for the party at 25 Baker Street, London on Friday.").onSite).toBe(true);
  });

  it("reads the title as well as the description", () => {
    expect(check("Attend our conference in person", "Take notes and summarise the talks.").onSite).toBe(true);
  });

  it("is quiet for empty text", () => {
    expect(check("", "")).toEqual({ onSite: false, score: 0, signals: [] });
  });
});

describe("stage 1 applies it", () => {
  const codes = (r: { reasons: { code: ReasonCode }[] }) => r.reasons.map((x) => x.code);
  it("skips an on-site project with a readable reason, and says which wording it saw", () => {
    const r = evaluateStage1(project({ title: "Event photographer", description: "You must be physically present at the venue on Saturday." }), profile(), NOW, 900);
    expect(r.pass).toBe(false);
    expect(codes(r)).toEqual([REASON.ON_SITE_REQUIRED]);
    expect(r.reasons[0]?.message).toContain("physically present");
  });

  it("leaves an ordinary remote project alone", () => {
    expect(evaluateStage1(project(), profile(), NOW, 900).reasons).toEqual([]);
  });
});
