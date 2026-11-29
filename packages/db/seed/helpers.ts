/** Small helpers that keep the demo data readable. */
import { dollarsToCents, gstFromInclusive } from "@fincanvas/shared";
import type { SeedEntry } from "./types";

/** Dollars to cents: $(45.2) === 4520. */
export const $ = dollarsToCents;

const DAY_MS = 24 * 60 * 60 * 1000;

/** "YYYY-MM-DD" to a Date at UTC midnight, which is how Prisma reads and writes DATE columns. */
export function toDate(isoDate: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) throw new Error(`Not a YYYY-MM-DD date: ${isoDate}`);
  return new Date(`${isoDate}T00:00:00Z`);
}

/** A Date back to "YYYY-MM-DD". */
export function toIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Add days to a "YYYY-MM-DD" date. */
export function addDays(isoDate: string, days: number): string {
  return toIso(new Date(toDate(isoDate).getTime() + days * DAY_MS));
}

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** Every given weekday from `from` to `to`, inclusive: weekly("2026-09-01", "2026-09-30", "fri"). */
export function weekly(from: string, to: string, weekday: Weekday): string[] {
  const start = toDate(from);
  const offset = (WEEKDAYS.indexOf(weekday) - start.getUTCDay() + 7) % 7;
  const dates: string[] = [];
  for (
    let day = start.getTime() + offset * DAY_MS;
    day <= toDate(to).getTime();
    day += 7 * DAY_MS
  ) {
    dates.push(toIso(new Date(day)));
  }
  return dates;
}

/**
 * Pair a list of dates with a list of amounts, one each. Throws if the lengths differ, so a
 * missing amount can't shift the rest by a week.
 */
export function zip<T>(dates: string[], amounts: T[]): [string, T][] {
  if (dates.length !== amounts.length) {
    throw new Error(`${dates.length} dates but ${amounts.length} amounts`);
  }
  return dates.map((date, i) => [date, amounts[i] as T]);
}

/** A sale or purchase that includes GST: the GST is one-eleventh, by the ATO rounding rule. */
export function withGst(entry: Omit<SeedEntry, "gstCents">): SeedEntry {
  return { ...entry, gstCents: gstFromInclusive(entry.amountCents) };
}

/** Both halves of a transfer between two of the user's Spaces. */
export function transfer(
  amountCents: number,
  occurredOn: string,
  description: string,
): { out: SeedEntry; in: SeedEntry } {
  return {
    out: { type: "transfer", amountCents: -amountCents, occurredOn, description },
    in: { type: "transfer", amountCents, occurredOn, description },
  };
}
