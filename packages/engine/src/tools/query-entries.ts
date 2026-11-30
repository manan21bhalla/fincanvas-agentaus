import type { Prisma } from "@fincanvas/db";
import { formatAud, roundDivide, subtractCents, sumCents } from "@fincanvas/shared";
import { z } from "zod";
import {
  fromIsoDate,
  isoDate,
  MAX_EXAMPLE_ROWS,
  nameField,
  periodLabel,
  sameName,
  toIsoDate,
} from "./fields";
import { entrySelect, entryView, findContact, type EntryRow } from "./records";
import { fillLabel, fromSpace, LABEL_TEMPLATES, listOf } from "./labels";
import { defineTool, ToolInputError } from "./tool";

/** More rows than this in one query means the filters are too wide to be useful. */
export const MAX_QUERY_ROWS = 10_000;

const groupBy = z.enum(["category", "contact", "month", "week", "day"]);

const input = z
  .strictObject({
    type: z
      .enum(["income", "expense", "transfer"])
      .describe("income = money earned, expense = money spent, transfer = moved between Spaces"),
    from: isoDate.describe("First day to include, YYYY-MM-DD"),
    to: isoDate.describe("Last day to include, YYYY-MM-DD"),
    categories: z
      .array(nameField)
      .max(20)
      .optional()
      .describe("Only these category names. Leave out for all."),
    contact: nameField.optional().describe("Only entries with this client, supplier or employer"),
    search: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .optional()
      .describe("Only entries whose description contains this text"),
    group_by: groupBy.optional().describe("Also give a subtotal per group"),
    compare_from: isoDate
      .optional()
      .describe(
        "To compare with another period (e.g. last month): its first day. Give compare_to too",
      ),
    compare_to: isoDate.optional().describe("The comparison period's last day"),
  })
  .refine((q) => q.from <= q.to, { message: '"from" must be on or before "to"', path: ["to"] })
  .refine((q) => (q.compare_from === undefined) === (q.compare_to === undefined), {
    message: "Give both compare_from and compare_to, or neither",
    path: ["compare_to"],
  })
  .refine((q) => !q.compare_from || !q.compare_to || q.compare_from <= q.compare_to, {
    message: '"compare_from" must be on or before "compare_to"',
    path: ["compare_to"],
  });

type GroupBy = z.infer<typeof groupBy>;

