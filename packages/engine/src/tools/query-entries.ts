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
import { fillLabel, fromSpaces, LABEL_TEMPLATES, listOf, type LabelSpaces } from "./labels";
import { defineTool, ToolInputError, type ToolContext } from "./tool";

/** More rows than this in one query means the filters are too wide to be useful. */
export const MAX_QUERY_ROWS = 10_000;

const groupBy = z.enum(["category", "contact", "month", "week", "day", "space"]);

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
    spaces: z
      .array(nameField)
      .min(1)
      .max(10)
      .optional()
      .describe(
        "Read these Spaces, by name: this Space or those under linked_spaces. Leave out for this Space (in an Overview: all its linked Spaces)",
      ),
    group_by: groupBy.optional().describe("Also give a subtotal per group (space: per Space read)"),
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
export function groupOf(
  entry: EntryRow,
  by: GroupBy,
  spaceNames: Record<string, string> = {},
): { key: string; label: string } {
  switch (by) {
    case "space": {
      const name = spaceNames[entry.spaceId] ?? "Another Space";
      return { key: name, label: name };
    }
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
export function groupEntries(
  entries: EntryRow[],
  by: GroupBy,
  spaceNames: Record<string, string> = {},
) {
  const groups = new Map<string, { label: string; amounts: number[] }>();
  for (const entry of entries) {
    const { key, label } = groupOf(entry, by, spaceNames);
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
  if (by === "category" || by === "contact" || by === "space") {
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
    "Total income, expenses or transfers for a date range, in this Space or linked ones, optionally filtered and grouped. Returns exact totals: quote them as given.",
  input,
  risk: "safe",
  label(q, spaces) {
    return fillLabel(LABEL_TEMPLATES.query_entries, {
      what: { income: "income", expense: "spending", transfer: "transfers" }[q.type],
      filter: q.categories?.length ? ` on ${listOf(q.categories)}` : "",
      // Which Spaces it reads, by name (step 4.7); nothing for the run's own Space.
      space: readLabel(q.spaces, spaces),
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
    // Which Spaces to read: checked here against the database on every call (step 4.7), never
    // taken from the AI or the run's context. Only this Space and Spaces it links to that are
    // the same user's and not deleted.
    const readable = await readableSpaces(ctx);
    const read = chooseSpaces(q.spaces, readable, ctx.readsLinkedByDefault ?? false);
    const readIds = read.map((s) => s.id);
    const names = Object.fromEntries(readable.map((s) => [s.id, s.name]));
    const combined = read.length > 1 || read[0]!.id !== ctx.spaceId;
    if (q.type === "transfer" && read.length > 1) {
      throw new ToolInputError(
        "Transfers move money between your Spaces, so read together they cancel out. Ask about transfers in one Space.",
      );
    }

    const where: Prisma.EntryWhereInput = {
      spaceId: { in: readIds },
      deletedAt: null,
      type: q.type,
      occurredOn: { gte: fromIsoDate(q.from), lte: fromIsoDate(q.to) },
    };

    if (q.categories?.length) {
      const known = await ctx.db.category.findMany({
        where: { spaceId: { in: readIds }, deletedAt: null },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      });
      // Across several Spaces a name can match one category in each: all of them count.
      const ids: string[] = [];
      for (const name of q.categories) {
        const matches = known.filter((c) => sameName(c.name, name));
        if (!matches.length) {
          const available = [...new Set(known.map((c) => c.name))];
          throw new ToolInputError(
            `Unknown category "${name}". Available: ${available.join(", ") || "none yet"}.`,
          );
        }
        ids.push(...matches.map((c) => c.id));
      }
      where.categoryId = { in: ids };
    }
    if (q.contact) {
      where.contactId =
        read.length === 1
          ? (await findContact(ctx.db, read[0]!.id, q.contact)).id
          : { in: await findContactsAcross(ctx, readIds, q.contact) };
    }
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

    const examples = entries
      .slice(0, MAX_EXAMPLE_ROWS)
      .map((e) => (combined ? { ...entryView(e), space: names[e.spaceId] ?? null } : entryView(e)));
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
        // Which Spaces the figures come from. An Overview's own name is left out: it's the
        // Spaces it combines that the user cares about.
        ...(combined
          ? {
              spaces: read
                .filter((s) => !(ctx.readsLinkedByDefault && s.id === ctx.spaceId))
                .map((s) => s.name),
            }
          : {}),
        ...(q.group_by ? { groups: groupEntries(entries, q.group_by, names) } : {}),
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

// --- Reading linked Spaces (step 4.7) --------------------------------------------------------

interface ReadableSpace {
  id: string;
  name: string;
}

/**
 * The Spaces this run may read: its own, then the Spaces it links to that belong to the same user
 * and aren't deleted. Straight from the database each time, so a removed link takes effect at once.
 */
export async function readableSpaces(
  ctx: Pick<ToolContext, "db" | "userId" | "spaceId">,
): Promise<ReadableSpace[]> {
  const space = await ctx.db.space.findFirst({
    where: { id: ctx.spaceId, ownerId: ctx.userId, deletedAt: null },
    select: {
      id: true,
      name: true,
      linksOut: {
        where: { to: { ownerId: ctx.userId, deletedAt: null } },
        orderBy: { to: { name: "asc" } },
        select: { to: { select: { id: true, name: true } } },
      },
    },
  });
  // executeToolCall has already checked the Space is the user's; this can't happen.
  if (!space) throw new ToolInputError("This Space can't be found.");
  return [{ id: space.id, name: space.name }, ...space.linksOut.map((link) => link.to)];
}

/**
 * The Spaces a read covers. Named: each must be readable (unknown names say which are). Not
 * named: this Space, or in an Overview this Space and every linked one.
 */
export function chooseSpaces(
  requested: readonly string[] | undefined,
  readable: readonly ReadableSpace[],
  readsLinkedByDefault: boolean,
): ReadableSpace[] {
  if (!requested?.length) return readsLinkedByDefault ? [...readable] : [readable[0]!];
  const chosen: ReadableSpace[] = [];
  for (const name of requested) {
    const match = readable.find((s) => sameName(s.name, name));
    if (!match) {
      throw new ToolInputError(
        `Can't read a Space called "${name}". This Space can read: ${readable.map((s) => s.name).join(", ")}.`,
      );
    }
    if (!chosen.includes(match)) chosen.push(match);
  }
  return chosen;
}

/** The label's " from …": the Spaces named, or an Overview's linked Spaces when none are. */
function readLabel(requested: readonly string[] | undefined, spaces: LabelSpaces): string {
  const known = spaces.spaceNames ?? {};
  if (!requested?.length) {
    return spaces.readsLinkedByDefault ? fromSpaces(spaces, Object.keys(known)) : "";
  }
  // Each name as the Space is really called; a name that matches none is shown as written
  // (the tool itself refuses it).
  const ids = requested.map((name) => {
    const id = Object.keys(known).find((key) => sameName(known[key]!, name));
    return id ?? name;
  });
  const named = {
    ...spaces,
    spaceNames: { ...Object.fromEntries(ids.map((id) => [id, id])), ...known },
  };
  return fromSpaces(named, [...new Set(ids)]);
}

/** Contacts called this in any of the Spaces read; at least one must exist. */
async function findContactsAcross(
  ctx: Pick<ToolContext, "db">,
  spaceIds: string[],
  name: string,
): Promise<string[]> {
  const contacts = await ctx.db.contact.findMany({
    where: { spaceId: { in: spaceIds }, deletedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  const matches = contacts.filter((c) => sameName(c.name, name));
  if (!matches.length) {
    const available = [...new Set(contacts.map((c) => c.name))].slice(0, MAX_EXAMPLE_ROWS);
    throw new ToolInputError(
      `Unknown contact "${name}". Known: ${available.join(", ") || "none yet"}.`,
    );
  }
  return matches.map((c) => c.id);
}
