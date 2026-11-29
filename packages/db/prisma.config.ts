import { defineConfig } from "prisma/config";

// Prisma 7 no longer reads .env files by itself. Load packages/db/.env when it exists;
// on CI and in production DATABASE_URL comes from the environment instead.
try {
  process.loadEnvFile();
} catch {
  // No .env file: use whatever is already in the environment.
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    // `prisma db seed` (pnpm db:seed) runs this: the demo users Maya and Arjun.
    seed: "tsx seed/index.ts",
  },
  datasource: {
    // Migrations need a direct connection, not a pooled one. With Neon, set
    // DIRECT_DATABASE_URL to the connection string without "-pooler" in the host;
    // without it, DATABASE_URL is used for everything (fine for Docker Postgres).
    // `prisma generate` doesn't need a database, so a missing URL only fails
    // the commands that connect (migrate, studio), with Prisma's own clear error.
    url: process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL ?? "",
  },
});
