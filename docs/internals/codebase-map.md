# Codebase map

## Who may import whom

Arrows point at what a package may import. Lint rules enforce the two that matter most for
security: the web app can never import server code, and the Agentaus client can never reach the
database.

```mermaid
flowchart TD
  web[apps/web] --> shared[packages/shared]
  api[apps/api] --> engine[packages/engine]
  api --> db[packages/db]
  api --> agent[packages/agent]
  api --> shared
  engine --> agent
  engine --> db
  engine --> shared
  db --> shared
  agent --> shared
```

| Package           | Imports         | Never imports                                                    | Enforced by                           |
| ----------------- | --------------- | ---------------------------------------------------------------- | ------------------------------------- |
| `apps/web`        | `shared`        | `db`, `agent` (no keys, no database in the browser)              | `packages/config/eslint/next.js`      |
| `packages/agent`  | `shared`        | anything else, so it can be used by the API and the worker alike | `packages/agent/eslint.config.js`     |
| `packages/shared` | nothing of ours | anything server-only (it runs in the browser too)                | its `tsconfig.json` has no Node types |

## apps/api: the server

Express 5. The only process that holds secrets.

| File                      | What it's for                                                                                                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/server.ts`           | Starts the process: reads settings, creates the one database client and login, listens, shuts down cleanly                                                                                    |
| `src/app.ts`              | Builds the Express app without starting it (so tests can run it on a random port). The order matters: login routes first, then `express.json()`, then routes, then the 404 and error handlers |
| `src/env.ts`              | Reads and checks every environment variable once, at start-up, with Zod. A bad value stops the server with a clear message                                                                    |
| `src/auth.ts`             | All login settings (Better Auth): passwords, sessions, cookies, origin check                                                                                                                  |
| `src/require-user.ts`     | `requireUser` (the guard for protected routes) and `signedInUser` (who passed it)                                                                                                             |
| `src/agentaus.ts`         | Builds the API's one Agentaus client from its settings                                                                                                                                        |
| `src/routes/health.ts`    | `GET /api/health`                                                                                                                                                                             |
| `src/routes/me.ts`        | `GET /api/me`: the signed-in user and their Spaces. The first route that enforces "only your own Spaces"                                                                                      |
| `src/routes/spaces.ts`    | `POST /api/spaces`: create a Space from a blueprint (4.2); 400 with every problem, 409 for a taken name                                                                                       |
| `src/dev/hello.ts`        | `GET /api/dev/hello`: the Phase 0 streaming test, development only                                                                                                                            |
| `src/routes/runs.ts`      | The run endpoints (Phase 3): start a run and stream its live feed, the history, one run, one step, approval cards                                                                             |
| `scripts/phase-2-gate.ts` | The Phase 2 gate (step 2.7): signs in as Maya, runs the gate prompts through the run endpoint, checks them against the database                                                               |
| `scripts/phase-3-gate.ts` | The Phase 3 gate (step 3.7): times the live steps, taps each "Pulling" step and checks its entries against the database                                                                       |
| `tests/helpers/api.ts`    | `startApi`, a cookie-keeping test `browser`, test login settings, `createTestDb`                                                                                                              |

## apps/web: the pages

Next.js 16 (App Router). Talks only to the API, over the same address.

| File                                | What it's for                                                                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `app/layout.tsx`, `app/globals.css` | The page shell and placeholder styles (the real design comes in Phase 6)                                                          |
| `app/page.tsx`                      | Home: API status and the account panel                                                                                            |
| `app/api-status.tsx`                | "API: connected", from `GET /api/health`                                                                                          |
| `app/account-panel.tsx`             | Who's signed in and their Spaces, from `GET /api/me`; Sign out; + New Space                                                       |
| `app/sign-in/`, `app/sign-up/`      | The login pages. `page.tsx` is the page, `*-form.tsx` the interactive form                                                        |
| `lib/auth-client.ts`                | Better Auth's browser client, and `friendlyAuthError` (error codes in plain English)                                              |
| `app/dev/hello/`                    | The hidden streaming test page                                                                                                    |
| `app/spaces/[spaceId]/`             | A Space's page: prompt bar, live feed, step side panel, Try again, history (Phase 3)                                              |
| `app/spaces/new/`                   | New Space (4.4): pick a template or start blank, then customise it (untick, add your own categories, goal amount, GST) and create |
| `app/spaces/[spaceId]/settings/`    | A Space's settings (4.7b): tick which of your other Spaces it can read                                                            |

## packages/shared: used by the browser and the server

No Node-only code. Every shape both sides read lives here as a Zod schema.

