import { defineConfig } from "vitest/config";

// Load packages/db/.env when it exists, so the connection tests can find DATABASE_URL.
try {
  process.loadEnvFile();
} catch {
  // No .env file: the connection tests are skipped.
}

export default defineConfig({
  test: {
    // Database tests can be slower than unit tests on a cold Docker container.
    testTimeout: 15_000,
  },
});
