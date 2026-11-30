# Testing

```bash
pnpm check                              # everything: lint, typecheck, test
pnpm --filter @fincanvas/api test       # one package
pnpm --filter @fincanvas/db exec vitest # one package, re-running on save
```

## Where tests live

Each app and package keeps its tests in `tests/`, next to `src/`, laid out like `src/`. A test
imports the code it tests with `../src/...`. Shared test helpers go in `tests/helpers/` and are
not tests themselves.

```
packages/shared/tests/money.test.ts       tests packages/shared/src/money.ts
apps/api/tests/routes/me.test.ts          tests apps/api/src/routes/me.ts
apps/api/tests/helpers/api.ts             startApi, a cookie-keeping browser, test login settings
packages/db/tests/schema/                 the rules Postgres enforces, one file per schema step
packages/db/tests/seed/                   the demo data's stories, and the Phase 1 check
```

## Tests that need a database

Tests that talk to Postgres run only when `DATABASE_URL` is set, and are skipped otherwise:

```ts
describe.skipIf(!process.env.DATABASE_URL)("…", () => { … });
```

Create the client with `createTestDb()` from `tests/helpers/`, never `createDb(url ?? "")`:
Vitest still runs a skipped block's body, and an empty address throws there.

They read `DATABASE_URL` from the package's own `.env` (`packages/db/.env`, `apps/api/.env`).
`packages/engine` has no `.env` of its own and reads `packages/db/.env`.
Each test makes its own throwaway user and deletes it at the end, which removes everything that
user owns. The Phase 1 check re-seeds the demo users.

The engine's tool tests come in two parts: `tests/tools/tool.test.ts` checks the schemas the AI
sees and every argument check with no database at all, and `tests/tools/tools.test.ts` runs each
tool against Postgres (totals, `refs`, audit rows, and that another user's Space is refused). They
never use the demo data, because the Phase 1 check re-seeds it while other packages' tests run.
The live feed's state (`packages/shared/tests/live-feed-state.test.ts`) is tested without a
browser: the page only draws what `applyLiveFeedEvent` works out.

## Live checks against Agentaus

Not part of `pnpm check`: they cost a little credit and need your own key in `apps/api/.env`.

| Command                                                              | What it checks                                                                                                                                                                                                                |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter agentaus-check check`                                 | The raw Agentaus API: key, plain call, tool round trip                                                                                                                                                                        |
| `pnpm --filter agent-live-check check`                               | `packages/agent`: `chat`, `chatStream`, `extract`                                                                                                                                                                             |
| `pnpm --filter @fincanvas/agent try-payslip`                         | The payslip reader (step 5.2): 5 made-up payslip PDFs (text, scanned, columns, a wrong net, a letter), PASS/FAIL. `-- --only 2 --times 5` repeats one; `-- file.pdf` for your own                                             |
| `pnpm --filter @fincanvas/agent try-receipt`                         | The receipt reader (step 5.1): 5 sample receipts with known answers, one with a wrong ABN, and an email giving orders, PASS/FAIL. `-- --photos` runs them as photos through OCR; `-- file.txt` or `-- photo.jpg` for your own |
| `pnpm --filter @fincanvas/engine try-prompt`                         | The system prompt's rules hold, with no tools                                                                                                                                                                                 |
| `pnpm --filter @fincanvas/api phase-2-gate` (with `pnpm dev`)        | **The Phase 2 gate**, through the run endpoint: Maya's November income, "$45 on groceries" (dated today where she is), steps and token cost. `-- --times 3` to repeat                                                         |
| `pnpm --filter @fincanvas/api phase-3-gate` (with `pnpm dev`)        | **The Phase 3 gate**: "What did I spend on food this month vs last?" shows at least three live steps, and tapping "Pulling" lists the exact entries (checked against the database)                                            |
| http://localhost:8080/spaces/&lt;id&gt; (with `pnpm dev`, signed in) | The live feed by hand, in the browser: steps, tapping a step, approval cards, Try again, history                                                                                                                              |
| `pnpm --filter @fincanvas/engine try-agent`                          | The agent loop with Maya's data: November income, "$45 on groceries", and deleting it through an approval card, PASS/FAIL                                                                                                     |

Login tests run twice: once with Better Auth's in-memory database (no Postgres needed, so they
run everywhere), and once against Postgres to check the real tables.

## CI

GitHub Actions (`.github/workflows/ci.yml`) runs on every pull request and every push to `main`:

1. `pnpm install --frozen-lockfile` and `pnpm format:check`
2. A Postgres 16 service, with `pnpm --filter @fincanvas/db db:deploy` applying the migrations
3. `pnpm turbo run lint typecheck test build`

Turborepo only passes environment variables to a task if `turbo.json` lists them, so `test`
lists `DATABASE_URL` and `DIRECT_DATABASE_URL` under `passThroughEnv`. A new variable that tests
need must be added there too.

## Not yet

End-to-end tests in a real browser (Playwright), and the AI evaluation set, come in Phase 12.
