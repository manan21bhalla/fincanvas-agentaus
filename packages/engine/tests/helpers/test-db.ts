import { createDb, type Db } from "@fincanvas/db";

/**
 * The database client for tests that need Postgres. Those tests are skipped when DATABASE_URL
 * isn't set, but Vitest still runs a skipped describe's body; creating a client doesn't connect,
 * so a placeholder address is safe there.
 */
export function createTestDb(): Db {
  return createDb(process.env.DATABASE_URL ?? "postgresql://skipped@127.0.0.1:1/skipped");
}
