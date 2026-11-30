# Roadmap

The build plan: every phase, every step, and what it waits for. **This file is the
one source of truth for progress.** It replaces the roadmap artifact, which couldn't be shared:
ticks made there stayed on one machine.

**How to use it**

- Tick a step (`- [ ]` → `- [x]`) **in the same pull request that finishes it**, so `main` always
  shows what's really done. Pull to see the other person's ticks.
- On GitHub the boxes show as checkboxes. To tick in the browser, edit the file and commit to your
  branch, not to `main`.
- Nobody owns a step for good: we switch work as we go. Before you start a step, put your name
  after it, e.g. `(Manan, in progress)`, so you never both build the same thing. Remove it when
  you tick the step.
- A step that's done but has known gaps: tick it and add the gap to [improvements.md](improvements.md).
- A gate (🚩) is the check that ends a phase. Tick it only when its "done when" really passes.

**Updated:** 30 November 2026, after Phase 3

## Where we are

| Phase                             | Status                                                          |
| --------------------------------- | --------------------------------------------------------------- |
| 0 · Setup                         | Mostly done: 0.9, 0.11, 0.12 left                               |
| 1 · Data model                    | **Done**                                                        |
| 2 · Agent loop                    | **Done**                                                        |
| 3 · Live feed                     | **Done**: gate passed 3/3. Try it at `/spaces/<id>`             |
| 4 · Spaces                        | In progress (Taran): 4.1–4.6 done; 4.7 read side done; 4.8 next |
| 5.1–5.3, 8.1, 10.2, 12.1, 7.1–7.4 | Can start now, no database or loop needed                       |

---

## Phase 0 · Setup

Goal: a running app that can call Agentaus, deployed to staging in Australia.

- [x] **0.1–0.7** Repo, monorepo, config, shared, API, web, Docker Compose
- [x] **0.8** CI green: format, lint, typecheck, test, build
- [ ] **0.9** Real Agentaus stream locally
      Done when: `localhost:8080/dev/hello` streams a real reply word by word.
- [x] **0.10** Sign up and log in (Better Auth, sessions in Postgres)
  - [x] L1: Better Auth with sessions, accounts and verifications in Postgres
  - [x] L2: `requireUser`, `GET /api/me`, demo logins for Maya and Arjun
  - [x] L3: sign-up and sign-in pages, account panel
- [ ] **0.11** Staging in Australia: Australian-region host; web, api, worker as containers; deploy
      on merge to `main` · _needs a decision_
- [ ] **0.12** Error tracking, stored in Australia or with financial and personal details scrubbed

## Phase 1 · Data model

Goal: every feature has a home in the database, and every figure traces back to its rows.

- [x] **1.1** ORM: Prisma
- [x] **1.2** Money and GST helpers: whole cents, ATO rounding
- [x] **1.3** `packages/db` with Prisma 7
- [x] **1.4** Schema A · core: users, spaces, space_links, categories, contacts, entries, audit_log
- [x] **1.5** Schema B · documents: documents, document_lines, folders
- [x] **1.6** Schema C · canvas and planning: boards, cards, chart recipes and snapshots, goals,
      tasks, automations, memories
- [x] **1.7** Schema D · AI records: messages, agent_runs, run_steps
- [x] **1.8** Indexes (every foreign key covered)
- [x] **1.9** Seed Maya: catering business, personal, Overview; three months of entries
- [x] **1.10** Seed Arjun: job, tutoring, laptop savings goal, Overview
- [x] 🚩 **1.11** Phase 1 gate
      Done when: the seed builds both users, and plain SQL gives Maya's November income exactly
      ($13,039.50).

## Phase 2 · Agentaus client and agent loop

Goal: "How much did I earn in November?" returns the exact figure, worked out by our code, with
every step recorded.

- [x] **2.1** Agentaus client: `chat`, `chatStream`, `extract`, retries, timeout, usage and cost
- [x] **2.1b** Merge the client
- [x] **2.2** `packages/engine`, the system prompt and the Space context
- [x] **2.3** First tools: `query_entries`, `add_entries`, `update_entry`, `delete_entry`,
      `list_categories`, `create_category`
- [x] **2.4** Agent loop: run record, context, tool calls, steps, 8-round limit
- [x] **2.5** Approval gate: `pending_actions`, approval cards for risky calls
- [x] **2.6** Test page `/dev/agent` runs the full loop
- [x] 🚩 **2.7** Phase 2 gate (`pnpm --filter @fincanvas/api phase-2-gate`)
      Done when: Maya's November income is exact, "I spent $45 on groceries" saves an entry, and
      both runs show steps and token cost. (The `/dev/agent` test page was replaced in Phase 3 by
      the real Space page, `/spaces/<id>`.)

## Phase 3 · Live feed

Goal: users watch each step appear and can tap one to see the data behind it.

- [x] **3.1** Event types in `shared`: step_started, step_finished, text_delta, approval_needed,
      card_created, run_finished, run_failed
