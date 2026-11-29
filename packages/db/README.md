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
| `pnpm db:seed`                         | Creates (or recreates) the demo users Maya and Arjun                                                    |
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

## Demo data

`pnpm db:seed` creates the two demo users from the FinCanvas idea, with three months of data
(1 September to 28 November 2026). It only ever deletes and recreates these two users, so it is
safe to run again. It refuses to run with `NODE_ENV=production`.

| User                                  | Spaces                                                        | Stories the data is built to tell                                                                                                                                                        |
| ------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Maya, `maya@demo.fincanvas.invalid`   | Maya's Kitchen (catering, GST-registered), Personal, Overview | November income $13,039.50, up 12% on October, mostly from two corporate clients. The week of 23 November earned $4,200, up 9%. Two invoices overdue. Groceries at 87% of a $600 budget. |
| Arjun, `arjun@demo.fincanvas.invalid` | Café job, Tutoring, Laptop fund, Overview                     | Saved $320 in November, $80 more than October. $900 is 60% of the $1,500 laptop goal.                                                                                                    |

Both can sign in (development only; the seed refuses to run in production):

| Email                          | Password              |
| ------------------------------ | --------------------- |
| `maya@demo.fincanvas.invalid`  | `maya-demo-password`  |
| `arjun@demo.fincanvas.invalid` | `arjun-demo-password` |

The data lives in `seed/maya.ts` and `seed/arjun.ts`, written as plain descriptions, and
`seed/write.ts` turns them into rows. `tests/seed/` checks every story number, and
`tests/seed/phase-1-check.test.ts` runs the Phase 1 check: a plain SQL query gives Maya's
November income exactly.
