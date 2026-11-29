import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";

/** The FinCanvas database client. Server-only: never import this in the web app. */
export type Db = PrismaClient;

/**
 * Create a database client for a Postgres connection string.
 *
 * Prisma 7 talks to Postgres through the `pg` driver (the "adapter").
 * Create one client per process (for example when the API starts) and reuse it:
 * each client keeps its own pool of connections.
 */
export function createDb(connectionString: string): Db {
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set, so the database client can't connect");
  }
  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({ adapter });
}

/** Ask the database a trivial question, to check the connection works. */
export async function checkDatabase(db: Db): Promise<{ ok: true; version: string }> {
  const rows = await db.$queryRaw<
    { version: string }[]
  >`SELECT current_setting('server_version') AS version`;
  const version = rows[0]?.version;
  if (!version) {
    throw new Error("The database answered, but without a version");
  }
  return { ok: true, version };
}