const monthLabel = new Intl.DateTimeFormat("en-AU", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const dayLabel = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** The Monday that starts the week a date is in (Australian weeks start on Monday). */
export function weekStart(date: Date): Date {
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return new Date(date.getTime() - daysSinceMonday * 86_400_000);
}

/** Which group an entry falls in: a sortable key and the label the user reads. */
export function groupOf(entry: EntryRow, by: GroupBy): { key: string; label: string } {
  switch (by) {
    case "category": {
      const name = entry.category?.name ?? "Uncategorised";
      return { key: name, label: name };
    }
    case "contact": {
      const name = entry.contact?.name ?? "No contact";
      return { key: name, label: name };
    }
    case "month":
      return {
        key: toIsoDate(entry.occurredOn).slice(0, 7),
        label: monthLabel.format(entry.occurredOn),
      };
    case "week": {
      const monday = weekStart(entry.occurredOn);
      return { key: toIsoDate(monday), label: `Week of ${dayLabel.format(monday)}` };
    }
    case "day":
      return { key: toIsoDate(entry.occurredOn), label: dayLabel.format(entry.occurredOn) };
  }
}

/** Subtotals per group. Dates in order; categories and contacts biggest first. */
export function groupEntries(entries: EntryRow[], by: GroupBy) {
  const groups = new Map<string, { label: string; amounts: number[] }>();
  for (const entry of entries) {
    const { key, label } = groupOf(entry, by);
    const group = groups.get(key) ?? { label, amounts: [] };
    group.amounts.push(entry.amountCents);
    groups.set(key, group);
  }
  const rows = [...groups.entries()].map(([key, group]) => ({
    key,
    name: group.label,
    totalCents: sumCents(group.amounts),
    count: group.amounts.length,
  }));
  if (by === "category" || by === "contact") {
    rows.sort((a, b) => b.totalCents - a.totalCents || a.name.localeCompare(b.name));
  } else {
    rows.sort((a, b) => a.key.localeCompare(b.key));
  }
  return rows.map((row) => ({
    name: row.name,
    total: formatAud(row.totalCents),
    count: row.count,
  }));
}

export const queryEntries = defineTool({
  name: "query_entries",
  description:
    "Total this Space's income, expenses or transfers for a date range, optionally filtered and grouped. Returns exact totals: quote them as given.",
  input,
  risk: "safe",
  label(q, spaces) {
    return fillLabel(LABEL_TEMPLATES.query_entries, {
      what: { income: "income", expense: "spending", transfer: "transfers" }[q.type],
      filter: q.categories?.length ? ` on ${listOf(q.categories)}` : "",
      // Tools read only the run's own Space until Phase 4; then linked reads say which.
      space: fromSpace(spaces, spaces.spaceId),
      period: periodLabel(q.from, q.to),
      comparison:
        q.compare_from && q.compare_to ? ` vs ${periodLabel(q.compare_from, q.compare_to)}` : "",
      grouping: q.group_by ? `, by ${q.group_by}` : "",
    });
  },
  summary(data: {
    total: string;
    count: number;
    comparison?: { total: string; change_percent: string | null };
  }) {
    if (data.comparison) {
      const percent = data.comparison.change_percent ? ` (${data.comparison.change_percent})` : "";
      return `${data.total} vs ${data.comparison.total}${percent}`;
    }
    return data.count === 0
      ? "No entries found"
      : `${data.total} from ${data.count} ${data.count === 1 ? "entry" : "entries"}`;
  },
  async run(ctx, q) {
    const where: Prisma.EntryWhereInput = {
      spaceId: ctx.spaceId,
      deletedAt: null,
      type: q.type,
      occurredOn: { gte: fromIsoDate(q.from), lte: fromIsoDate(q.to) },
    };

    if (q.categories?.length) {
      const known = await ctx.db.category.findMany({
        where: { spaceId: ctx.spaceId, deletedAt: null },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      });
      const ids: string[] = [];
      for (const name of q.categories) {
        const match = known.find((c) => sameName(c.name, name));
        if (!match) {
          throw new ToolInputError(
            `Unknown category "${name}". Available: ${known.map((c) => c.name).join(", ") || "none yet"}.`,
          );
        }
        ids.push(match.id);
      }
      where.categoryId = { in: ids };
    }
    if (q.contact) where.contactId = (await findContact(ctx.db, ctx.spaceId, q.contact)).id;
    if (q.search) where.description = { contains: q.search, mode: "insensitive" };

    const find = async (from: string, to: string): Promise<EntryRow[]> => {
      const rows = await ctx.db.entry.findMany({
        where: { ...where, occurredOn: { gte: fromIsoDate(from), lte: fromIsoDate(to) } },
        // Newest first, so the examples are the most recent.
        orderBy: [{ occurredOn: "desc" }, { id: "desc" }],
        select: entrySelect,
        take: MAX_QUERY_ROWS + 1,
      });
      if (rows.length > MAX_QUERY_ROWS) {
        throw new ToolInputError(
          `More than ${MAX_QUERY_ROWS} entries match. Use a shorter date range or more filters.`,
        );
      }
      return rows;
    };
    const entries = await find(q.from, q.to);
    const earlier =
      q.compare_from && q.compare_to ? await find(q.compare_from, q.compare_to) : null;
    const totalCents = sumCents(entries.map((e) => e.amountCents));

    const examples = entries.slice(0, MAX_EXAMPLE_ROWS).map(entryView);
    return {
      data: {
        type: q.type,
        from: q.from,
        to: q.to,
        total: formatAud(totalCents),
        count: entries.length,
        ...(earlier && q.compare_from && q.compare_to
          ? { comparison: comparison(totalCents, earlier, q.compare_from, q.compare_to) }
          : {}),
        ...(q.group_by ? { groups: groupEntries(entries, q.group_by) } : {}),
        examples,
        // Seen live: given only a total and example rows, the AI once "broke the total down" by
        // adding up rows itself, and got it wrong. Say plainly what to do instead.
        ...(q.group_by
          ? {}
          : {
              note: "Quote only the totals above. For any breakdown, call query_entries again with group_by; to compare periods, use compare_from and compare_to. Never add up or compare the examples yourself.",
            }),
        ...(entries.length > examples.length
          ? { more_entries: entries.length - examples.length }
          : {}),
      },
      // Both periods' entries are behind the figures, so tapping the step lists them all.
      refs: [...entries, ...(earlier ?? [])].map((e) => e.id),
    };
  },
});

/** "+$120.00" or "-$45.50": a change, always signed. */
function signedAud(cents: number): string {
  return cents > 0 ? `+${formatAud(cents)}` : formatAud(cents);
}

/**
 * The comparison with an earlier period, worked out by our code with the money helpers: its
 * total, and the change in dollars and in whole percent (null when the earlier total is zero,
 * since a change from nothing has no percentage).
 */
export function comparison(totalCents: number, earlier: EntryRow[], from: string, to: string) {
  const earlierCents = sumCents(earlier.map((e) => e.amountCents));
  const changeCents = subtractCents(totalCents, earlierCents);
  const percent =
    earlierCents === 0 ? null : roundDivide(changeCents * 100, Math.abs(earlierCents));
  return {
    from,
    to,
    total: formatAud(earlierCents),
    count: earlier.length,
    change: signedAud(changeCents),
    change_percent: percent === null ? null : `${percent > 0 ? "+" : ""}${percent}%`,
  };
}
