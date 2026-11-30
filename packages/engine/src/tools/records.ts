import type { Prisma } from "@fincanvas/db";
import { formatAud } from "@fincanvas/shared";
import { MAX_EXAMPLE_ROWS, sameName, toIsoDate } from "./fields";
import { ToolInputError, type ToolContext } from "./tool";

/** The database, or the database inside a transaction: the same queries either way. */
export type Tx = Prisma.TransactionClient;

export type CategoryKind = "income" | "expense";

/** Pick an active category by name, or say which ones exist. */
export async function findCategory(
  db: Tx,
  spaceId: string,
  name: string,
  kind: CategoryKind,
): Promise<{ id: string; name: string }> {
  const categories = await db.category.findMany({
    where: { spaceId, kind, deletedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  const match = categories.find((c) => sameName(c.name, name));
  if (match) return match;
  const available = categories.map((c) => c.name).join(", ") || "none yet";
  throw new ToolInputError(
    `Unknown ${kind} category "${name}". Available: ${available}. ` +
      `Use one of these, or create_category if the user wants a new one.`,
  );
}

/** Pick a contact by name, or say which ones exist. */
export async function findContact(
  db: Tx,
  spaceId: string,
  name: string,
): Promise<{ id: string; name: string }> {
  const contacts = await db.contact.findMany({
    where: { spaceId, deletedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  const match = contacts.find((c) => sameName(c.name, name));
  if (match) return match;
  const shown = contacts.slice(0, MAX_EXAMPLE_ROWS).map((c) => c.name);
  const more = contacts.length > shown.length ? ` and ${contacts.length - shown.length} more` : "";
  throw new ToolInputError(
    `Unknown contact "${name}". Known contacts: ${shown.join(", ") || "none yet"}${more}. ` +
      `Leave the contact out, or use one of these.`,
  );
}

/** The columns every entry tool reads. */
export const entrySelect = {
  id: true,
  spaceId: true,
  type: true,
  amountCents: true,
  gstCents: true,
  currency: true,
  occurredOn: true,
  description: true,
  categoryId: true,
  contactId: true,
  source: true,
  status: true,
  category: { select: { name: true } },
  contact: { select: { name: true } },
} as const;

export interface EntryRow {
  id: string;
  spaceId: string;
  type: "income" | "expense" | "transfer";
  amountCents: number;
  gstCents: number;
  currency: string;
  occurredOn: Date;
  description: string;
  categoryId: string | null;
  contactId: string | null;
  source: string;
  status: string;
  category: { name: string } | null;
  contact: { name: string } | null;
}

/** One entry as the AI sees it: amounts already formatted, ready to quote. */
export function entryView(entry: EntryRow) {
  return {
    id: entry.id,
    date: toIsoDate(entry.occurredOn),
    type: entry.type,
    description: entry.description,
    amount: formatAud(entry.amountCents),
    ...(entry.gstCents !== 0 ? { gst_included: formatAud(entry.gstCents) } : {}),
    category: entry.category?.name ?? null,
    contact: entry.contact?.name ?? null,
    ...(entry.status === "needs_review" ? { needs_review: true } : {}),
  };
}

/** An entry as the audit log stores it: the raw columns, cents and all. */
export function entrySnapshot(entry: EntryRow) {
  return {
    type: entry.type,
    amount_cents: entry.amountCents,
    gst_cents: entry.gstCents,
    currency: entry.currency,
    occurred_on: toIsoDate(entry.occurredOn),
    description: entry.description,
    category_id: entry.categoryId,
    contact_id: entry.contactId,
    source: entry.source,
    status: entry.status,
  };
}

/** Record a change made by the AI on the user's behalf. audit_log rows can never be edited. */
export async function writeAudit(
  db: Tx,
  ctx: ToolContext,
  change: {
    tableName: "entries" | "categories";
    rowId: string;
    action: "create" | "update" | "delete" | "restore";
    before: object | null;
    after: object | null;
  },
): Promise<void> {
  await db.auditLog.create({
    data: {
      spaceId: ctx.spaceId,
      tableName: change.tableName,
      rowId: change.rowId,
      action: change.action,
      actorType: "ai",
      actorUserId: ctx.userId,
      agentRunId: ctx.agentRunId,
      before: change.before ?? undefined,
      after: change.after ?? undefined,
    },
  });
}
