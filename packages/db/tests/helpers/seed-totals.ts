import { sumCents } from "@fincanvas/shared";
import type { ExpandedSpace } from "../../seed/write";
import type { SeedEntry } from "../../seed/types";

/** Sum the amounts of matching entries, the way the SQL in the Phase 1 check will. */
export function total(
  spaces: ExpandedSpace[],
  match: { type: SeedEntry["type"]; from: string; to: string; category?: string },
): number {
  return sumCents(
    spaces
      .flatMap((space) => space.entries)
      .filter(
        (entry) =>
          entry.type === match.type &&
          entry.occurredOn >= match.from &&
          entry.occurredOn <= match.to &&
          (match.category === undefined || entry.category === match.category),
      )
      .map((entry) => entry.amountCents),
  );
}

/** Percent change, rounded to a whole number, as the captions will show it. */
export function percentChange(now: number, before: number): number {
  return Math.round(((now - before) / before) * 100);
}
