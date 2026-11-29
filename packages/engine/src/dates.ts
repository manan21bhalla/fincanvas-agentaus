/**
 * "Today" in the user's time zone. The server's clock is UTC, so at 9:30 am in Sydney on
 * 30 November it still says 29 November; the AI must be told the user's date, worked out here.
 */
export interface Today {
  /** "2026-11-30": what tools take. */
  isoDate: string;
  /** "Monday 30 November 2026": what the AI reads. */
  label: string;
  /** "Australia/Sydney" */
  timeZone: string;
}

export function todayIn(timeZone: string, now: Date = new Date()): Today {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-AU", {
      timeZone,
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  const numeric = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  return {
    isoDate: `${numeric.year}-${numeric.month}-${numeric.day}`,
    label: `${parts.weekday} ${parts.day} ${parts.month} ${parts.year}`,
    timeZone,
  };
}
