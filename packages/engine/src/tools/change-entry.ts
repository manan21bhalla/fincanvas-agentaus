import { gstFromInclusive } from "@fincanvas/shared";
import { z } from "zod";
import { amountField, descriptionField, fromIsoDate, isoDate, nameField, sameName } from "./fields";
import {
  entrySelect,
  entrySnapshot,
  entryView,
  findCategory,
  findContact,
  writeAudit,
  type EntryRow,
  type Tx,
} from "./records";
import { fillLabel, LABEL_TEMPLATES } from "./labels";
import { defineTool, ToolInputError, type ToolContext } from "./tool";

const shortDay = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const entryId = z.uuid().describe("The entry's id, from query_entries or add_entries");

/** An entry in this Space that hasn't been deleted, or an error the AI can act on. */
async function findEntry(db: Tx, ctx: ToolContext, id: string): Promise<EntryRow> {
  const entry = await db.entry.findFirst({
    where: { id, spaceId: ctx.spaceId, deletedAt: null },
    select: entrySelect,
  });
  if (!entry) {
    throw new ToolInputError(
      `No entry with id ${id} in this Space. Use query_entries to find the right one.`,
    );
  }
  if (entry.type === "transfer") {
    // A transfer is a pair of entries in two Spaces; changing one half would unbalance them.
    throw new ToolInputError("Transfers can't be changed or deleted yet.");
  }
  return entry;
}

const updateInput = z
  .strictObject({
    entry_id: entryId,
    type: z.enum(["income", "expense"]).optional(),
    amount: amountField.optional(),
    date: isoDate.optional().describe("YYYY-MM-DD"),
    description: descriptionField.optional(),
    category: nameField
      .nullable()
      .optional()
      .describe("An existing category of the entry's type, or null to remove it"),
    contact: nameField.nullable().optional().describe("An existing contact, or null to remove it"),
    includes_gst: z.boolean().optional().describe("True if the amount includes GST"),
  })
  .refine((u) => Object.keys(u).some((key) => key !== "entry_id"), {
    message: "Say what to change: at least one field besides entry_id",
  });

export const updateEntry = defineTool({
  name: "update_entry",
  description: "Fix one entry in this Space: only the fields given change.",
  input: updateInput,
  risk: "safe",
  label: () => fillLabel(LABEL_TEMPLATES.update_entry),
  summary: ({ updated }) => `Updated ${updated.description}, ${updated.amount}`,
  async run(ctx, change) {
    const updated = await ctx.db.$transaction(async (tx) => {
      const before = await findEntry(tx, ctx, change.entry_id);
      const type = change.type ?? before.type;
      if (type === "transfer") throw new ToolInputError("Transfers can't be changed yet.");

      let categoryId = before.categoryId;
      if (change.category !== undefined) {
        categoryId = change.category
          ? (await findCategory(tx, ctx.spaceId, change.category, type)).id
          : null;
      } else if (type !== before.type && before.category) {
        // The old category is the wrong kind for the new type.
        throw new ToolInputError(
          `"${before.category.name}" is an ${before.type} category. Give an ${type} category, or category: null.`,
        );
      }

      let contactId = before.contactId;
      if (change.contact !== undefined) {
        contactId = change.contact ? (await findContact(tx, ctx.spaceId, change.contact)).id : null;
      }

      const amountCents = change.amount ?? before.amountCents;
      const includesGst = change.includes_gst ?? before.gstCents !== 0;
      const gstCents = includesGst ? gstFromInclusive(amountCents) : 0;

      const after = await tx.entry.update({
        where: { id: before.id },
        data: {
          type,
          amountCents,
          gstCents,
          occurredOn: change.date ? fromIsoDate(change.date) : undefined,
          description: change.description,
          categoryId,
          contactId,
        },
        select: entrySelect,
      });
      await writeAudit(tx, ctx, {
        tableName: "entries",
        rowId: after.id,
        action: "update",
        before: entrySnapshot(before),
        after: entrySnapshot(after),
      });
      return after;
    });

    return { data: { updated: entryView(updated) }, refs: [updated.id] };
  },
});

export const deleteEntry = defineTool({
  name: "delete_entry",
  description: "Remove one entry from this Space. It stays in the history and can be restored.",
  input: z.strictObject({ entry_id: entryId }),
  label: () => fillLabel(LABEL_TEMPLATES.delete_entry),
  summary: ({ deleted }) => `Deleted ${deleted.description}, ${deleted.amount}`,
  // Deleting can't be undone by the AI, so the user approves it first (step 2.5).
  risk: "needs_approval",
  async confirm(ctx, { entry_id }) {
    const entry = entryView(await findEntry(ctx.db, ctx, entry_id));
    const what =
      entry.category && !sameName(entry.category, entry.description)
        ? `${entry.category}, ${entry.description}`
        : entry.description;
    return `Delete ${what}, ${entry.amount} on ${shortDay.format(fromIsoDate(entry.date))}`;
  },
  async run(ctx, { entry_id }) {
    const deleted = await ctx.db.$transaction(async (tx) => {
      const before = await findEntry(tx, ctx, entry_id);
      // Soft delete: charts and history stay explainable.
      await tx.entry.update({ where: { id: before.id }, data: { deletedAt: new Date() } });
      await writeAudit(tx, ctx, {
        tableName: "entries",
        rowId: before.id,
        action: "delete",
        before: entrySnapshot(before),
        after: null,
      });
      return before;
    });

    return { data: { deleted: entryView(deleted) }, refs: [deleted.id] };
  },
});
