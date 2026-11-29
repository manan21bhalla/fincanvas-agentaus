import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "./client";

// These tests check the rules the database itself enforces (Schema A), so they need a real
// Postgres with the migrations applied. They are skipped when DATABASE_URL isn't set (CI).
// Each run creates its own test user and deletes it at the end, which removes everything else.
const url = process.env.DATABASE_URL;

/** Expect a database error that mentions `name` (a constraint, or the audit trigger's message). */
async function expectDbError(promise: Promise<unknown>, name: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    const err = error as { message?: unknown; meta?: unknown };
    const text = `${String(err.message)} ${JSON.stringify(err.meta ?? {})}`;
    expect(text, "the database error should name the rule that stopped it").toContain(name);
    return;
  }
  expect.fail(`expected the database to refuse this (${name}), but it was accepted`);
}

describe.skipIf(!url)("Schema A rules in Postgres", () => {
  const db = createDb(url ?? "");
  const email = `schema-test-${randomUUID()}@example.invalid`;
  let userId = "";
  let spaceId = "";

  beforeAll(async () => {
    const user = await db.user.create({ data: { email, name: "Schema Test" } });
    userId = user.id;
    const space = await db.space.create({ data: { ownerId: userId, name: "Test business" } });
    spaceId = space.id;
  });

  afterAll(async () => {
    // Deleting the user removes their Spaces, and with them every entry, category,
    // contact, link and audit row. This also proves those cascades work.
    if (userId) await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  });

  it("gives new rows UUIDv7 ids, AUD and the Sydney time zone by default", async () => {
    const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(user.timeZone).toBe("Australia/Sydney");
    const space = await db.space.findUniqueOrThrow({ where: { id: spaceId } });
    expect(space.currency).toBe("AUD");
    expect(space.settings).toEqual({});
  });

  it("saves an entry with its category and contact, in whole cents", async () => {
    const category = await db.category.create({
      data: { spaceId, name: "Catering income", kind: "income", colour: "#2F855A" },
    });
    const contact = await db.contact.create({
      data: { spaceId, name: "Café Rio", kind: "client", abn: "51824753556" },
    });
    const entry = await db.entry.create({
      data: {
        spaceId,
        type: "income",
        amountCents: 45000,
        gstCents: 4091,
        occurredOn: new Date("2026-11-14"),
        description: "Café Rio, Friday lunch",
        categoryId: category.id,
        contactId: contact.id,
      },
    });
    expect(entry.amountCents).toBe(45000);
    expect(entry.currency).toBe("AUD");
    expect(entry.source).toBe("manual");
    expect(entry.status).toBe("confirmed");
    expect(entry.occurredOn.toISOString()).toBe("2026-11-14T00:00:00.000Z");
  });

  it("refuses an entry of zero cents", async () => {
    await expectDbError(
      db.entry.create({
        data: {
          spaceId,
          type: "expense",
          amountCents: 0,
          occurredOn: new Date(),
          description: "x",
        },
      }),
      "entries_amount_not_zero",
    );
  });

  it("allows a refund (negative amount) but not GST larger than the amount", async () => {
    await db.entry.create({
      data: {
        spaceId,
        type: "expense",
        amountCents: -1500,
        gstCents: -136,
        occurredOn: new Date("2026-11-15"),
        description: "Refund: returned platters",
      },
    });
    await expectDbError(
      db.entry.create({
        data: {
          spaceId,
          type: "expense",
          amountCents: 1000,
          gstCents: 1001,
          occurredOn: new Date(),
          description: "x",
        },
      }),
      "entries_gst_within_amount",
    );
  });

  it("refuses badly formed currency, ABN and colour values", async () => {
    await expectDbError(
      db.entry.create({
        data: {
          spaceId,
          type: "expense",
          amountCents: 100,
          currency: "aud",
          occurredOn: new Date(),
          description: "x",
        },
      }),
      "entries_currency_code",
    );
    await expectDbError(
      db.contact.create({ data: { spaceId, name: "x", abn: "51 824 753" } }),
      "contacts_abn_digits",
    );
    await expectDbError(
      db.category.create({ data: { spaceId, name: "x", kind: "expense", colour: "green" } }),
      "categories_colour_hex",
    );
  });

  it("refuses a confidence outside 0 to 1", async () => {
    await expectDbError(
      db.entry.create({
        data: {
          spaceId,
          type: "expense",
          amountCents: 100,
          confidence: 1.5,
          occurredOn: new Date(),
          description: "x",
        },
      }),
      "entries_confidence_range",
    );
  });

  it("allows only one category with the same name and kind per Space", async () => {
    await db.category.create({ data: { spaceId, name: "Groceries", kind: "expense" } });
    await expect(
      db.category.create({ data: { spaceId, name: "Groceries", kind: "expense" } }),
    ).rejects.toThrow();
    // The same name as the other kind is fine.
    await db.category.create({ data: { spaceId, name: "Groceries", kind: "income" } });
  });

  it("links an Overview to a Space, but never a Space to itself", async () => {
    const overview = await db.space.create({
      data: { ownerId: userId, name: "Overview", template: "overview" },
    });
    await db.spaceLink.create({ data: { fromSpaceId: overview.id, toSpaceId: spaceId } });
    const links = await db.spaceLink.findMany({ where: { fromSpaceId: overview.id } });
    expect(links.map((link) => link.toSpaceId)).toEqual([spaceId]);

    await expectDbError(
      db.spaceLink.create({ data: { fromSpaceId: spaceId, toSpaceId: spaceId } }),
      "space_links_not_self",
    );
  });

  it("keeps audit rows append-only", async () => {
    const row = await db.auditLog.create({
      data: {
        spaceId,
        tableName: "entries",
        rowId: randomUUID(),
        action: "create",
        actorType: "user",
        actorUserId: userId,
        after: { amountCents: 4520 },
      },
    });
    await expectDbError(
      db.auditLog.update({ where: { id: row.id }, data: { after: { amountCents: 1 } } }),
      "audit_log rows cannot be changed",
    );
    await expectDbError(
      db.auditLog.update({ where: { id: row.id }, data: { actorType: "system" } }),
      "audit_log rows cannot be changed",
    );
  });
});
