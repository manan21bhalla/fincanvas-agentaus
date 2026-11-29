import { afterAll, describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/test-db";

// Checks the indexes are really in the database (step 1.8), so a later migration can't drop
// one unnoticed. Needs a real Postgres with the migrations applied; skipped when
// DATABASE_URL isn't set (CI). Reads the catalogue only: it creates no rows.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("Indexes in Postgres", () => {
  const db = createTestDb();

  afterAll(async () => {
    await db.$disconnect();
  });

  it("has the indexes the build guide asks for", async () => {
    const rows = await db.$queryRaw<{ indexname: string }[]>`
      SELECT indexname FROM pg_indexes WHERE schemaname = 'public'
    `;
    const names = rows.map((row) => row.indexname);
    expect(names).toEqual(
      expect.arrayContaining([
        // Space + date on entries: every chart, every "this month".
        "entries_space_id_occurred_on_idx",
        // Space + status on documents and tasks.
        "documents_space_id_status_idx",
        "tasks_space_id_status_due_on_idx",
        // The worker's "which automations are due?" every minute.
        "automations_next_run_at_idx",
      ]),
    );
  });

  it("indexes every foreign key", async () => {
    // A foreign key with no index starting with its columns makes deletes and joins scan the
    // whole table. This lists any, so a new table that forgets one fails here.
    const missing = await db.$queryRaw<{ table_name: string; constraint_name: string }[]>`
      SELECT c.conrelid::regclass::text AS table_name, c.conname AS constraint_name
      FROM pg_constraint c
      WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
        AND NOT EXISTS (
          SELECT 1 FROM pg_index i
          WHERE i.indrelid = c.conrelid
            AND (i.indkey::int2[])[0:cardinality(c.conkey) - 1] @> c.conkey
            AND (i.indkey::int2[])[0:cardinality(c.conkey) - 1] <@ c.conkey
        )
      ORDER BY 1, 2
    `;
    expect(missing).toEqual([]);
  });
});
