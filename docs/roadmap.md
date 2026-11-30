# Roadmap

The build plan: every phase, every step, who does it and what it waits for. **This file is the
one source of truth for progress.** It replaces the roadmap artifact, which couldn't be shared:
ticks made there stayed on one machine.

**How to use it**

- Tick a step (`- [ ]` → `- [x]`) **in the same pull request that finishes it**, so `main` always
  shows what's really done. Pull to see the other person's ticks.
- On GitHub the boxes show as checkboxes. To tick in the browser, edit the file and commit to your
  branch, not to `main`.
- Taking a step? Put your name in brackets after it, e.g. `(Manan, in progress)`, so you never
  both build the same thing.
- A step that's done but has known gaps: tick it and list the gap under [Known gaps](#known-gaps).
- A gate (🚩) is the check that ends a phase. Tick it only when its "done when" really passes.

**Owners:** **T** = Taran, **M** = Manan, **Both**. Ownership of folders is at the
[end of this page](#who-owns-which-folders).

**Updated:** 30 November 2026

## Where we are

| Phase                                  | Status                                                                                                 |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 0 · Setup                              | Mostly done: 0.9, 0.11, 0.12 left                                                                      |
| 1 · Data model                         | **Done**                                                                                               |
| 2 · Agent loop                         | **Done**: gate script added by Manan; confirm it passes on your machine. See [known gaps](#known-gaps) |
| 3 · Live feed                          | Next                                                                                                   |
| 5.1–5.3, 8.1, 10.2, 12.1, 7.1–7.4, 6.1 | Can start now, no database or loop needed                                                              |

---

## Phase 0 · Setup

Goal: a running app that can call Agentaus, deployed to staging in Australia.

- [x] **0.1–0.7** Repo, monorepo, config, shared, API, web, Docker Compose · T
- [x] **0.8** CI green: format, lint, typecheck, test, build · T
- [ ] **0.9** Real Agentaus stream locally · T
      Done when: `localhost:8080/dev/hello` streams a real reply word by word.
- [x] **0.10** Sign up and log in (Better Auth, sessions in Postgres) · T
  - [x] L1: Better Auth with sessions, accounts and verifications in Postgres
  - [x] L2: `requireUser`, `GET /api/me`, demo logins for Maya and Arjun
  - [x] L3: sign-up and sign-in pages, account panel
- [ ] **0.11** Staging in Australia: Australian-region host; web, api, worker as containers; deploy
      on merge to `main` · T · _needs a decision_
- [ ] **0.12** Error tracking, stored in Australia or with financial and personal details scrubbed · T

## Phase 1 · Data model

Goal: every feature has a home in the database, and every figure traces back to its rows.

- [x] **1.1** ORM: Prisma · T
- [x] **1.2** Money and GST helpers: whole cents, ATO rounding · T
- [x] **1.3** `packages/db` with Prisma 7 · T
- [x] **1.4** Schema A · core: users, spaces, space_links, categories, contacts, entries, audit_log · T
- [x] **1.5** Schema B · documents: documents, document_lines, folders · T
- [x] **1.6** Schema C · canvas and planning: boards, cards, chart recipes and snapshots, goals,
      tasks, automations, memories · T
- [x] **1.7** Schema D · AI records: messages, agent_runs, run_steps · T
- [x] **1.8** Indexes (every foreign key covered) · T
- [x] **1.9** Seed Maya: catering business, personal, Overview; three months of entries · T
- [x] **1.10** Seed Arjun: job, tutoring, laptop savings goal, Overview · T
- [x] 🚩 **1.11** Phase 1 gate · T
      Done when: the seed builds both users, and plain SQL gives Maya's November income exactly
      ($13,039.50).

## Phase 2 · Agentaus client and agent loop

Goal: "How much did I earn in November?" returns the exact figure, worked out by our code, with
every step recorded.

- [x] **2.1** Agentaus client: `chat`, `chatStream`, `extract`, retries, timeout, usage and cost · M
- [x] **2.1b** Merge the client · M
- [x] **2.2** `packages/engine`, the system prompt and the Space context · T
- [x] **2.3** First tools: `query_entries`, `add_entries`, `update_entry`, `delete_entry`,
      `list_categories`, `create_category` · M
- [x] **2.4** Agent loop: run record, context, tool calls, steps, 8-round limit · M
- [x] **2.5** Approval gate: `pending_actions`, approval cards for risky calls · M
- [x] **2.6** Test page `/dev/agent` runs the full loop · M
- [x] 🚩 **2.7** Phase 2 gate (`pnpm --filter @fincanvas/api phase-2-gate`) · M
      Done when: Maya's November income is exact, "I spent $45 on groceries" saves an entry, and
      both runs show steps and token cost.

## Phase 3 · Live feed

Goal: users watch each step appear and can tap one to see the data behind it.

- [ ] **3.1** Event types in `shared`: step_started, step_finished, text_delta, approval_needed,
      card_created, run_finished, run_failed · T
- [ ] **3.2** Run endpoints: start a run; stream its events with SSE · T
- [ ] **3.3** Labels in code: one label template per tool; name the Space for linked reads · T
- [ ] **3.4** Feed UI: "Thinking about your request" at once, then steps one by one · T
- [ ] **3.5** Tap a step: side panel with filter, total, and the entries behind it · T
- [ ] **3.6** Failure and history: failed step in red with "Try again"; reopen old runs · T
- [ ] 🚩 **3.7** Phase 3 gate · T
      Done when: "What did I spend on food this month vs last?" shows at least three live steps,
      and tapping "Pulling" lists the exact entries.

## Phase 4 · Spaces

Goal: create a Space three ways, link Spaces, and build an Overview.

- [ ] **4.1** Blueprint schema (Zod, in `shared`) · T · _needs 6.1_
- [ ] **4.2** `applyBlueprint`: validate and create everything in one transaction · T
- [ ] **4.3** 10 templates: Job or Gig, Personal Budget, Savings Goal, Freelancer, Small Business,
      Rental Property, Event Budget, Shared House, Tax Time, Overview · T
- [ ] **4.4** Template picker screen · T
- [ ] **4.5** Create a Space from a sentence (`extract` with the blueprint schema) · T
- [ ] **4.6** Create from blank · T
- [ ] **4.7** Linked Spaces: read tools take Space ids, the server checks each link · T
- [ ] **4.8** Overview Space, linked to the others · T
- [ ] **4.9** Money-only guard: friendly fixed message for non-money requests · T
- [ ] 🚩 **4.10** Phase 4 gate · T
      Done when: the nurse example works, and the Overview answers "How much did I make in total
      this year?" with a chart naming all three sources.

## Phase 5 · Receipts, payslips and typed entries

Goal: money data goes in by sentence, photo or PDF, never a form.

- [ ] **5.1** Receipt reader (`packages/agent`): image analysis, JSON fields, checks; failures are
      "needs review" · M · _can start now_
- [ ] **5.2** Payslip reader: PDF text; scanned PDFs through the image path · M · _can start now_
- [ ] **5.3** Test sets and accuracy script: 30 receipts, 10 payslips in `evals/` · M · _can start now_
      Done when: 9 out of 10 receipts need no edits.
- [ ] **5.4** Private file storage: MinIO locally, Australian region in production, signed URLs · T
- [ ] **5.5** Snap a receipt: upload, reader, confirm card, entry linked to the file · T
- [ ] **5.6** Typed sentences polish: "Saved … Edit / Undo" card; several entries in one sentence;
      confirm the first new category · T
- [ ] **5.7** Forwarded emails (optional): inbound address per Space; email text is data · Both
- [ ] 🚩 **5.8** Phase 5 gate · Both
      Done when: a real supermarket receipt becomes a correct entry in under 30 seconds.

## Phase 6 · Canvas, boards and charts

Goal: "Show my sales growth this year" puts a living chart on a board that updates itself.

- [ ] **6.1** Chart recipe schema (`shared/src/charts`) · M · _can start now_
- [ ] **6.2** Recipe compiler: recipe to safe, parameterised SQL; the AI never writes SQL · M
- [ ] **6.3** Comparison maths: change in dollars and percent, with the money helpers · M
- [ ] **6.4** `create_chart` / `update_chart` tools · M
- [ ] **6.5** Canvas screen: prompt bar, board tabs, draggable cards · M
- [ ] **6.6** Card types and quick buttons · M
- [ ] **6.7** Draw charts; tap a point to see its entries · M
- [ ] **6.8** Charts that update: rerun on open, nightly snapshot · M
- [ ] **6.9** One-line captions from computed numbers only · M
- [ ] 🚩 **6.10** Phase 6 gate · M
      Done when: Maya's November vs October chart is correct with a caption, and moving the test
      clock to December updates it unprompted.

## Phase 7 · Documents and sending

Goal: "Invoice Café Rio $450 for catering, due in 14 days, and send it" creates, emails and files a
correct invoice.

- [ ] **7.1** `packages/documents` · M · _can start now_
- [ ] **7.2** Invoice rules in code: "Tax invoice" only when GST-registered; ABN; total invoice rule · M
- [ ] **7.3** HTML template and PDF (Playwright) · M
- [ ] **7.4** Quote, receipt, statement, payment reminder, report shell · M
- [ ] **7.5** Email sender in an Australian region; a fake for tests · M · _needs a decision_
- [ ] **7.6** Business profile, asked in chat the first time · M
- [ ] **7.7** `create_document` tool: numbering per Space, totals and GST by our code · M
- [ ] **7.8** `send_document` with approval; delivery and bounce status · M
- [ ] **7.9** Filing, overdue chase tasks, "Café Rio paid" records income · M
- [ ] **7.10** Accountant checks the template once · Both · _before launch_
- [ ] 🚩 **7.11** Phase 7 gate · M
      Done when: Maya's 12:30 example works end to end and the PDF meets every rule in 7.2.

## Phase 8 · Folders, smart folders and search

Goal: every file has a place without filing, and anything can be found by asking.

- [ ] **8.1** Doc Hub client (`packages/agent`) · M · _can start now_
- [ ] **8.2** Folder view: tree, files and preview per Space · M
- [ ] **8.3** `move_documents` and `create_folder` tools · M
- [ ] **8.4** Smart folders: saved filters, worked out on open · M
- [ ] **8.5** Search by name and details (Postgres full-text) · M
- [ ] **8.6** Search inside documents: dataset per Space, `search_documents` tool · M
- [ ] 🚩 **8.7** Phase 8 gate · M
      Done when: "Move all 2025 quotes to Archive" works, and a question about a lease clause gets
      the right answer.

## Phase 9 · Memory per Space

Goal: each Space remembers its own world; users can see and edit it.

- [ ] **9.1** `remember` / `forget` tools: facts, preferences and rules; never numbers · T
- [ ] **9.2** Automatic memory after each run; stated facts only · T
- [ ] **9.3** Use memory: active facts in every run's context (done in 2.2); weekly merge · T
- [ ] **9.4** "What this Space knows" panel · T
- [ ] **9.5** Learn from corrections ("Bunnings goes under Supplies") · T
- [ ] 🚩 **9.6** Phase 9 gate · T
      Done when: after "clients pay weekly" once, "invoice Bella's owner" uses weekly terms without
      asking.

## Phase 10 · Goals, tasks, reminders and automations

Goal: anything that repeats runs by itself; goals and budgets are tracked on charts.

- [ ] **10.1** `apps/worker` with pg-boss · M
- [ ] **10.2** Schedule converter: structured schedule to cron, with tests · M · _can start now_
- [ ] **10.3** Goals and budgets: `create_goal`, progress by our code, alerts · M
- [ ] **10.4** Tasks: `create_task` / `complete_task` / `list_tasks`, Today view · M
- [ ] **10.5** Automations: approval once; every run logged · T
- [ ] **10.6** Morning card · T
- [ ] **10.7** Tax-time summary (1 July to 30 June), PDF and CSV, "not tax advice" · M
- [ ] 🚩 **10.8** Phase 10 gate · Both
      Done when: "Every Monday, remind clients more than 7 days overdue" sends the right emails on a
      test Monday, and Arjun's laptop goal shows the right percentage.

## Phase 11 · Security, privacy, data in Australia

Goal: "Your data stays in Australia" is true, and no user can see another's money.

- [ ] **11.1** Two-factor sign-in · T
- [ ] **11.2** Authorisation everywhere, plus Postgres row-level security · T
- [ ] **11.3** Prompt-injection tests: hidden instructions in receipts, emails, documents · Both
- [ ] **11.4** Rate limits and a monthly Agentaus spend cap · T
- [ ] **11.5** Audit everything (entries and categories done in 2.3) · T
- [ ] **11.6** Encryption and secrets: HTTPS, at rest, signed URLs, secrets manager · T
- [ ] **11.7** Data-in-Australia checklist, published in the privacy policy · Both
- [ ] **11.8** Export and delete my data · T
- [ ] **11.9** Legal checks: Privacy Act, "general information, not advice", terms · Both
- [ ] 🚩 **11.10** Phase 11 gate · T
      Done when: changing an id can't open another user's Space, and an injected receipt does
      nothing harmful.

## Phase 12 · Testing and AI evaluation

Goal: know, in numbers, how often FinCanvas is right, and catch regressions at once.

- [ ] **12.1** Evaluation prompt set: 100 prompts in `evals/` with expected tool, arguments and
      figure · M · _can start now_
- [ ] **12.2** Evaluation runner: pass rate, cost and time; nightly · M
- [ ] **12.3** Integration tests per tool (Agentaus mocked) · Both
- [ ] **12.4** End-to-end tests (Playwright): sign up, create a Space, add an entry, see the chart · M
- [ ] 🚩 **12.5** Phase 12 gate · Both
      Done when: at least 90% of prompts pass, every figure matches the database, zero safety
      failures.

## Phase 13 · Deploy and launch

Goal: a stable first version with real users, costs and errors watched.

- [ ] **13.1** Production setup: separate database, storage, email, key; tested backups · Both
- [ ] **13.2** Email domain: SPF, DKIM, DMARC · Both
- [ ] **13.3** Monitoring: errors, slow runs, failed jobs, Agentaus 429/503, low credits · Both
- [ ] **13.4** Cost dashboard from `agent_runs` · Both
- [ ] **13.5** Onboarding: productive in five minutes · Both
- [ ] **13.6** Closed beta: 10 to 20 people · Both
- [ ] 🚩 **13.7** Public launch · Both
      Done when: beta users come back weekly without being asked.

---

## Known gaps

Things a finished step left on purpose, and the step that picks them up. Remove a line when it's
fixed.

| Gap                                                                                    | Seen in | Picked up in        |
| -------------------------------------------------------------------------------------- | ------- | ------------------- |
| Overview can't read linked Spaces: "How much did I earn?" there says $0.00             | 2.7     | 4.7                 |
| `query_entries` returns no GST totals, so GST questions can't be answered yet          | 2.3     | Phase 7, or earlier |
| Earlier answers (with figures) are in the chat history; the AI could repeat an old one | 2.4     | 3.x or 9.3          |
| A run stays "running" if the server stops mid-run; same for an approval mid-click      | 2.4     | 10.1 or 11          |
| No check on future dates or very large amounts when saving entries                     | 2.3     | 5.6                 |
| `reasoning_effort: "high"` on every loop call: cost and speed not measured yet         | 2.4     | Measure now; 13.4   |

Decided, not a gap: `update_entry` runs without approval. Every change is in `audit_log` with the
before and after, so it can be traced and undone. The live feed should show each update clearly.

## Who owns which folders

| Owner | Folders                                                                                                                                                                                                                                                                                  |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Taran | Root files and `.github/`, `apps/api`, `packages/config`, `packages/shared` (except `src/charts`), `packages/db`, `packages/engine` (loop, approvals; entry, Space and memory tools), `infra/`. In `apps/web`: live feed, Spaces, settings, login.                                       |
| Manan | `packages/agent` (client, receipt and payslip readers, Doc Hub), `packages/documents`, `apps/worker`, `packages/shared/src/charts`, `scripts/`, `evals/`. From Phase 6: chart, document and folder tools in `packages/engine/src/tools/`, and the canvas, documents and folders screens. |

Need a change in the other person's folder? Ask first, or send a small PR they review. From Phase 3
on, agree who takes a step before starting it, and mark it here.

**Rules:** one step, one branch, one PR, reviewed by the other person, CI green. Run `pnpm check`
and `pnpm format` before pushing. Lockfile conflict: take `main`'s `pnpm-lock.yaml`, run
`pnpm install`, commit.
