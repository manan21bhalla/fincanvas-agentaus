# FinCanvas

**Canva for finances: type what you want, and AI does the rest.**

FinCanvas is an AI-powered, prompt-first finance platform for small businesses and individuals, built on the [Agentaus](https://agentaus.com.au) API by Trellis Data. Instead of menus, forms and accounting jargon, users get one prompt bar and a visual canvas of boards. AI agents build charts, answer money questions, create and send documents, organise files and remember the details, and users can watch every step the AI takes.

> Status: in development, as our project for an internship application to ML Research Labs
> (built on Agentaus). Working now: login, Spaces with demo data, the AI agent with its tools and
> approval cards, the live feed, and the receipt and payslip readers. To run and test it
> yourself, see [Run it yourself](#run-it-yourself).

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

## Run it yourself

Everything runs on your own computer: the web app, the API and a Postgres database in Docker.
Only the AI calls go out, to Agentaus. Follow the steps in order: about 10 minutes the first time.

**You get your own database, not ours.** There's no shared or hosted server to connect to. The
setup creates a fresh, empty Postgres on your computer (step 2), builds its tables, and fills it
with **made-up demo data**: two fictional users, Maya and Arjun, with three months of entries.
Anything you add, ask or delete stays in your copy, and `pnpm db:seed` resets it whenever you
like. You use your own Agentaus key, so the AI questions you ask are billed to your account
(about 1 cent each). No real person's data is in the repo.

### 1. What you need

| Tool                | Version                         | Check with      | Get it                                                                         |
| ------------------- | ------------------------------- | --------------- | ------------------------------------------------------------------------------ |
| **Node.js**         | 24.11 or newer (26 recommended) | `node -v`       | [nodejs.org](https://nodejs.org), or `fnm install 26`                          |
| **pnpm**            | 12                              | `pnpm -v`       | `npm install -g pnpm@12`                                                       |
| **Docker Desktop**  | Any recent                      | `docker -v`     | [docker.com](https://www.docker.com/products/docker-desktop/), then start it   |
| **Git**             | Any                             | `git --version` | [git-scm.com](https://git-scm.com)                                             |
| **An Agentaus key** | Optional                        |                 | From your Agentaus account. Without one, everything works except asking the AI |

Free ports: **8080** (the app), **5432** (Postgres), **3000** and **4000** (web app and API).

### 2. Set up

Run these from a terminal, one block at a time:

```bash
git clone https://github.com/manan21bhalla/fincanvas-agentaus.git
cd fincanvas-agentaus
pnpm install                                        # all the packages (a few minutes the first time)
```

```bash
cp apps/api/.env.example apps/api/.env              # the API's settings
cp packages/db/.env.example packages/db/.env        # the database settings
```

Open `apps/api/.env` and replace `your-key-here` with your Agentaus key. The other values already
work with the local Docker services. Never commit `.env` files (git ignores them).

```bash
pnpm services:up                                    # start Postgres and Caddy in Docker
pnpm db:deploy                                      # create the tables
pnpm db:seed                                        # add the demo users, Maya and Arjun, with 3 months of data
pnpm dev                                            # start the web app and the API (leave it running)
```

Open **http://localhost:8080**. The home page says **"API: connected"** when everything is up.
Always use port 8080 (Caddy), not 3000 or 4000: Caddy sends `/api/*` to the API and everything
else to the web app, as in production, so login works.

### 3. Try it in the browser (5 minutes)

1. Click **Sign in** and use the demo account: **`maya@demo.fincanvas.invalid`** /
   **`maya-demo-password`**. (Arjun is `arjun@demo.fincanvas.invalid` / `arjun-demo-password`.)
2. On the home page, click Maya's **Personal** Space.
3. Click the example **"What did I spend on food this month vs last?"** and **Run**.
   - "Thinking about your request" shows at once, then each step as it happens.
   - Expect a step like **"Pulling spending on Groceries and Eating out for November 2026 vs
     October 2026"** → **"$613.20 vs $561.90 (+9%)"**, then the answer and what it cost
     (about 1 cent).
   - On a brand-new database the AI sometimes first asks whether "food" means groceries only.
     That's fine: answer it (for example "both"), or press **Run** again.
4. **Tap that "Pulling" step.** A panel shows the filter used, the totals, and the exact 11
   entries behind the figure. Every number the AI says comes from our code, never from the AI.
5. Try **"I spent $45 on groceries today"**: it saves an entry. Then **"Delete the $45 groceries
   entry I just added"**: nothing is deleted until you press **Approve** on the card.
6. Open **Maya's Kitchen** and ask **"How much did I earn in November?"**: the answer is
   **$13,039.50**.
7. Under **Earlier**, **See how I did this** reopens any past run with its steps.

The demo data is dated around November 2026. `pnpm db:seed` puts it back as it was at any time.

### 4. Run the tests (no key needed, free)

```bash
pnpm check          # lint, typecheck and every unit test (about 380), as CI runs them
pnpm build          # production builds of the web app and the API
pnpm format:check   # code style
```

All three should finish without errors. The database tests need the Docker Postgres from step 2
to be running (`pnpm services:up`); they work in their own rows and leave the demo data alone. No
test calls Agentaus: those calls are faked, so the tests
are free and give the same result every time. The OCR and PDF tests run the real libraries on your
machine.

### 5. Check it against the real Agentaus (costs a few cents)

These use your key and print PASS or FAIL for each check. The gates need `pnpm dev` running.

| Command                                      | What it checks                                                                                                                                | Cost     |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `pnpm --filter @fincanvas/api phase-2-gate`  | **Phase 2:** Maya's November income is exactly $13,039.50; "$45 on groceries" saves one entry dated today; a delete waits for approval        | ~2 cents |
| `pnpm --filter @fincanvas/api phase-3-gate`  | **Phase 3:** the food question shows at least 3 live steps, and tapping "Pulling" lists the exact entries used (checked against the database) | ~1 cent  |
| `pnpm --filter @fincanvas/agent try-receipt` | **Receipts:** 5 sample receipts with known answers (add `-- --photos` to read them as photos)                                                 | ~1 cent  |
| `pnpm --filter @fincanvas/agent try-payslip` | **Payslips:** 5 made-up payslip PDFs, including a scanned one                                                                                 | ~2 cents |
| `pnpm --filter @fincanvas/engine try-agent`  | The agent loop straight from the terminal, printing each step                                                                                 | ~2 cents |

Your own files work too, and stay on your machine (only their text goes to Agentaus):

```bash
pnpm --filter @fincanvas/agent try-receipt -- path/to/receipt.jpg   # JPEG, PNG or WebP, or a .txt
pnpm --filter @fincanvas/agent try-payslip -- path/to/payslip.pdf   # PDF (text or scanned), photo or .txt
```

Agentaus can't take images, so photos and scans are read on your machine with Tesseract (free
OCR that `pnpm install` brings), and PDFs with Mozilla's pdfjs. See
[shortcomings](docs/shortcomings.md) for why, and [receipts](docs/internals/receipts.md) for
how they're read and checked.

### 6. If something goes wrong

| What you see                                                    | What to do                                                                                                                                      |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm: command not found`                                       | `npm install -g pnpm@12`, then open a new terminal                                                                                              |
| `Cannot connect to the Docker daemon`                           | Start Docker Desktop and wait until it says it's running                                                                                        |
| Port 5432 already in use (another Postgres)                     | Stop the other Postgres, or point both `.env` files' `DATABASE_URL` at it and skip the Docker one: `docker compose up -d caddy`                 |
| The page says **"FinCanvas isn't answering right now"**, or 502 | The API isn't running, or is restarting. Check the `pnpm dev` terminal for errors                                                               |
| The API prints **"Login is off"**                               | `DATABASE_URL` or `BETTER_AUTH_SECRET` is missing from `apps/api/.env`: copy them from `apps/api/.env.example`                                  |
| The API prints **"AGENTAUS_API_KEY is not set"**                | Put your key in `apps/api/.env` and restart `pnpm dev`. Everything except the AI works without it                                               |
| The Phase 3 gate fails with "at least three steps (1)"          | On a new database the AI may first ask what "food" means. Run the gate again: it answers straight away once the question is in the chat history |
| Sign-in fails for Maya                                          | Run `pnpm db:seed` again                                                                                                                        |
| `The table ... does not exist`                                  | Run `pnpm db:deploy`                                                                                                                            |
| Answers mention the wrong dates, or totals differ from above    | The demo data has changed since seeding: `pnpm db:seed` resets it                                                                               |

To stop: press Ctrl+C in the `pnpm dev` terminal, then `pnpm services:down` (your data is kept;
`docker compose down -v` deletes it).

### Everyday commands

| Command              | What it does                                       |
| -------------------- | -------------------------------------------------- |
| `pnpm dev`           | Run the web app and API with hot reload            |
| `pnpm check`         | Lint, typecheck and test everything (what CI runs) |
| `pnpm build`         | Production builds                                  |
| `pnpm format`        | Format every file with Prettier                    |
| `pnpm db:seed`       | Reset the demo users and their data                |
| `pnpm db:studio`     | Browse the database in Prisma Studio               |
| `pnpm services:down` | Stop Postgres and Caddy (data is kept)             |

More detail: [getting started](docs/getting-started.md) (Neon instead of Docker, every setting),
[testing](docs/testing.md), and [the database](docs/database.md#demo-data) (what's in the demo data).

## The code

### Repo layout

```
apps/
  web/        Next.js app: the canvas and pages. Calls only the API.
  api/        Express API: the agent loop, tools and all Agentaus calls.
packages/
  agent/      The Agentaus client (chat, chatStream, extract), and the receipt and payslip readers. Server only.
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

## Licence

**All rights reserved.** FinCanvas is proprietary, not open source: the code is public so it can be
reviewed. You may view it, clone it and run it on your own computer to evaluate it (for example
by following [Run it yourself](#run-it-yourself)), but not reuse, copy or distribute it. See
[LICENSE](LICENSE) for the full terms. Agentaus belongs to Trellis Data and is used under their
agreement.
