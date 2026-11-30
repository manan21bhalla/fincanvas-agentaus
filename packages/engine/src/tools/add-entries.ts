import type { Prisma } from "@fincanvas/db";
import { formatAud, gstFromInclusive } from "@fincanvas/shared";
import { z } from "zod";
import { amountField, descriptionField, fromIsoDate, isoDate, nameField } from "./fields";
import {
  entrySelect,
  entrySnapshot,
  entryView,
  findCategory,
  findContact,
  writeAudit,
} from "./records";
import { fillLabel, LABEL_TEMPLATES } from "./labels";
import { defineTool, ToolInputError } from "./tool";

/** Most entries one call may save ("several entries in one sentence", not a bank import). */
export const MAX_NEW_ENTRIES = 20;

const newEntry = z.strictObject({
  type: z.enum(["income", "expense"]).describe("income = money earned, expense = money spent"),
  amount: amountField,
  date: isoDate.describe("The day it happened, YYYY-MM-DD"),
  description: descriptionField.describe('Short, in the user\'s words, e.g. "Groceries at Coles"'),
  category: nameField
    .optional()
    .describe("An existing category of the same type. Leave out if none fits."),
  contact: nameField.optional().describe("An existing client, supplier or employer"),
  includes_gst: z
    .boolean()
    .optional()
    .describe("True if the amount includes GST. Our code works out the GST."),
});

const input = z.strictObject({
  entries: z.array(newEntry).min(1).max(MAX_NEW_ENTRIES),
});

export const addEntries = defineTool({
  name: "add_entries",
  description: "Save one or more income or expense entries in this Space.",
  input,
  risk: "safe",
  label({ entries }) {
    const [first] = entries;
    return fillLabel(LABEL_TEMPLATES.add_entries, {
      entries:
        entries.length === 1 && first
          ? `${first.category ?? first.description}, ${formatAud(first.amount)}`
          : `${entries.length} entries`,
    });
  },
  summary: (data: { saved: number }) =>
    `Saved ${data.saved} ${data.saved === 1 ? "entry" : "entries"}`,
  async run(ctx, { entries }) {
    const space = await ctx.db.space.findUniqueOrThrow({
      where: { id: ctx.spaceId },
      select: { currency: true },
    });

    // Check every entry before saving any, so a mistake in one saves nothing.
    const rows: Prisma.EntryUncheckedCreateInput[] = [];
    for (const [i, entry] of entries.entries()) {
      try {
        const category = entry.category
          ? await findCategory(ctx.db, ctx.spaceId, entry.category, entry.type)
          : null;
        const contact = entry.contact
          ? await findContact(ctx.db, ctx.spaceId, entry.contact)
          : null;
        rows.push({
          spaceId: ctx.spaceId,
          type: entry.type,
          amountCents: entry.amount,
          gstCents: entry.includes_gst ? gstFromInclusive(entry.amount) : 0,
          currency: space.currency,
          occurredOn: fromIsoDate(entry.date),
          description: entry.description,
          categoryId: category?.id ?? null,
          contactId: contact?.id ?? null,
          source: "ai",
          agentRunId: ctx.agentRunId,
        });
      } catch (err) {
        if (err instanceof ToolInputError && entries.length > 1) {
          throw new ToolInputError(`Entry ${i + 1}: ${err.message} Nothing was saved.`);
        }
        throw err;
      }
    }

    const saved = await ctx.db.$transaction(async (tx) => {
      const created = [];
      for (const data of rows) {
        const entry = await tx.entry.create({ data, select: entrySelect });
        await writeAudit(tx, ctx, {
          tableName: "entries",
          rowId: entry.id,
          action: "create",
          before: null,
          after: entrySnapshot(entry),
        });
        created.push(entry);
      }
      return created;
    });

    return {
      data: { saved: saved.length, entries: saved.map(entryView) },
      refs: saved.map((e) => e.id),
    };
  },
});