| File                                | What it's for                                                                                                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/money.ts`                      | **All money maths**: cents, GST (one-eleventh, ATO rounding), multiplying by quantities, parsing and formatting AUD                                                            |
| `src/abn.ts`                        | `normaliseAbn` and `isValidAbn`: the ATO's ABN check (receipts now, invoices in Phase 7)                                                                                       |
| `src/api-errors.ts`                 | `responseErrorMessage` and `UNREACHABLE_MESSAGE`: what a page tells the user when a call to our API fails (never a raw "HTTP 502")                                             |
| `src/me.ts`                         | The shape of `GET /api/me`                                                                                                                                                     |
| `src/auth.ts`                       | Password length rules (the API and the sign-up form both use them)                                                                                                             |
| `src/health.ts`, `src/dev-hello.ts` | Shapes for the health check and the streaming test                                                                                                                             |
| `src/live-feed.ts`                  | The live feed's events (step 3.1): one Zod schema each, the `LiveFeedEvent` type, and `parseLiveFeedEvent`                                                                     |
| `src/live-feed-state.ts`            | `applyLiveFeedEvent`, `startFeed`, `feedFromRun`: what the feed shows, as pure functions the page draws                                                                        |
| `src/runs.ts`                       | Shapes of the run endpoints: history, run detail, step detail with its entries, approvals                                                                                      |
| `src/apply-blueprint.ts`            | `applyBlueprint` (4.2): checks a blueprint and creates the Space and everything in it in one transaction; links Overviews                                                      |
| `src/draft-blueprint.ts`            | `draftBlueprint` (4.5): a sentence becomes a proposed blueprint: the AI picks a template, name, categories and GST; our code builds the rest; one retry, then a blank fallback |
| `src/space-links.ts`                | `listSpaceLinks`, `setSpaceLinks` (4.7b): which Spaces a Space reads; only the user's own, in one transaction with charts and audit                                            |
| `src/sse.ts`                        | Reading and writing server-sent events (streaming)                                                                                                                             |
| `src/charts/recipe.ts`              | The chart recipe (6.1): what a chart shows, as fixed options; relative ranges only; refuses mixes that can't be drawn                                                          |
| `src/blueprint.ts`                  | The Space blueprint (4.1): everything a new Space starts with, cross-checked; amounts as text become cents                                                                     |
| `src/spaces.ts`                     | Shapes of the Space endpoints: the create request and response, the list of blueprint problems                                                                                 |
| `src/templates.ts`                  | The 10 Space templates (4.3): lean blueprints built from the picker's answers; `findTemplate`                                                                                  |
| `src/customise.ts`                  | `blueprintChecklist` and `customiseBlueprint` (4.4): what a template would create as a checklist, and the blueprint with the user's choices applied                            |

## packages/db: the database

| Path                   | What it's for                                                                                                                     |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `prisma/schema.prisma` | Every table and column, with comments saying what each is for                                                                     |
| `prisma/migrations/`   | One folder per change, applied in order. Raw SQL rules sit at the end of the migration that made the table                        |
| `prisma.config.ts`     | Where Prisma finds the schema and the database (direct connection for migrations)                                                 |
| `src/client.ts`        | `createDb(url)` (Prisma through the `pg` driver) and `checkDatabase`                                                              |
| `src/index.ts`         | `createDb`, `checkDatabase`, the `Db` type, and Prisma's generated types (`Prisma.EntryWhereInput`…) for code that builds queries |
| `src/generated/`       | The Prisma client, rebuilt by `prisma generate`. Not committed                                                                    |
| `seed/`                | The demo users. `maya.ts` and `arjun.ts` describe them in plain data, `write.ts` turns that into rows, `index.ts` runs it         |
| `tests/schema/`        | One file per schema step: proves each rule Postgres enforces                                                                      |
| `tests/seed/`          | Proves the demo data tells its stories, and the Phase 1 check                                                                     |

## packages/agent: the Agentaus client (owner: Manan)

Every call to Agentaus goes through here, with retries, a timeout, the out-of-credits alert and
cost tracking. It also holds the receipt reader, with the OCR that reads photos (Phase 5). It
may use `@fincanvas/shared`, zod, the OCR packages (tesseract.js and sharp) and the PDF
packages (pdfjs-dist and @napi-rs/canvas), and never the database.

