import { afterAll, describe, expect, it } from "vitest";
import { checkDatabase, createDb } from "../src/client";
import { createTestDb } from "./helpers/test-db";

describe("createDb", () => {
  it("refuses an empty connection string with a clear message", () => {
    expect(() => createDb("")).toThrow(/DATABASE_URL is not set/);
  });
});

// Talks to a real Postgres, so it only runs when DATABASE_URL is set
// (on your machine via packages/db/.env: Neon, or Docker with `pnpm services:up`).
// CI has no database yet, so there it is skipped.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("connection to Postgres", () => {
  const db = createTestDb();

  afterAll(async () => {
    await db.$disconnect();
  });

  it("connects and reports Postgres 16 or newer", async () => {
    const result = await checkDatabase(db);
    expect(result.ok).toBe(true);
    // Neon (development) runs 16 and docker-compose.yml runs 18. The schema only uses
    // features both have, so it works on either (for example, no Postgres 18-only uuidv7()).
    const major = Number.parseInt(result.version, 10);
    expect(major).toBeGreaterThanOrEqual(16);
  });

  it("has the first migration applied", async () => {
    const rows = await db.$queryRaw<{ migration_name: string }[]>`
      SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL
    `;
    expect(rows.map((row) => row.migration_name)).toContainEqual(expect.stringMatching(/_init$/));
  });
});
