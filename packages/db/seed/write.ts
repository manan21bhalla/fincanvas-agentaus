/**
 * Turns a SeedUser into rows. Two halves:
 * - expandUser: pure. Calculates invoice totals with the money helpers and adds the income
 *   entry for every paid invoice. Tests check the demo stories against its output.
 * - writeUser: saves an expanded user in one transaction, after deleting any earlier copy.
 */
import { gstFromExclusive, multiplyCents, sumCents } from "@fincanvas/shared";
import { hashPassword } from "better-auth/crypto";
import type { Db } from "../src/client";
import { toDate } from "./helpers";
import type { SeedDocument, SeedEntry, SeedSpace, SeedUser } from "./types";

export interface ExpandedLine {
  position: number;
  description: string;
  quantity: number;
  unitPriceCents: number;
  amountCents: number;
  gstApplies: boolean;
}

export interface ExpandedDocument extends Omit<SeedDocument, "lines" | "totalCents" | "gstCents"> {
  lines: ExpandedLine[];
  subtotalCents: number | null;
  gstCents: number | null;
  totalCents: number | null;
}

export interface ExpandedSpace extends Omit<SeedSpace, "documents" | "entries"> {
  documents: ExpandedDocument[];
  entries: SeedEntry[];
}

export interface ExpandedUser extends Omit<SeedUser, "spaces"> {
  spaces: ExpandedSpace[];
}

/** An invoice's totals, by the ATO's total invoice rule: GST once, on the summed GST lines. */
function expandDocument(document: SeedDocument): ExpandedDocument {
  if (!document.lines) {
    const total = document.totalCents ?? null;
    const gst = document.gstCents ?? (total === null ? null : 0);
    return {
      ...document,
      lines: [],
      totalCents: total,
      gstCents: gst,
      subtotalCents: total === null || gst === null ? null : total - gst,
    };
  }
  const lines = document.lines.map((line, position) => ({
    position,
    description: line.description,
    quantity: line.quantity,
    unitPriceCents: line.unitPriceCents,
    amountCents: multiplyCents(line.unitPriceCents, line.quantity),
    gstApplies: line.gstApplies ?? true,
  }));
  const subtotalCents = sumCents(lines.map((line) => line.amountCents));
  const gstCents = gstFromExclusive(
    sumCents(lines.filter((line) => line.gstApplies).map((line) => line.amountCents)),
  );
  return { ...document, lines, subtotalCents, gstCents, totalCents: subtotalCents + gstCents };
}

export function expandUser(user: SeedUser): ExpandedUser {
  return {
    ...user,
    spaces: user.spaces.map((space) => {
      const documents = (space.documents ?? []).map(expandDocument);
      const payments: SeedEntry[] = documents.flatMap((document) => {
        if (!document.paid) return [];
        if (document.totalCents === null) throw new Error(`${document.title} has no total`);
        return [
          {
            type: "income",
            amountCents: document.totalCents,
            gstCents: document.gstCents ?? 0,
            occurredOn: document.paid.on,
            description: `${document.contact ?? "Client"} paid ${document.number ?? document.title}`,
            category: document.paid.category,
            contact: document.contact,
            source: "invoice",
            document: document.number ?? document.title,
          },
        ];
      });
      return { ...space, documents, entries: [...(space.entries ?? []), ...payments] };
    }),
  };
}

/** Look a name up in a map, failing loudly on a typo instead of saving a broken link. */
function lookup(map: Map<string, string>, name: string | undefined, what: string): string | null {
  if (name === undefined) return null;
  const id = map.get(name);
  if (!id) throw new Error(`Seed refers to ${what} "${name}", which doesn't exist in that Space`);
  return id;
}

