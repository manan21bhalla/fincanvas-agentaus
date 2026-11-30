import { defineConfig } from "vitest/config";

// The engine has no .env of its own: its database tests use packages/db/.env, the same database
// Prisma and the db tests use. Without it (CI sets DATABASE_URL itself), they read the environment.
try {
  process.loadEnvFile("../db/.env");
} catch {
  // No packages/db/.env: use whatever is already in the environment.
}

export default defineConfig({
  // Database tests can be slow when every package's tests run at once (Turborepo); 5 s isn't
  // always enough for the first one to set up its users.
  test: { testTimeout: 15_000, hookTimeout: 30_000 },
});
