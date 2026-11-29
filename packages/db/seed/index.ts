/**
 * Seeds the two demo users from the FinCanvas idea, Maya and Arjun.
 *
 *   pnpm db:seed
 *
 * Safe to run again: it deletes and recreates only these two users (found by their
 * @demo.fincanvas.invalid emails) and leaves every other row alone. It refuses to run in
 * production.
 */
import { createDb } from "../src/client";
import { arjun } from "./arjun";
import { maya } from "./maya";
import { expandUser, writeUser } from "./write";

try {
  process.loadEnvFile();
} catch {
  // No .env file: use whatever is already in the environment.
}

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to seed demo users with NODE_ENV=production.");
  process.exit(1);
}

const db = createDb(process.env.DATABASE_URL ?? "");

try {
  for (const user of [maya, arjun]) {
    const expanded = expandUser(user);
    const { entries } = await writeUser(db, expanded);
    const spaces = expanded.spaces.map((space) => space.name).join(", ");
    console.log(`Seeded ${user.name} (${user.email}): ${spaces}; ${entries} entries.`);
  }
} finally {
  await db.$disconnect();
}