| File                             | What it's for                                                                                                              |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `src/client.ts`                  | `createAgentausClient`: `chat`, `chatStream`, `extract`                                                                    |
| `src/stream.ts`                  | Turns Agentaus's stream into text pieces and tool calls                                                                    |
| `src/extract.ts`                 | Structured answers checked against a Zod schema                                                                            |
| `src/errors.ts`                  | `AgentausError`, with a code for each kind of failure                                                                      |
| `src/cost.ts`                    | `costMicroAud`: what a call cost, in micro-dollars; `addUsage` adds calls up (a payslip's tries)                           |
| `src/receipts.ts`                | `readReceipt` (step 5.1): a receipt's text or photo to checked fields, or "needs review"; `checkReceipt`                   |
| `src/ocr.ts`                     | `ocrReceiptImage`: a photo's text, read on our server with Tesseract after sharp cleans it up (Agentaus can't take images) |
| `tests/fixtures/`                | A made-up receipt image for the OCR tests                                                                                  |
| `src/payslips.ts`                | `readPayslip` (step 5.2): a payslip PDF, scan, photo or text to checked fields; up to 3 tries until the pay adds up        |
| `src/pdf.ts`                     | `readPdfText` (a PDF's text, line by line) and `renderPdfPage` (a page as an image, for OCR), with pdfjs                   |
| `src/reading.ts`                 | Shared by the readers: `australianDate`, `asData` (a document as data), the output cap                                     |
| `tests/helpers/make-pdf.ts`      | Makes up payslip PDFs (text and scanned) for tests and `try-payslip`                                                       |
| `scripts/try-payslip.ts`         | Reads made-up payslips (or your file) with real Agentaus, PASS/FAIL                                                        |
| `scripts/try-receipt.ts`         | Reads sample receipts (or your file) with real Agentaus, PASS/FAIL                                                         |
| `src/types.ts`, `src/schemas.ts` | Message, tool and response types                                                                                           |

## packages/engine: the agent loop

The loop that turns a prompt into tool calls and an answer. Server only; uses `packages/agent` to
talk to Agentaus and `packages/db` for data. Built up through Phase 2; Phase 4 adds creating Spaces.

| File                                                                               | What it's for                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/dates.ts`                                                                     | `todayIn(timeZone)`: today's date and label where the user is, not on the UTC server                                                                                                                                                                                                                              |
| `src/space-context.ts`                                                             | `loadSpaceContext`: ownership check, then the Space, categories, links and memories                                                                                                                                                                                                                               |
| `src/system-prompt.ts`                                                             | `SYSTEM_RULES`, `PROMPT_VERSION`, `asData` and `buildSystemMessage`                                                                                                                                                                                                                                               |
| `src/tools/tool.ts`                                                                | `defineTool`, `toolDefinitions` (strict JSON schemas), `executeToolCall` (checks, permission, errors)                                                                                                                                                                                                             |
| `src/tools/fields.ts`                                                              | Shared input fields: dates, amounts as text to cents, names                                                                                                                                                                                                                                                       |
| `src/tools/records.ts`                                                             | Category and contact lookup by name, how entries look to the AI, audit rows                                                                                                                                                                                                                                       |
| `src/tools/query-entries.ts`, `add-entries.ts`, `change-entry.ts`, `categories.ts` | The six Phase 2 tools                                                                                                                                                                                                                                                                                             |
| `src/run-agent.ts`                                                                 | `runAgent`: one prompt answered. Run record, messages, tool rounds, steps, usage, 8-round limit                                                                                                                                                                                                                   |
| `src/approvals.ts`                                                                 | `decideAction` (approve or reject a held call, once, owner only) and `listPendingActions`                                                                                                                                                                                                                         |
| `src/runs.ts`                                                                      | `listRuns`, `getRun`, `getStepDetail`: saved runs read back, owner only                                                                                                                                                                                                                                           |
| `src/tools/labels.ts`                                                              | `LABEL_TEMPLATES`, `fillLabel`, `fromSpace`: one label template per tool (step 3.3)                                                                                                                                                                                                                               |
| `src/tools/index.ts`                                                               | `PHASE_2_TOOLS`, the list sent to Agentaus                                                                                                                                                                                                                                                                        |
| `src/index.ts`                                                                     | What other packages may import                                                                                                                                                                                                                                                                                    |
| `scripts/try-prompt.ts`, `scripts/try-agent.ts`, `scripts/try-draft.ts`            | Live checks against Agentaus with Maya's demo data                                                                                                                                                                                                                                                                |
| `tests/`                                                                           | Dates, prompt contents and injection, tool schemas and argument checks, and (with Postgres) who may load which Space, every tool's results, refs and audit rows, the loop (`run-agent.test.ts`) and the approval gate (`approvals.test.ts`). `tests/helpers/fake-agentaus.ts` is a scripted stand-in for Agentaus |

## packages/config: shared settings

TypeScript settings (`tsconfig/`) and ESLint settings (`eslint/`) every package extends.

## Outside the packages

| Path                       | What it's for                                                                                               |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `infra/caddy/Caddyfile`    | Local reverse proxy on :8080: `/api/*` to the API, everything else to the web app                           |
| `docker-compose.yml`       | Caddy, and a local Postgres for offline work                                                                |
| `.github/workflows/ci.yml` | CI: format check, a Postgres service, migrations, then lint, typecheck, test, build                         |
| `turbo.json`               | Task order and caching. `generate` runs before typecheck, test and build. Lists the variables tests may see |
| `pnpm-workspace.yaml`      | The packages, the one version list (catalog), and which install scripts may run                             |
| `scripts/`                 | One-off checks against the real Agentaus (owner: Manan)                                                     |
