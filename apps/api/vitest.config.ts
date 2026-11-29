import { defineConfig } from "vitest/config";

// Load apps/api/.env when it exists, so the Postgres login tests can find DATABASE_URL.
// The other tests build their settings explicitly and ignore it.
try {
  process.loadEnvFile();
} catch {
  // No .env file: the Postgres login tests are skipped.
}

export default defineConfig({
  test: {
    // Password hashing (scrypt) is deliberately slow; give the login tests room.
    testTimeout: 20_000,
  },
});
