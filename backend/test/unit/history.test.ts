import { describe, expect, it } from "vitest";
import { MAX_RANGE_DAYS, historyQuery, statsQuery } from "../../src/modules/bids/bids.dto.js";
import { addDays, dateIn, datesBetween, daysBetween, isRealDate, isValidTimeZone } from "../../src/shared/domain/timezone.js";

describe("time helpers", () => {
  it("accepts real IANA zones and rejects everything else", () => {
    for (const ok of ["UTC", "Asia/Karachi", "America/New_York", "Europe/London"]) expect(isValidTimeZone(ok), ok).toBe(true);
    for (const bad of ["", "Nowhere/City", "GMT+5 please", "'; drop table bids;--"]) expect(isValidTimeZone(bad), bad).toBe(false);
  });

  it("recognises real calendar dates only", () => {
    expect(isRealDate("2026-02-28")).toBe(true);
    expect(isRealDate("2028-02-29")).toBe(true);
    for (const bad of ["2026-02-30", "2026-13-01", "26-01-01", "2026-1-1", "2026-01-01T00:00", "", "not a date"]) expect(isRealDate(bad), bad).toBe(false);
  });

  it("says what date it is in a zone at an instant (the same instant is two different days around the world)", () => {
    const at = new Date("2026-11-24T20:30:00Z");
    expect(dateIn("UTC", at)).toBe("2026-11-24");
    expect(dateIn("Asia/Karachi", at)).toBe("2026-11-25"); // UTC+5: already past midnight
    expect(dateIn("America/Los_Angeles", at)).toBe("2026-11-24");
  });

  it("does date arithmetic across month and year ends and leap days", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(daysBetween("2026-11-01", "2026-11-30")).toBe(29);
    expect(datesBetween("2026-11-28", "2026-12-02")).toEqual(["2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
    expect(datesBetween("2026-11-24", "2026-11-24")).toEqual(["2026-11-24"]);
    expect(datesBetween("2026-11-25", "2026-11-24")).toEqual([]);
  });
});

describe("history and stats ranges", () => {
  it("accepts no range at all, or a whole one, and defaults the zone to UTC", () => {
    expect(historyQuery.parse({})).toMatchObject({ limit: 25, tz: "UTC" });
    expect(historyQuery.parse({ from: "2026-11-01", to: "2026-11-30", tz: "Asia/Karachi" })).toMatchObject({ from: "2026-11-01", to: "2026-11-30", tz: "Asia/Karachi" });
    expect(statsQuery.parse({})).toMatchObject({ tz: "UTC" });
  });

  it("refuses half a range, a backwards one, a non-date, an unknown zone and a range that is too long", () => {
    const bad = (q: object) => historyQuery.safeParse(q).success;
    expect(bad({ from: "2026-11-01" })).toBe(false);
    expect(bad({ to: "2026-11-01" })).toBe(false);
    expect(bad({ from: "2026-11-05", to: "2026-11-01" })).toBe(false);
    expect(bad({ from: "2026-02-30", to: "2026-03-01" })).toBe(false);
    expect(bad({ from: "2026-11-01", to: "2026-11-02", tz: "Mars/Olympus" })).toBe(false);
    expect(bad({ from: "2026-01-01", to: addDays("2026-01-01", MAX_RANGE_DAYS) })).toBe(false); // one day too many
    expect(bad({ from: "2026-01-01", to: addDays("2026-01-01", MAX_RANGE_DAYS - 1) })).toBe(true); // exactly the limit
  });
});
