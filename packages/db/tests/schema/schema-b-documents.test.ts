import { randomUUID } from "node:crypto";
import { gstFromExclusive, multiplyCents, sumCents } from "@fincanvas/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectDbError } from "../helpers/db-errors";
import { createTestDb } from "../helpers/test-db";

// Rules the database enforces for Schema B (documents, lines, folders).
// Needs a real Postgres with the migrations applied; skipped when DATABASE_URL isn't set (CI).
// Each run creates its own test user and deletes it at the end, which removes everything else.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("Schema B rules in Postgres", () => {
  const db = createTestDb();
  let userId = "";
  let spaceId = "";

  beforeAll(async () => {
    const user = await db.user.create({
      data: { email: `schema-b-test-${randomUUID()}@example.invalid`, name: "Schema B Test" },
    });
    userId = user.id;
    const space = await db.space.create({
      data: { ownerId: userId, name: "Maya's Catering", gstRegistered: true },
    });
    spaceId = space.id;
  });

  afterAll(async () => {
    if (userId) await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  });

  it("saves an invoice whose lines and totals come from the money helpers", async () => {
    const contact = await db.contact.create({
      data: { spaceId, name: "Café Rio", kind: "client" },
    });
    const lines = [
      {
        description: "Platter for 20 people",
        quantity: 2,
        unitPriceCents: 18000,
        gstApplies: true,
      },
      { description: "Staff, 1.5 hours", quantity: 1.5, unitPriceCents: 3333, gstApplies: true },
      { description: "Loyalty discount", quantity: 1, unitPriceCents: -1000, gstApplies: true },
      {
        description: "Fresh bread (GST-free)",
        quantity: 3,
        unitPriceCents: 450,
        gstApplies: false,
      },
    ].map((line, position) => ({
      ...line,
      position,
      quantity: String(line.quantity),
      amountCents: multiplyCents(line.unitPriceCents, line.quantity),
    }));

    // The ATO's total invoice rule: add up the GST-exclusive taxable amounts, then GST once.
    const subtotalCents = sumCents(lines.map((line) => line.amountCents));
    const gstCents = gstFromExclusive(
      sumCents(lines.filter((line) => line.gstApplies).map((line) => line.amountCents)),
    );

    const invoice = await db.document.create({
      data: {
        spaceId,
        type: "invoice",
        number: "INV-0001",
        title: "Café Rio catering, 14 Nov",
        contactId: contact.id,
        issuedOn: new Date("2026-11-14"),
        dueOn: new Date("2026-11-28"),
        subtotalCents,
        gstCents,
        totalCents: subtotalCents + gstCents,
        lines: { create: lines },
      },
      include: { lines: { orderBy: { position: "asc" } } },
    });

    // 36000 + 5000 (1.5 × 3333 = 4999.5, rounded up) − 1000 + 1350
    expect(invoice.subtotalCents).toBe(41350);
    expect(invoice.gstCents).toBe(4000); // 10% of 40000, the GST-applicable lines
    expect(invoice.totalCents).toBe(45350);
    expect(invoice.status).toBe("draft");
    expect(invoice.lines.map((line) => line.amountCents)).toEqual([36000, 5000, -1000, 1350]);
    expect(invoice.lines[1]?.quantity.toString()).toBe("1.5");

    // When it's paid, the income entry points back at the invoice.
    const entry = await db.entry.create({
      data: {
        spaceId,
        type: "income",
        amountCents: 45350,
        gstCents: 4000,
        occurredOn: new Date("2026-11-20"),
        description: "Café Rio paid INV-0001",
        source: "invoice",
        sourceDocumentId: invoice.id,
      },
      include: { sourceDocument: true },
    });
    expect(entry.sourceDocument?.number).toBe("INV-0001");
  });

  it("refuses a line whose amount isn't quantity × unit price, rounded to the cent", async () => {
    const quote = await db.document.create({ data: { spaceId, type: "quote" } });
    await expectDbError(
      db.documentLine.create({
        data: {
          documentId: quote.id,
          position: 0,
          description: "Staff, 1.5 hours",
          quantity: "1.5",
          unitPriceCents: 3333,
          amountCents: 4999, // should be 5000
        },
      }),
      "document_lines_amount_matches",
    );
    await expectDbError(
      db.documentLine.create({
        data: {
          documentId: quote.id,
          position: 0,
          description: "Nothing",
          quantity: "0",
          unitPriceCents: 3333,
          amountCents: 0,
        },
      }),
      "document_lines_quantity_not_zero",
    );
  });

  it("refuses totals that don't add up, and a due date before the issue date", async () => {
    await expectDbError(
      db.document.create({
        data: { spaceId, type: "invoice", subtotalCents: 10000, gstCents: 1000, totalCents: 11001 },
      }),
      "documents_total_adds_up",
    );
    await expectDbError(
      db.document.create({
        data: {
          spaceId,
          type: "invoice",
          issuedOn: new Date("2026-11-14"),
          dueOn: new Date("2026-11-01"),
        },
      }),
      "documents_due_after_issue",
    );
  });

  it("keeps document numbers unique per Space and type", async () => {
    await db.document.create({ data: { spaceId, type: "invoice", number: "INV-0099" } });
    await expect(
      db.document.create({ data: { spaceId, type: "invoice", number: "INV-0099" } }),
    ).rejects.toThrow();
    // A quote may share the number, and receipts usually have none at all.
    await db.document.create({ data: { spaceId, type: "quote", number: "INV-0099" } });
    await db.document.create({ data: { spaceId, type: "receipt", status: "received" } });
    await db.document.create({ data: { spaceId, type: "receipt", status: "received" } });
  });

  it("nests folders, keeps smart rules as JSON objects, and never makes a folder its own parent", async () => {
    const invoices = await db.folder.create({ data: { spaceId, name: "Invoices" } });
    const year = await db.folder.create({
      data: { spaceId, name: "2026", parentId: invoices.id },
    });
    const unpaid = await db.folder.create({
      data: {
        spaceId,
        name: "Unpaid invoices",
        smartRule: { type: "invoice", status: ["sent", "overdue"] },
      },
    });
    expect(unpaid.smartRule).toEqual({ type: "invoice", status: ["sent", "overdue"] });

    const receipt = await db.document.create({
      data: { spaceId, type: "receipt", status: "received", folderId: year.id },
    });

    await expectDbError(
      db.folder.update({ where: { id: invoices.id }, data: { parentId: invoices.id } }),
      "folders_not_own_parent",
    );
    await expectDbError(
      db.folder.create({ data: { spaceId, name: "Bad rule", smartRule: ["not", "an", "object"] } }),
      "folders_smart_rule_object",
    );

    // Removing a folder for good removes its sub-folders; documents in them stay, unfiled.
    await db.folder.delete({ where: { id: invoices.id } });
    expect(await db.folder.findUnique({ where: { id: year.id } })).toBeNull();
    const kept = await db.document.findUniqueOrThrow({ where: { id: receipt.id } });
    expect(kept.folderId).toBeNull();
  });
});
