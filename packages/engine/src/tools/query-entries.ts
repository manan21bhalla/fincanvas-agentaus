import type { Prisma } from "@fincanvas/db";
import { formatAud, sumCents } from "@fincanvas/shared";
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
  })
  .refine((q) => q.from <= q.to, { message: '"from" must be on or before "to"', path: ["to"] });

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
  label(q) {
    const what = { income: "income", expense: "spending", transfer: "transfers" }[q.type];
    const filter = q.categories?.length ? ` on ${q.categories.join(", ")}` : "";
    const by = q.group_by ? ` by ${q.group_by}` : "";
    return `Pulling ${what}${filter}${by} for ${periodLabel(q.from, q.to)}`;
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

    const entries: EntryRow[] = await ctx.db.entry.findMany({
      where,
      // Newest first, so the examples are the most recent.
      orderBy: [{ occurredOn: "desc" }, { id: "desc" }],
      select: entrySelect,
      take: MAX_QUERY_ROWS + 1,
    });
    if (entries.length > MAX_QUERY_ROWS) {
      throw new ToolInputError(
        `More than ${MAX_QUERY_ROWS} entries match. Use a shorter date range or more filters.`,
      );
    }

    const examples = entries.slice(0, MAX_EXAMPLE_ROWS).map(entryView);
    return {
      data: {
        type: q.type,
        from: q.from,
        to: q.to,
        total: formatAud(sumCents(entries.map((e) => e.amountCents))),
        count: entries.length,
        ...(q.group_by ? { groups: groupEntries(entries, q.group_by) } : {}),
        examples,
        // Seen live: given only a total and example rows, the AI once "broke the total down" by
        // adding up rows itself, and got it wrong. Say plainly what to do instead.
        ...(q.group_by
          ? {}
          : {
              note: "Quote only the total above. For any breakdown, call query_entries again with group_by; never add up the examples.",
            }),
        ...(entries.length > examples.length
          ? { more_entries: entries.length - examples.length }
          : {}),
      },
      refs: entries.map((e) => e.id),
    };
  },
});
