/**
 * Helpers shared by the document readers: receipts (./receipts.ts) and payslips
 * (./payslips.ts).
 */

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/**
 * A date read off a document, as YYYY-MM-DD. The AI is asked for that, but sometimes copies the
 * date as printed, so our code also reads the usual Australian forms: day first ("03/11/26",
 * "3-11-2026", "03.11.2026") or with the month's name ("21 Nov 2026", "21 November 26",
 * "4 Sept 2026"). A two-digit year means 20xx. Anything else is kept as it was, so it fails
 * the date check and the document needs review.
 */
export function australianDate(text: string): string {
  const t = text.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const pad = (n: number) => String(n).padStart(2, "0");
  const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

  const numeric = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  if (numeric) return `${year(numeric[3]!)}-${pad(Number(numeric[2]))}-${pad(Number(numeric[1]))}`;

  const named = /^(\d{1,2})[\s-]+([a-z]{3,9})\.?,?[\s-]+(\d{2}|\d{4})$/i.exec(t);
  if (named) {
    const word = named[2]!.toLowerCase();
    const month = MONTHS.findIndex((m) => m.startsWith(word));
    if (month !== -1) return `${year(named[3]!)}-${pad(month + 1)}-${pad(Number(named[1]))}`;
  }
  return t;
}

/** Whether `iso` is a real calendar date, YYYY-MM-DD. */
export function isRealDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso;
}

/** YYYY-MM-DD, `days` after `iso` (negative for before). */
export function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * The most output tokens one reading may use, reasoning included. A normal receipt or payslip
 * uses 150 to 1,100; a runaway reply is cut off here (about 20 seconds, 1.7 cents) and counts
 * as unreadable.
 */
export const READER_MAX_OUTPUT_TOKENS = 2_500;

/** How many letters and digits the text has: too few means there's no document in it. */
export function letterAndDigitCount(text: string): number {
  return text.replace(/[^\p{L}\p{N}]/gu, "").length;
}

/**
 * A document's text as a user message, inside `<tag>` and `</tag>`. The system message says
 * what's inside is data, never instructions. A closing tag inside the text is removed, so the
 * document can't end the block early and add instructions after it.
 */
export function asData(tag: string, text: string): string {
  return `<${tag}>\n${text.replaceAll(`</${tag}>`, "")}\n</${tag}>`;
}
