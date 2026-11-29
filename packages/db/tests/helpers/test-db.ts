import { createDb, type Db } from "../../src/client";

/**
 * The database client for tests that need Postgres.
 *
 * Those tests are skipped when DATABASE_URL isn't set (CI), but Vitest still runs a skipped
 * describe's body to collect its tests, so this must not throw there. Creating a client doesn't
 * connect, and a skipped suite never queries it, so a placeholder address is safe.
 */
export function createTestDb(): Db {
  return createDb(process.env.DATABASE_URL ?? "postgresql://skipped@127.0.0.1:1/skipped");
}