- [x] **3.2** Run endpoints: start a run; stream its events with SSE
- [x] **3.3** Labels in code: one label template per tool; name the Space for linked reads
- [x] **3.4** Feed UI: "Thinking about your request" at once, then steps one by one
- [x] **3.5** Tap a step: side panel with filter, total, and the entries behind it
- [x] **3.6** Failure and history: failed step in red with "Try again"; reopen old runs
- [x] 🚩 **3.7** Phase 3 gate
      Done when: "What did I spend on food this month vs last?" shows at least three live steps,
      and tapping "Pulling" lists the exact entries. Passed 3 times out of 3 on 30 November
      (`pnpm --filter @fincanvas/api phase-3-gate`).

## Phase 4 · Spaces

Goal: create a Space three ways, link Spaces, and build an Overview.

**(Taran, in progress.)** Order: 4.1 → 4.2 → 4.7 → 4.3 → 4.3b → 4.4 → 4.5 → 4.6 → 4.8 → 4.9 → 4.7b. The gate (4.10)
waits for charts to be drawn (6.7).

- [x] **4.1** Blueprint schema (Zod, in `shared`), with the chart recipe schema (6.1)
- [x] **4.2** `applyBlueprint`: validate and create everything in one transaction; `POST /api/spaces`
- [x] **4.3** 10 templates: Job or Gig, Personal Budget, Savings Goal, Freelancer, Small Business,
      Rental Property, Event Budget, Shared House, Tax Time, Overview
- [x] **4.3b** Change categories by chat: `rename_category`, `remove_category` (archived, so past
      entries keep them)
