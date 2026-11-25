import { describe, expect, it } from "vitest";
import { scheduleBody } from "../../src/modules/autobid/autobid.dto.js";
import { CATCH_UP_MINUTES, describeSchedule, isDue, localMoment, minutesOf, type ScheduleTiming } from "../../src/modules/autobid/autobid.schedules.js";

const TUE = 2; // 2026-11-24 is a Tuesday
const at = (iso: string) => new Date(iso);
const schedule = (over: Partial<ScheduleTiming> = {}): ScheduleTiming => ({ days: [TUE], startTime: "12:00", timezone: "UTC", lastFiredOn: null, ...over });

describe("localMoment", () => {
  it("says what the wall clock reads in a zone, the weekday and the date", () => {
    expect(localMoment("UTC", at("2026-11-24T12:05:00Z"))).toEqual({ date: "2026-11-24", weekday: 2, minutes: 12 * 60 + 5 });
    expect(localMoment("Asia/Karachi", at("2026-11-24T20:30:00Z"))).toEqual({ date: "2026-11-25", weekday: 3, minutes: 1 * 60 + 30 }); // UTC+5: already Wednesday
    expect(localMoment("America/New_York", at("2026-11-24T12:00:00Z"))).toEqual({ date: "2026-11-24", weekday: 2, minutes: 7 * 60 }); // UTC-5 in November
  });

  it("reads midnight as 0 minutes (not 24 hours), and follows daylight saving", () => {
    expect(localMoment("UTC", at("2026-11-24T00:00:00Z")).minutes).toBe(0);
    expect(localMoment("America/New_York", at("2026-07-24T11:00:00Z")).minutes).toBe(7 * 60); // UTC-4 in summer
    expect(localMoment("America/New_York", at("2026-12-24T11:00:00Z")).minutes).toBe(6 * 60); // UTC-5 in winter
  });

  it("turns HH:MM into minutes", () => {
    expect(minutesOf("00:00")).toBe(0);
    expect(minutesOf("07:30")).toBe(450);
    expect(minutesOf("23:59")).toBe(1439);
  });
});

describe("isDue", () => {
  it("is due from the start time until the end of the catch-up window", () => {
    expect(isDue(schedule(), at("2026-11-24T12:00:00Z"))).toEqual({ due: true, localDate: "2026-11-24" });
    expect(isDue(schedule(), at("2026-11-24T12:00:59Z"))).toMatchObject({ due: true });
    expect(isDue(schedule(), at(`2026-11-24T12:${CATCH_UP_MINUTES}:00Z`))).toMatchObject({ due: true });
  });

  it("is not due before its time, after the window, or on another day", () => {
    expect(isDue(schedule(), at("2026-11-24T11:59:59Z"))).toEqual({ due: false, reason: "not_yet" });
    expect(isDue(schedule(), at(`2026-11-24T12:${CATCH_UP_MINUTES + 1}:00Z`))).toEqual({ due: false, reason: "missed" });
    expect(isDue(schedule(), at("2026-11-24T18:00:00Z"))).toEqual({ due: false, reason: "missed" });
    expect(isDue(schedule(), at("2026-11-25T12:00:00Z"))).toEqual({ due: false, reason: "wrong_day" });
  });

  it("starts once a day: not again on a date it already started, but again the next time its day comes round", () => {
    expect(isDue(schedule({ lastFiredOn: "2026-11-24" }), at("2026-11-24T12:05:00Z"))).toEqual({ due: false, reason: "already_started" });
    expect(isDue(schedule({ lastFiredOn: "2026-11-17" }), at("2026-11-24T12:05:00Z"))).toMatchObject({ due: true });
  });

  it("works on several days, in the zone the schedule is written in", () => {
    const mwf = schedule({ days: [1, 3, 5], startTime: "07:00", timezone: "Asia/Karachi" });
    expect(isDue(mwf, at("2026-11-25T02:00:00Z"))).toEqual({ due: true, localDate: "2026-11-25" }); // 07:00 Wednesday in Karachi
    expect(isDue(mwf, at("2026-11-24T02:00:00Z"))).toEqual({ due: false, reason: "wrong_day" }); // Tuesday there
    expect(isDue(mwf, at("2026-11-25T07:00:00Z"))).toEqual({ due: false, reason: "missed" }); // it is already noon there
  });

  it("follows the clock on the wall through daylight saving, so 07:00 stays 07:00", () => {
    const nyMorning = schedule({ days: [0, 1, 2, 3, 4, 5, 6], startTime: "07:00", timezone: "America/New_York" });
    expect(isDue(nyMorning, at("2026-03-07T12:00:00Z"))).toMatchObject({ due: true }); // 07:00 EST (UTC-5), the day before the clocks change
    expect(isDue(nyMorning, at("2026-03-09T11:00:00Z"))).toMatchObject({ due: true }); // 07:00 EDT (UTC-4), the day after
    expect(isDue(nyMorning, at("2026-03-09T12:00:00Z"))).toMatchObject({ due: false }); // 08:00 EDT is past the window
  });

  it("never carries the window past midnight: a late schedule noticed after midnight is missed, not started on the wrong day", () => {
    const late = schedule({ days: [TUE, 3], startTime: "23:50" });
    expect(isDue(late, at("2026-11-24T23:55:00Z"))).toMatchObject({ due: true });
    expect(isDue(late, at("2026-11-25T00:05:00Z"))).toEqual({ due: false, reason: "not_yet" }); // Wednesday, 00:05, and Wednesday's own start is 23:50
  });
});

