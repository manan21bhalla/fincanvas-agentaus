import { describe, expect, it } from "vitest";
import { todayIn } from "../src/dates";

// 13:30 UTC on Sunday 29 November is already Monday in Sydney (UTC+11 in summer).
const NOW = new Date("2026-11-29T13:30:00Z");

describe("todayIn", () => {
  it("gives the date in Sydney, not on the server", () => {
    expect(todayIn("Australia/Sydney", NOW)).toEqual({
      isoDate: "2026-11-30",
      label: "Monday 30 November 2026",
      timeZone: "Australia/Sydney",
    });
  });

  it("gives a different day in Perth at the same moment", () => {
    const today = todayIn("Australia/Perth", NOW);
    expect(today.isoDate).toBe("2026-11-29");
    expect(today.label).toBe("Sunday 29 November 2026");
  });

  it("throws on an unknown time zone", () => {
    expect(() => todayIn("Mars/Olympus", NOW)).toThrow();
  });
});
