# @fincanvas/db

The FinCanvas database: the Prisma schema, its migrations and the database client.
Only the API and the worker use it. The web app is not allowed to import it (a lint rule enforces this).

## Setup (once)

1. Start Postgres: `pnpm services:up` (from the repo root, with Docker Desktop running).
2. Create `packages/db/.env`. Git ignores `.env` files. Pick one database:

   **Neon** (what we use for development). Each developer uses their own Neon branch, so
   one person's migrations never break the other's database. Copy both strings from the
   Neon dashboard, and use `sslmode=verify-full` (Neon's default `require` prints a warning):

   ```
   # Pooled (host contains -pooler): used by the app
   DATABASE_URL="postgresql://...-pooler...neon.tech/neondb?sslmode=verify-full"
   # Direct (no -pooler): used by Prisma for migrations
   DIRECT_DATABASE_URL="postgresql://...neon.tech/neondb?sslmode=verify-full"
   ```

   **Or local Docker** (works offline, run `pnpm services:up` first):

   ```
   DATABASE_URL="postgresql://fincanvas:fincanvas@localhost:5432/fincanvas"
   ```

3. `pnpm install` (this also downloads Prisma's migration engine).
4. `pnpm --filter @fincanvas/db generate` builds the client in `src/generated`.
5. `pnpm db:deploy` applies the migrations.

Turborepo commands (`pnpm check`, `pnpm dev`, `pnpm turbo run test`) build the client first by themselves.
Plain `pnpm --filter @fincanvas/db test` does not, so run `generate` first after changing the schema.

## Everyday commands

| Command (from the repo root)           | What it does                                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `pnpm db:migrate`                      | After editing `schema.prisma`: creates a new migration and applies it                                   |
| `pnpm db:deploy`                       | Applies migrations that haven't run yet, without creating any (CI, staging, prod)                       |
| `pnpm db:studio`                       | Opens Prisma Studio to browse the data                                                                  |
| `pnpm --filter @fincanvas/db generate` | Rebuilds the client in `src/generated` (Turborepo also does this before typecheck, test, build and dev) |

## Rules

- **Never edit a migration that has been merged.** Change `schema.prisma` and make a new migration instead.
- **Money is whole cents** (`Int` or `BigInt`), never `Float` or `Decimal`. Use the helpers in `@fincanvas/shared`.
- `src/generated/` is rebuilt from the schema and is not committed.

## Using the client

```ts
import { checkDatabase, createDb } from "@fincanvas/db";

const db = createDb(process.env.DATABASE_URL ?? "");
await checkDatabase(db); // { ok: true, version: "18.x" }
```

Create one client when the process starts and reuse it.