describe("describeSchedule", () => {
  it("writes a schedule in words", () => {
    expect(describeSchedule({ days: [5, 1, 3, 3], startTime: "07:00", timezone: "Asia/Karachi" })).toBe("Mon, Wed and Fri at 07:00 (Asia/Karachi)");
    expect(describeSchedule({ days: [0], startTime: "21:30", timezone: "UTC" })).toBe("Sun at 21:30 (UTC)");
    expect(describeSchedule({ days: [1, 2], startTime: "09:00", timezone: "UTC" })).toBe("Mon and Tue at 09:00 (UTC)");
  });
});

describe("scheduleBody", () => {
  const ok = { days: [5, 1], startTime: "07:00", timezone: "Asia/Karachi" };

  it("sorts and de-duplicates the days, and leaves the limits off and the schedule on by default", () => {
    expect(scheduleBody.parse({ ...ok, days: [5, 1, 5] })).toEqual({ days: [1, 5], startTime: "07:00", timezone: "Asia/Karachi", stopAfterHours: null, stopAfterBids: null, enabled: true });
  });

  it("accepts limits, or null for none", () => {
    expect(scheduleBody.parse({ ...ok, stopAfterHours: 9, stopAfterBids: 50 })).toMatchObject({ stopAfterHours: 9, stopAfterBids: 50 });
    expect(scheduleBody.parse({ ...ok, stopAfterHours: null })).toMatchObject({ stopAfterHours: null });
  });

  it("rejects no days, a day that does not exist, a bad time, an unknown zone and silly limits", () => {
    const bad = (extra: object) => scheduleBody.safeParse({ ...ok, ...extra }).success;
    expect(bad({ days: [] })).toBe(false);
    expect(bad({ days: [7] })).toBe(false);
    expect(bad({ days: [-1] })).toBe(false);
    for (const startTime of ["24:00", "7:00", "07:60", "0700", "07:00:00", "", "noon"]) expect(bad({ startTime }), startTime).toBe(false);
    expect(bad({ timezone: "Mars/Olympus" })).toBe(false);
    expect(bad({ stopAfterHours: 0 })).toBe(false);
    expect(bad({ stopAfterHours: 169 })).toBe(false);
    expect(bad({ stopAfterBids: 0 })).toBe(false);
    expect(bad({ stopAfterBids: 1.5 })).toBe(false);
  });
});
