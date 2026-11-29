import { verifyPassword } from "better-auth/crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { arjun } from "../../seed/arjun";
import { maya } from "../../seed/maya";
import { expandUser, writeUser } from "../../seed/write";
import { createTestDb } from "../helpers/test-db";

// The Phase 1 check from the build guide: "the seed script builds both demo users, and a plain
// SQL query gives Maya's November income exactly." Needs a real Postgres with the migrations
// applied; skipped when DATABASE_URL isn't set (CI). Re-seeds the two demo users, which is safe:
// the seed only ever replaces those two.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("Phase 1 check", () => {
  const db = createTestDb();

  beforeAll(async () => {
    await writeUser(db, expandUser(maya));
    await writeUser(db, expandUser(arjun));
  }, 120_000);

  afterAll(async () => {
    await db.$disconnect();
  });

  it("builds both demo users with all their Spaces", async () => {
    const users = await db.user.findMany({
      where: { email: { in: [maya.email, arjun.email] } },
      include: { spaces: { orderBy: { createdAt: "asc" } } },
      orderBy: { name: "asc" },
    });
    expect(users.map((user) => [user.name, user.spaces.map((space) => space.name)])).toEqual([
      ["Arjun", ["Café job", "Tutoring", "Laptop fund", "Overview"]],
      ["Maya", ["Maya's Kitchen", "Personal", "Overview"]],
    ]);
  });

  it("gives Maya's November income exactly, with a plain SQL query", async () => {
    const rows = await db.$queryRaw<{ cents: bigint }[]>`
      SELECT sum(e.amount_cents) AS cents
      FROM entries e
      JOIN spaces s ON s.id = e.space_id
      JOIN users u ON u.id = s.owner_id
      WHERE u.email = ${maya.email}
        AND e.type = 'income'
        AND e.deleted_at IS NULL
        AND e.occurred_on BETWEEN DATE '2026-11-01' AND DATE '2026-11-30'
    `;
    expect(Number(rows[0]?.cents)).toBe(1303950); // $13,039.50
  });

  it("links every paid invoice to the payment that settled it", async () => {
    const unmatched = await db.$queryRaw<{ number: string }[]>`
      SELECT d.number
      FROM documents d
      JOIN spaces s ON s.id = d.space_id
      JOIN users u ON u.id = s.owner_id
      WHERE u.email = ${maya.email} AND d.status = 'paid'
        AND NOT EXISTS (
          SELECT 1 FROM entries e
          WHERE e.source_document_id = d.id AND e.amount_cents = d.total_cents
        )
    `;
    expect(unmatched).toEqual([]);
  });

  it("gives Maya and Arjun demo logins, with hashed passwords", async () => {
    for (const person of [maya, arjun]) {
      const account = await db.account.findFirstOrThrow({
        where: { user: { email: person.email }, providerId: "credential" },
      });
      expect(account.password).not.toContain(person.password);
      expect(
        await verifyPassword({ hash: account.password ?? "", password: person.password ?? "" }),
      ).toBe(true);
    }
  });

  it("can be seeded again without duplicating anything", async () => {
    await writeUser(db, expandUser(maya));
    const count = await db.user.count({ where: { email: maya.email } });
    const entries = await db.entry.count({ where: { space: { owner: { email: maya.email } } } });
    expect(count).toBe(1);
    expect(entries).toBe(124);
  }, 60_000);
});
