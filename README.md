# FinCanvas

**Canva for finances: type what you want, and AI does the rest.**

FinCanvas is an AI-powered, prompt-first finance platform for small businesses and individuals, built on the [Agentaus](https://agentaus.com.au) API by Trellis Data. Instead of menus, forms and accounting jargon, users get one prompt bar and a visual canvas of boards. AI agents build charts, answer money questions, create and send documents, organise files and remember the details, and users can watch every step the AI takes.

> Status: early development. This repo is being built for the ML Research Labs internship project brief (Agentaus).

## The problem

Business owners and individuals both need to know where their money goes, but finance tools are either built for accountants or too basic to help. They are hard to learn, full of manual work, give static reports, scatter records across email and folders, and never remember the business or person using them.

## What FinCanvas does

Everything is done by prompt, in plain English.

| Feature                   | Example prompt                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------ |
| Charts and insights       | "Show my sales growth this year."                                                    |
| Ask anything              | "Who are my best clients, and why was October slow?"                                 |
| Create and send documents | "Invoice Café Rio $450 for catering, due in 14 days, and send it."                   |
| Automations               | "Every Monday, remind clients who are more than 7 days overdue."                     |
| Goals and budgets         | "Set a $600 grocery budget and warn me when I hit 80%."                              |
| Folders and search        | "Move all 2025 quotes to Archive."                                                   |
| Memory                    | Each Space remembers its clients, prices and rules, so nobody explains things twice. |

## What makes it different

- **Spaces:** users create a Space for each part of their money life (a business, a job, a side hustle, a savings goal) and link them into an Overview for the combined picture.
- **Live feed:** a step-by-step feed shows what the AI is doing ("Pulling October sales... Calculating the change... Drawing the chart... Done."). Tap any step to see the data behind it.
- **Numbers you can trust:** Agentaus decides which tool to call; our code does the maths exactly, and every figure links back to the rows it came from. Money is stored as whole cents, never floats.
- **Charts that remember:** a chart is saved as a recipe, not a picture, so it reruns on new data and compares itself with the previous period.
- **Data stays in Australia:** AI processing runs on Agentaus, Australia's sovereign AI.

## How a prompt flows

1. The user types in the prompt bar.
2. The server builds the context: system prompt, Space profile, memory and recent chat.
3. The agent loop calls the Agentaus Chat Completions API with FinCanvas's custom tools.
4. Agentaus replies with tool calls. Our tools validate the arguments, check permissions and run exact database queries. Risky actions (sending, deleting, scheduling) wait for user approval.
5. Each step is logged and streamed to the live feed.
6. Results go back to Agentaus until it answers in plain text, and any new chart or document appears as a card on a board.

## Roadmap

| Milestone                 | Scope                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------- |
| 1. Foundations            | Repo, CI, database schema, money and GST helpers, demo seed data                    |
| 2. Agent core             | Agentaus client, agent loop with tool calling, live feed                            |
| 3. Spaces and inputs      | Spaces, templates, linked Spaces, typed entries, receipt reading                    |
| 4. Canvas and documents   | Boards, chart recipes, invoices following ATO tax invoice rules, folders and search |
| 5. Memory and automations | Per-Space memory, goals, tasks, scheduled automations, security, evaluation set     |

Later: payments, bank feeds, cash-flow forecasting, BAS summaries, voice prompts, mobile app, shared Spaces.

## Documentation

How everything works, kept up to date as we build: **[docs/](docs/README.md)**: [getting started](docs/getting-started.md), [API reference](docs/api.md), [login](docs/auth.md), [database](docs/database.md), [testing](docs/testing.md) and [shortcomings](docs/shortcomings.md) (what doesn't work as planned, and our workarounds).

## Getting started

### What you need

- **Node.js 24 or 26** (LTS). `.node-version` pins 26 for CI.
- **pnpm 12**: `npm install -g pnpm@12` (pnpm then uses the exact version in `package.json`).
- **Docker Desktop**, for Postgres and Caddy.

### First run

```bash
pnpm install                         # install everything
cp apps/api/.env.example apps/api/.env   # then put your Agentaus key in apps/api/.env
pnpm services:up                     # start Postgres and Caddy in Docker
pnpm dev                             # start the web app (3000) and API (4000)
```

Then open **http://localhost:8080** (Caddy). Always use this address, not 3000 or 4000:
Caddy sends `/api/*` to the API and everything else to the web app, like production.

- `http://localhost:8080` shows "API: connected" when the web app can reach the API.
- `http://localhost:8080/dev/hello` is a hidden test page: it streams a reply from Agentaus
  through the API. Each click spends a little Agentaus credit.

The API key is never committed: `.env` files are in `.gitignore`. Only the API gets secrets.
The web app never sees them.

### Everyday commands

| Command              | What it does                                       |
| -------------------- | -------------------------------------------------- |
| `pnpm dev`           | Run the web app and API with hot reload            |
| `pnpm check`         | Lint, typecheck and test everything (what CI runs) |
| `pnpm build`         | Production builds                                  |
| `pnpm format`        | Format every file with Prettier                    |
| `pnpm services:down` | Stop Postgres and Caddy (data is kept)             |

### Trying the AI agent

With the demo data seeded (`pnpm db:seed`) and your key in `apps/api/.env`:

**In the browser:** `pnpm dev`, open **http://localhost:8080/sign-in**, sign in as
`maya@demo.fincanvas.invalid` / `maya-demo-password`, then click one of her Spaces on the home page
(try **Personal**). Click an example prompt, such as "What did I spend on food this month vs
last?", or type your own, and press **Run**. The live feed shows "Thinking about your request" at
once, then each step as it happens ("Pulling spending on Groceries and Eating out for November
2026 vs October 2026" → "$613.20 vs $561.90 (+9%)"), any approval card, the answer and its cost.
**Tap a step** to see the filter, the totals and the exact entries behind it. Past runs are listed
under **Earlier**: **See how I did this** reopens their steps. A failed run offers **Try again**.

**The gates:** with `pnpm dev` running, `pnpm --filter @fincanvas/api phase-2-gate` and
`pnpm --filter @fincanvas/api phase-3-gate` sign in as Maya, run each phase's gate prompts through
the run endpoint, and check every figure against the database (`-- --times 3` to repeat).

**From the terminal:**

```bash
pnpm --filter @fincanvas/engine try-agent                  # Phase 2 gate prompts + approval card, PASS/FAIL
pnpm --filter @fincanvas/engine try-agent -- "What did I spend on ingredients each week in November?"
pnpm --filter @fincanvas/engine try-prompt                 # the system prompt alone, no tools
```

`try-agent` runs the real agent loop and prints its live feed: each step as it starts ("Pulling
income for November 2026") and finishes ("$13,039.50 from 11 entries"), any approval card ("Delete Groceries, $45.00 on 30 Nov 2026?"), the answer as it
streams, the tokens and the cost (about 0.3 to 0.8 cents a question), and saves the run like a real
one. Risky actions such as deleting never happen until the user approves the card. See [the agent loop](docs/internals/agent-loop.md) for how it
works and what each tool does.

### Trying the receipt and payslip readers

Phase 5 has started: `readReceipt` turns a receipt's text or photo into checked fields (shop,
ABN, date, total, GST, items, a suggested category), and `readPayslip` turns a payslip PDF
(text or scanned), photo or text into gross, tax, deductions, net, super, hours and the pay
period. Anything that doesn't check out comes back "needs review" with the reasons. There's no
upload screen yet (step 5.5), so try them from the terminal, with your key in `apps/api/.env`:

```bash
pnpm --filter @fincanvas/agent try-receipt                    # 5 sample receipts with known answers, PASS/FAIL
pnpm --filter @fincanvas/agent try-receipt -- --photos        # the same 5, as imperfect photos
pnpm --filter @fincanvas/agent try-receipt -- my-receipt.txt  # your own receipt, typed out
pnpm --filter @fincanvas/agent try-receipt -- my-receipt.jpg  # your own photo (JPEG, PNG or WebP)
pnpm --filter @fincanvas/agent try-payslip                    # 5 made-up payslip PDFs with known answers
pnpm --filter @fincanvas/agent try-payslip -- my-payslip.pdf  # your own payslip (PDF, photo or .txt)
```

About 1 cent a receipt, and 0.3 to 1.6 cents a payslip (Agentaus is asked up to 3 times until the
pay adds up). Agentaus can't take images, so a photo's text is read on your own
machine with Tesseract (free OCR, nothing to set up: `pnpm install` brings it), and only the
text goes to Agentaus. PDFs are read on your machine too (Mozilla's pdfjs). See
[receipts](docs/internals/receipts.md) for how it works and what it checks, and
[shortcomings](docs/shortcomings.md) for why.

### Repo layout

```
apps/
  web/        Next.js app: the canvas and pages. Calls only the API.
  api/        Express API: the agent loop, tools and all Agentaus calls.
packages/
  agent/      The Agentaus client (chat, chatStream, extract) and the receipt reader. Server only.
  config/     Shared TypeScript and ESLint settings
  db/         Prisma schema, migrations and the database client. Server only.
  engine/     The agent loop: system prompt, Space context, tools. Server only.
  shared/     Types, Zod schemas and helpers used by web and api
scripts/
  agentaus-check/     One-off check that the Agentaus key, plain calls and tool calls work
  agent-live-check/   Calls chat, chatStream and extract from packages/agent against the real Agentaus
infra/
  caddy/      Local reverse proxy config
```

More packages (`documents`) and the `worker` app arrive with the phases that need them.
Both scripts read the same `apps/api/.env` as the API and spend a few cents of Agentaus credit:
`pnpm --filter agentaus-check check` and `pnpm --filter agent-live-check check`.
What we've measured about Agentaus is in [docs/agentaus-notes.md](docs/agentaus-notes.md).

### Where tests live

Every app and package keeps its tests in a `tests/` folder next to `src/`, laid out like `src/`:

```
packages/shared/
  src/money.ts
  tests/money.test.ts           tests src/money.ts
apps/api/
  src/routes/health.ts
  tests/routes/health.test.ts   tests src/routes/health.ts
packages/db/
  tests/schema/                 database rules, one file per schema step
  tests/helpers/                shared test helpers (not tests themselves)
```

Tests import the code they test with `../src/...`. Name test files `<module>.test.ts`.

## Team

- Manan Bhalla ([@manan21bhalla](https://github.com/manan21bhalla))
- Taran ([@Tarankalsi](https://github.com/Tarankalsi))
