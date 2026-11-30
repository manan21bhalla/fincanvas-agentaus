# Recipes

Step-by-step ways to add common things, following how the codebase already does them.

## A protected API route

1. Create `apps/api/src/routes/<name>.ts` exporting `<name>Router(auth, db)`. Copy the shape of
   `routes/me.ts`.
2. Put `requireUser(auth)` before the handler, and read the person with `signedInUser(res)`.
3. **Filter every query by the user's own Spaces**, and leave out `deleted_at` rows.
4. If the web app reads the response, define its shape as a Zod schema in `packages/shared/src/`
   and export it from `index.ts`. Build the response with that type.
5. Mount it in `apps/api/src/app.ts` with `app.use("/api", <name>Router(services.auth, services.db))`.
6. Test it in `apps/api/tests/routes/<name>.test.ts`: 401 when signed out (runs in CI with the
   in-memory login), and the real behaviour against Postgres in a `describe.skipIf(!url)` block.
   Use `startApi`, `browser` and `createTestDb` from `tests/helpers/api.ts`.
7. Add it to [docs/api.md](../api.md).

## A new table or column

1. Edit `packages/db/prisma/schema.prisma`. Follow the rules at the top of the file: cents as
   `Int`, `@map` to `snake_case`, UUIDv7 ids, `deleted_at` for financial records, a comment on
   every field.
2. Index every foreign key with `@@index` (a test fails if you don't).
3. If it needs rules Prisma can't express (CHECK constraints, triggers), create the migration with
   `--create-only`, add the SQL to the end of the new `migration.sql`, then apply. Otherwise
   create and apply in one go. See [Database](../database.md#changing-the-schema).
4. Prove each rule in a test under `packages/db/tests/schema/`, with `expectDbError` naming the
   constraint.
5. Update [docs/database.md](../database.md).

## A test

- Put it in the package's `tests/` folder, mirroring `src/`: `src/x/y.ts` → `tests/x/y.test.ts`.
- Pure logic needs nothing else. Anything that needs Postgres goes in
  `describe.skipIf(!process.env.DATABASE_URL)`, with `createTestDb()`.
- Make your own throwaway user with a random email, and delete it in `afterAll`. Never depend on
  another test's data.

## A web page

1. `apps/web/app/<path>/page.tsx` for the page (server component, sets `metadata`).
2. Anything interactive goes in a separate `"use client"` component next to it.
3. Call the API with relative URLs (`/api/...`) and parse responses with the schema from `shared`.
4. Never import `@fincanvas/db` or `@fincanvas/agent` (lint stops you).

## Showing an API error on a page

When a `fetch` to our API fails, show `await responseErrorMessage(res)` (from `@fincanvas/shared`):
it uses the API's own JSON `error` when there is one, and otherwise a plain message for the status,
such as "FinCanvas isn't answering right now. It may be restarting, so try again in a moment." for a
502 from Caddy. When `fetch` itself throws a `TypeError` (no answer at all), show
`UNREACHABLE_MESSAGE`. Never show a status code on its own.

## A new setting (environment variable)

1. Add it to the Zod schema in `apps/api/src/env.ts`, with a comment and a safe default where
   there is one. Test it in `apps/api/tests/env.test.ts`.
2. Add it, without a real value, to `apps/api/.env.example`.
3. If tests need it, add it to `passThroughEnv` for `test` in `turbo.json`, and to CI.
4. Add it to the table in [docs/getting-started.md](../getting-started.md).

## A change to the demo data

1. Edit `packages/db/seed/maya.ts` or `arjun.ts`.
2. If a story number changes, update `tests/seed/maya.test.ts` or `arjun.test.ts` and
   [docs/database.md](../database.md#demo-data). Later phases test against these numbers, so
   change them deliberately.
3. `pnpm db:seed` and `pnpm check`.

## A new AI tool

1. Create `packages/engine/src/tools/<name>.ts` with `defineTool({ name, description, input, run })`.
   Copy the shape of `query-entries.ts` or `categories.ts`.
2. **`input` is a `z.strictObject`**, with `.describe()` on any field whose meaning isn't obvious.
   Reuse `isoDate`, `amountField` (text to cents) and `nameField` from `fields.ts`. The JSON schema
   the AI sees is made from it.
3. **The description is one line.** Every tool schema is resent on every call, so keep both short.
4. In `run(ctx, input)`: **filter every query by `ctx.spaceId`** and leave out deleted rows. Do all
   maths with the money helpers. Throw `ToolInputError` with a message that tells the AI how to fix
   the call (list the valid choices).
5. Add its label template to `LABEL_TEMPLATES` in `tools/labels.ts` and write `label(input,
spaces)` with `fillLabel` ("Pulling income for November 2026"; use `fromSpace` if it can read a
   linked Space), and `summary(data)` ("$13,039.50
   from 11 entries"): what the live feed shows when the step starts and finishes. Keep both short
   and true. Then return `{ data, refs }` from `run`: small data with amounts already formatted (`formatAud`), and the ids of
   the rows behind any figure in `refs`.
6. **If it changes data**, do the change and `writeAudit` in one `ctx.db.$transaction`.
   Set `risk`: `"safe"` for reading, drafting and filing; `"needs_approval"` for sending, deleting
   and scheduling. A needs-approval tool also needs `confirm(ctx, input)`: check the call could
   run (throw `ToolInputError` if not) and return the approval card's text.
7. Add it to `PHASE_2_TOOLS` (or the list for its phase) in `tools/index.ts`, and to the name list
   test in `tests/tools/tool.test.ts`.
8. Test it in `tests/tools/` against Postgres: the result, its `refs`, the audit row, another
   user's Space, and each error message.
9. Add it to the tool table in [agent-loop.md](agent-loop.md).