/** Save one demo user. Deletes any earlier copy first, so the seed can run any number of times. */
export async function writeUser(
  db: Db,
  user: ExpandedUser,
): Promise<{ userId: string; entries: number }> {
  // Hashing is deliberately slow (scrypt), so do it before the transaction opens.
  const passwordHash = user.password ? await hashPassword(user.password) : undefined;
  return db.$transaction(
    async (tx) => {
      // Deleting the user removes everything they own (every table cascades from Space).
      await tx.user.deleteMany({ where: { email: user.email } });
      const created = await tx.user.create({
        data: { email: user.email, name: user.name, timeZone: user.timeZone, emailVerified: true },
      });
      if (passwordHash) {
        // An email-and-password login, stored the way Better Auth stores a real sign-up.
        await tx.account.create({
          data: {
            userId: created.id,
            accountId: created.id,
            providerId: "credential",
            password: passwordHash,
          },
        });
      }

      const spaceIds = new Map<string, string>();
      let entryCount = 0;

      for (const space of user.spaces) {
        const { id: spaceId } = await tx.space.create({
          data: {
            ownerId: created.id,
            name: space.name,
            description: space.description,
            template: space.template,
            gstRegistered: space.gstRegistered ?? false,
            businessName: space.businessName,
            abn: space.abn,
            businessAddress: space.businessAddress,
          },
        });
        spaceIds.set(space.key, spaceId);

        // Categories and contacts, then maps from name to id for everything that links to them.
        const categories = new Map<string, string>();
        for (const category of space.categories ?? []) {
          const row = await tx.category.create({ data: { spaceId, ...category } });
          categories.set(category.name, row.id);
        }
        const contacts = new Map<string, string>();
        for (const contact of space.contacts ?? []) {
          const row = await tx.contact.create({ data: { spaceId, ...contact } });
          contacts.set(contact.name, row.id);
        }

        const documents = new Map<string, string>();
        for (const document of space.documents) {
          const row = await tx.document.create({
            data: {
              spaceId,
              type: document.type,
              status: document.status,
              number: document.number,
              title: document.title,
              contactId: lookup(contacts, document.contact, "contact"),
              issuedOn: toDate(document.issuedOn),
              dueOn: document.dueOn ? toDate(document.dueOn) : null,
              subtotalCents: document.subtotalCents,
              gstCents: document.gstCents,
              totalCents: document.totalCents,
              lines: {
                create: document.lines.map((line) => ({
                  ...line,
                  quantity: String(line.quantity),
                })),
              },
            },
          });
          documents.set(document.number ?? document.title, row.id);
        }

        await tx.entry.createMany({
          data: space.entries.map((entry) => ({
            spaceId,
            type: entry.type,
            amountCents: entry.amountCents,
            gstCents: entry.gstCents ?? 0,
            occurredOn: toDate(entry.occurredOn),
            description: entry.description,
            categoryId: lookup(categories, entry.category, "category"),
            contactId: lookup(contacts, entry.contact, "contact"),
            source: entry.source ?? "manual",
            sourceDocumentId: lookup(documents, entry.document, "document"),
            status: entry.status ?? "confirmed",
          })),
        });
        entryCount += space.entries.length;

        for (const goal of space.goals ?? []) {
          await tx.goal.create({
            data: {
              spaceId,
              type: goal.type,
              name: goal.name,
              targetCents: goal.targetCents,
              period: goal.period,
              deadline: goal.deadline ? toDate(goal.deadline) : null,
              startsOn: toDate(goal.startsOn),
              categoryIds: (goal.categories ?? []).map(
                (name) => lookup(categories, name, "category") as string,
              ),
              alertThresholds: goal.alertThresholds ?? [],
            },
          });
        }
        for (const task of space.tasks ?? []) {
          await tx.task.create({
            data: {
              spaceId,
              title: task.title,
              dueOn: task.dueOn ? toDate(task.dueOn) : null,
              status: task.status ?? "open",
              createdBy: task.createdBy,
              agentPrompt: task.agentPrompt,
              documentId: lookup(documents, task.document, "document"),
            },
          });
        }
        for (const automation of space.automations ?? []) {
          await tx.automation.create({
            data: {
              spaceId,
              ...automation,
              action: automation.action as object,
              timeZone: user.timeZone,
              // Demo automations count as already approved by the user.
              approvedAt: new Date(),
            },
          });
        }
        if (space.memories?.length) {
          await tx.memory.createMany({
            data: space.memories.map((memory) => ({ spaceId, ...memory })),
          });
        }
      }

      for (const [from, to] of user.links) {
        await tx.spaceLink.create({
          data: {
            fromSpaceId: lookup(spaceIds, from, "Space") as string,
            toSpaceId: lookup(spaceIds, to, "Space") as string,
          },
        });
      }

      return { userId: created.id, entries: entryCount };
    },
    // Many small inserts over the network: allow more than Prisma's 5-second default.
    { timeout: 120_000, maxWait: 20_000 },
  );
}
