import { parseAudToCents } from "@fincanvas/shared";
import { z } from "zod";

/** Most a tool returns about single rows, so a result stays small (the guide: "about 20"). */
export const MAX_EXAMPLE_ROWS = 20;

/** A calendar date like "2026-11-30". Dates are in the user's time zone, with no time of day. */
export const isoDate = z.iso.date();

/**
 * A dollar amount as the user said it: "45", "45.20", "1,234.56" or "-15.00" for a refund.
 * Sent as text, not a number, so no amount ever passes through a float. Becomes whole cents.
 */
export const amountField = z
  .string()
  .describe('Dollars as text, e.g. "45.20". Negative for a refund or credit, e.g. "-15.00".')
  .transform((text, ctx) => {
    const cents = parseAudToCents(text);
    if (cents === null) {
      ctx.addIssue({ code: "custom", message: `"${text}" isn't a dollar amount like "45.20"` });
      return z.NEVER;
    }
    if (cents === 0) {
      ctx.addIssue({ code: "custom", message: "An amount can't be zero" });
      return z.NEVER;
    }
    return cents;
  });

/** A short name the user would recognise: a category or contact. */
export const nameField = z.string().trim().min(1).max(60);

/** Text from the AI for a description. */
export const descriptionField = z.string().trim().min(1).max(200);

/** A Prisma `@db.Date` value as "2026-11-30". */
export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** "2026-11-30" as the value Prisma stores in a `@db.Date` column. */
export function fromIsoDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

/** Same text, ignoring case and extra spaces: how names are matched. */
export function sameName(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase("en-AU") === b.trim().toLocaleLowerCase("en-AU");
}

const shortDate = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const monthYear = new Intl.DateTimeFormat("en-AU", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** A date range in words, for step labels: "November 2026", "30 Nov 2026", "1 Nov 2026 to 15 Nov 2026". */
export function periodLabel(from: string, to: string): string {
  const start = fromIsoDate(from);
  const end = fromIsoDate(to);
  if (from === to) return shortDate.format(start);
  const lastOfMonth = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  if (from.endsWith("-01") && end.getTime() === lastOfMonth.getTime()) {
    return monthYear.format(start);
  }
  return `${shortDate.format(start)} to ${shortDate.format(end)}`;
}
