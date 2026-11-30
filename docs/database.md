# Database

Postgres on Neon (AWS Sydney), through Prisma 7. Everything is in `packages/db`: the schema
(`prisma/schema.prisma`), migrations (`prisma/migrations/`), the client (`src/client.ts`) and the
demo data (`seed/`). Only the API and the worker may import it; a lint rule stops the web app.

## Rules every table follows

- **Money is whole cents** in integer columns (4520 = $45.20), never floats. All maths and
  formatting go through the helpers in `packages/shared/src/money.ts`.
- **Every money row stores its currency** (AUD by default).
- **Dates are calendar dates in the user's time zone** (`users.time_zone`); timestamps are
  `timestamptz`.
- **Every row belongs to a Space**, and every Space to its owner. Code filters by Space and checks
  ownership.
- **Financial records are soft-deleted** (`deleted_at`), so history and charts stay explainable.
- **IDs are UUIDv7**, made by Prisma.
- Tables are `snake_case` in Postgres and `PascalCase` in TypeScript.

## Tables

| Group               | Tables                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Core                | `users`, `spaces`, `space_links`, `categories`, `contacts`, `entries`, `audit_log`                                        |
| Documents           | `documents`, `document_lines`, `folders`                                                                                  |
| Canvas and planning | `boards`, `cards`, `chart_recipes`, `chart_recipe_spaces`, `chart_snapshots`, `goals`, `tasks`, `automations`, `memories` |
| AI records          | `agent_runs`, `run_steps`, `messages`, `pending_actions`                                                                  |
| Login               | `sessions`, `accounts`, `verifications` (see [Login](auth.md))                                                            |

Every table and column has a comment in `schema.prisma` explaining what it's for.

A few that are easy to get wrong:

- **Refunds** are negative amounts: a −1500 expense is $15.00 back.
- **Transfers** between a user's own Spaces are two entries: positive where the money arrived,
  negative where it left. They're neither income nor spending.
- **Invoice lines** store their amount as issued (quantity × unit price, rounded by
  `multiplyCents`), and the invoice's GST is worked out once on the total (the ATO's total
  invoice rule).
- **Agent costs** are in micro-dollars (1,000,000 = $1.00), because one call costs a fraction of
  a cent.

## Rules Postgres enforces

Some rules can't be written in Prisma's language, so they're raw SQL at the end of the migration
that creates the table. Prisma leaves them alone afterwards. Postgres refuses, for example:

- an entry of $0, or GST bigger than its amount;
- a currency that isn't three capital letters, an ABN that isn't 11 digits, a colour that isn't hex;
- an invoice line whose amount isn't quantity × unit price, rounded to the cent;
- an invoice whose total isn't subtotal + GST, or a due date before the issue date;
- a card that doesn't point at what its type shows, or a goal with no target;
- a time zone that isn't a real IANA name;
- **any edit to `audit_log`**: rows can be added, and removed with their Space, never changed.

Every foreign key has an index, and a test fails if a new one doesn't.

### AI records

- `agent_runs`: one per prompt. Status, the prompt, `prompt_version` (the system prompt it used),
  `input_tokens`, `cached_input_tokens` (the part served from Agentaus's cache, $0 today),
  `output_tokens`, and `cost_micro_aud` (1,000,000 = $1.00), all added up over the run's calls.
- `run_steps`: each step, numbered from 0, with its label, `summary` ("$13,039.50 from 11
  entries", Phase 3), tool, input, output and `data_refs`
  (`[{ "table": "entries", "ids": [...] }]`, the rows behind it).
- `messages`: each Space's chat, the prompt and answer of each run.
- `pending_actions`: a risky tool call waiting for the user's yes (step 2.5). The tool, the AI's
  exact arguments, the card's text (`title`), `status` (`pending`, `approved`, `rejected`,
  `failed`), who decided and when, and the tool's result once approved.

See [the agent loop](internals/agent-loop.md#the-loop-step-24) and
[the approval gate](internals/agent-loop.md#the-approval-gate-step-25) for how they're written.

## Changing the schema

1. Edit `prisma/schema.prisma`.
2. **If the change needs raw SQL rules:**
   `pnpm --filter @fincanvas/db exec prisma migrate dev --create-only --name <name>` writes the
   migration **without applying it**. Add the SQL to the end of the new `migration.sql`, then
   `pnpm db:migrate` applies it.
   **If not:** `pnpm --filter @fincanvas/db exec prisma migrate dev --name <name>` creates and
   applies it in one go.
3. `pnpm --filter @fincanvas/db generate` rebuilds the client (Turborepo commands do this by
   themselves).

Things that bite:

- **Never edit a migration that has been applied.** Prisma checks each file against what ran and
  stops with "was modified after it was applied". Make a new migration instead. On a throwaway
  development branch, `prisma migrate reset` starts over.
- **`db:migrate` creates new migrations; `db:deploy` only applies existing ones.** Use `deploy`
  to apply a teammate's migrations, and in CI and production.
- **Migrations through the pooled connection** can get stuck on Prisma's lock ("Timed out trying
  to acquire a postgres advisory lock"). Set `DIRECT_DATABASE_URL`. If a lock is still stuck,
  restart the compute in Neon, or end the connection holding it in Neon's SQL Editor:
  `SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND objid = 72707369;`
- **Don't create tables by hand** in Neon's SQL Editor: Prisma would want to reset the database.

## Demo data

`pnpm db:seed` creates (or recreates) two demo users with three months of data,
1 September to 28 November 2026. It only touches these two users.

| User                           | Password              | Spaces                                                        | Stories the data tells                                                                                                                                |
| ------------------------------ | --------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maya@demo.fincanvas.invalid`  | `maya-demo-password`  | Maya's Kitchen (catering, GST-registered), Personal, Overview | November income $13,039.50, up 12% on October. The week of 23 November earned $4,200, up 9%. Two invoices overdue. Groceries at 87% of a $600 budget. |
| `arjun@demo.fincanvas.invalid` | `arjun-demo-password` | Café job, Tutoring, Laptop fund, Overview                     | Saved $320 in November, $80 more than October. $900 is 60% of the $1,500 laptop goal.                                                                 |

The data is written as plain descriptions in `seed/maya.ts` and `seed/arjun.ts`, and
`seed/write.ts` turns it into rows. The numbers are fixed, not random, because later phases test
against them. All names are made up.