- [x] **4.4** Template picker screen, with a customise step (untick, add your own, goal amount, GST)
- [x] **4.5** Create a Space from a sentence ("Describe it": the AI picks a template, name,
      categories and GST; the user checks it before it's made)
- [x] **4.6** Create from blank ("Start blank" on the picker)
- [ ] **4.7** Linked Spaces: read tools take Space names, the server checks each link · _read side
      done (`query_entries`); the setting to tick readable Spaces is next_
- [ ] **4.8** Overview Space, linked to the others
- [ ] **4.9** Money-only guard: friendly fixed message for non-money requests
- [ ] 🚩 **4.10** Phase 4 gate
      Done when: the nurse example works, and the Overview answers "How much did I make in total
      this year?" with a chart naming all three sources.

## Phase 5 · Receipts, payslips and typed entries

Goal: money data goes in by sentence, photo or PDF, never a form.

- [ ] **5.1** Receipt reader (`packages/agent`): image analysis, JSON fields, checks; failures are
      "needs review" · _can start now_
- [ ] **5.2** Payslip reader: PDF text; scanned PDFs through the image path · _can start now_
- [ ] **5.3** Test sets and accuracy script: 30 receipts, 10 payslips in `evals/` · _can start now_
      Done when: 9 out of 10 receipts need no edits.
- [ ] **5.4** Private file storage: MinIO locally, Australian region in production, signed URLs
- [ ] **5.5** Snap a receipt: upload, reader, confirm card, entry linked to the file
- [ ] **5.6** Typed sentences polish: "Saved … Edit / Undo" card; several entries in one sentence;
      confirm the first new category
- [ ] **5.7** Forwarded emails (optional): inbound address per Space; email text is data
- [ ] 🚩 **5.8** Phase 5 gate
      Done when: a real supermarket receipt becomes a correct entry in under 30 seconds.

## Phase 6 · Canvas, boards and charts

Goal: "Show my sales growth this year" puts a living chart on a board that updates itself.

- [x] **6.1** Chart recipe schema (`shared/src/charts`), done early with 4.1
- [ ] **6.2** Recipe compiler: recipe to safe, parameterised SQL; the AI never writes SQL
- [ ] **6.3** Comparison maths: change in dollars and percent, with the money helpers
- [ ] **6.4** `create_chart` / `update_chart` tools
- [ ] **6.5** Canvas screen: prompt bar, board tabs, draggable cards
- [ ] **6.6** Card types and quick buttons
- [ ] **6.7** Draw charts; tap a point to see its entries
- [ ] **6.8** Charts that update: rerun on open, nightly snapshot
- [ ] **6.9** One-line captions from computed numbers only
- [ ] 🚩 **6.10** Phase 6 gate
      Done when: Maya's November vs October chart is correct with a caption, and moving the test
      clock to December updates it unprompted.

## Phase 7 · Documents and sending

Goal: "Invoice Café Rio $450 for catering, due in 14 days, and send it" creates, emails and files a
correct invoice.

- [ ] **7.1** `packages/documents` · _can start now_
- [ ] **7.2** Invoice rules in code: "Tax invoice" only when GST-registered; ABN; total invoice rule
- [ ] **7.3** HTML template and PDF (Playwright)
- [ ] **7.4** Quote, receipt, statement, payment reminder, report shell
- [ ] **7.5** Email sender in an Australian region; a fake for tests · _needs a decision_
- [ ] **7.6** Business profile, asked in chat the first time
- [ ] **7.7** `create_document` tool: numbering per Space, totals and GST by our code
- [ ] **7.8** `send_document` with approval; delivery and bounce status
- [ ] **7.9** Filing, overdue chase tasks, "Café Rio paid" records income
- [ ] **7.10** Accountant checks the template once · _before launch_
- [ ] 🚩 **7.11** Phase 7 gate
      Done when: Maya's 12:30 example works end to end and the PDF meets every rule in 7.2.

## Phase 8 · Folders, smart folders and search

Goal: every file has a place without filing, and anything can be found by asking.

- [ ] **8.1** Doc Hub client (`packages/agent`) · _can start now_
- [ ] **8.2** Folder view: tree, files and preview per Space
- [ ] **8.3** `move_documents` and `create_folder` tools
- [ ] **8.4** Smart folders: saved filters, worked out on open
- [ ] **8.5** Search by name and details (Postgres full-text)
- [ ] **8.6** Search inside documents: dataset per Space, `search_documents` tool
- [ ] 🚩 **8.7** Phase 8 gate
      Done when: "Move all 2025 quotes to Archive" works, and a question about a lease clause gets
      the right answer.

## Phase 9 · Memory per Space

Goal: each Space remembers its own world; users can see and edit it.

- [ ] **9.1** `remember` / `forget` tools: facts, preferences and rules; never numbers
- [ ] **9.2** Automatic memory after each run; stated facts only
- [ ] **9.3** Use memory: active facts in every run's context (done in 2.2); weekly merge
- [ ] **9.4** "What this Space knows" panel
- [ ] **9.5** Learn from corrections ("Bunnings goes under Supplies")
- [ ] 🚩 **9.6** Phase 9 gate
      Done when: after "clients pay weekly" once, "invoice Bella's owner" uses weekly terms without
      asking.

## Phase 10 · Goals, tasks, reminders and automations

Goal: anything that repeats runs by itself; goals and budgets are tracked on charts.

- [ ] **10.1** `apps/worker` with pg-boss
- [ ] **10.2** Schedule converter: structured schedule to cron, with tests · _can start now_
- [ ] **10.3** Goals and budgets: `create_goal`, progress by our code, alerts
- [ ] **10.4** Tasks: `create_task` / `complete_task` / `list_tasks`, Today view
- [ ] **10.5** Automations: approval once; every run logged
- [ ] **10.6** Morning card
- [ ] **10.7** Tax-time summary (1 July to 30 June), PDF and CSV, "not tax advice"
- [ ] 🚩 **10.8** Phase 10 gate
      Done when: "Every Monday, remind clients more than 7 days overdue" sends the right emails on a
      test Monday, and Arjun's laptop goal shows the right percentage.

## Phase 11 · Security, privacy, data in Australia

Goal: "Your data stays in Australia" is true, and no user can see another's money.

- [ ] **11.1** Two-factor sign-in
- [ ] **11.2** Authorisation everywhere, plus Postgres row-level security
- [ ] **11.3** Prompt-injection tests: hidden instructions in receipts, emails, documents
- [ ] **11.4** Rate limits and a monthly Agentaus spend cap
- [ ] **11.5** Audit everything (entries and categories done in 2.3)
- [ ] **11.6** Encryption and secrets: HTTPS, at rest, signed URLs, secrets manager
- [ ] **11.7** Data-in-Australia checklist, published in the privacy policy
- [ ] **11.8** Export and delete my data
- [ ] **11.9** Legal checks: Privacy Act, "general information, not advice", terms
- [ ] 🚩 **11.10** Phase 11 gate
      Done when: changing an id can't open another user's Space, and an injected receipt does
      nothing harmful.

## Phase 12 · Testing and AI evaluation

Goal: know, in numbers, how often FinCanvas is right, and catch regressions at once.

- [ ] **12.1** Evaluation prompt set: 100 prompts in `evals/` with expected tool, arguments and
      figure · _can start now_
- [ ] **12.2** Evaluation runner: pass rate, cost and time; nightly
- [ ] **12.3** Integration tests per tool (Agentaus mocked)
- [ ] **12.4** End-to-end tests (Playwright): sign up, create a Space, add an entry, see the chart
- [ ] 🚩 **12.5** Phase 12 gate
      Done when: at least 90% of prompts pass, every figure matches the database, zero safety
      failures.

## Phase 13 · Deploy and launch

Goal: a stable first version with real users, costs and errors watched.

- [ ] **13.1** Production setup: separate database, storage, email, key; tested backups
- [ ] **13.2** Email domain: SPF, DKIM, DMARC
- [ ] **13.3** Monitoring: errors, slow runs, failed jobs, Agentaus 429/503, low credits
- [ ] **13.4** Cost dashboard from `agent_runs`
- [ ] **13.5** Onboarding: productive in five minutes
- [ ] **13.6** Closed beta: 10 to 20 people
- [ ] 🚩 **13.7** Public launch
      Done when: beta users come back weekly without being asked.

---

## Known gaps and improvements

Problems, drawbacks and ideas found along the way live in **[improvements.md](improvements.md)**,
grouped by area, each with the step that should pick it up.

## Working rules

- Before starting a step, claim it here with your name, and tell the other person.
- One step, one branch, one PR, reviewed by the other person, CI green.
- Run `pnpm check` and `pnpm format` before pushing.
- Lockfile conflict: take `main`'s `pnpm-lock.yaml`, run `pnpm install`, commit.
