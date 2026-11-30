# The live feed

While the AI works, the user watches each step appear ("Pulling October sales… Calculating the
change… Done.") and can tap one to see the data behind it. This page says how.

**Status:** Phase 3 is done: the gate passed 3 times out of 3 on 30 November 2026 (see [the gate](#the-phase-3-gate-step-37)).

| Step | Part                                                                   | Status |
| ---- | ---------------------------------------------------------------------- | ------ |
| 3.1  | Event types in `shared`, emitted by the engine                         | Done   |
| 3.2  | Run endpoints: start a run, stream its events with SSE                 | Done   |
| 3.3  | Labels in code: one template per tool; name the Space for linked reads | Done   |
| 3.4  | Feed UI: "Thinking about your request" at once, then steps one by one  | Done   |
| 3.5  | Tap a step: the filter used, the total, the entries behind it          | Done   |
| 3.6  | Failure in red with "Try again"; "See how I did this" reopens old runs | Done   |
| 3.7  | Gate: "What did I spend on food this month vs last?"                   | Done   |

## The events (step 3.1)

Defined once, in `packages/shared/src/live-feed.ts`, as Zod schemas (`liveFeedEventSchemas`):
the engine emits exactly these from `runAgent`'s `onEvent`, the API will stream them as SSE (the
event name as SSE's `event:`, the data as JSON), and the web app parses them with the same schemas
(`parseLiveFeedEvent`), so all three always agree.

| Event             | When                                                   | Data                                                                                                                                                       |
| ----------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run_started`     | First, once the run is recorded                        | `runId`                                                                                                                                                    |
| `step_started`    | A step begins. Step 0, "Reading your request", at once | `sequence`, `label`, `toolName` (null for step 0)                                                                                                          |
| `step_finished`   | A step ends                                            | `sequence`, `label`, `toolName`, `status` (`succeeded` or `failed`), **`summary`**, `entryIds` (the rows behind it), `durationMs`                          |
| `text_delta`      | A piece of the AI's answer, as it streams              | `text`                                                                                                                                                     |
| `approval_needed` | A risky call is waiting (step 2.5)                     | `id`, `toolName`, `title` (the card's text), `sequence` (the step that asked)                                                                              |
| `card_created`    | A chart or document appeared on a board (Phase 6)      | `cardId`, `boardId`, `cardType`, `title`                                                                                                                   |
| `run_finished`    | Last, when the run answered                            | `runId`, `status` (`succeeded` or `awaiting_approval`), `answer`, `rounds`, `usage` (tokens and cost), `pendingActions`                                    |
| `run_failed`      | Last, when it didn't                                   | `runId`, `status` (`failed` or `cancelled`), `message` for the user, `failedSequence` (the step to mark red, or null), `rounds`, `usage`, `pendingActions` |

A run always sends `run_started` first and exactly one of `run_finished` or `run_failed` last.
Every `step_started` is followed by a `step_finished` with the same `sequence`. The guide lists
seven events; **`run_started` is ours**: the feed needs the run's id to reopen it later ("See how
I did this").

A normal run, "How much did I earn in November?":

```text
run_started     { runId }
step_started    { sequence: 0, label: "Reading your request" }
step_finished   { sequence: 0, summary: "Chose a tool", durationMs: 1994 }
step_started    { sequence: 1, label: "Pulling income for November 2026", toolName: "query_entries" }
step_finished   { sequence: 1, summary: "$13,039.50 from 11 entries", entryIds: [11 ids], durationMs: 21 }
step_started    { sequence: 2, label: "Thinking it through" }
text_delta      { text: "You earned **$13,039.50** in November…" }
step_finished   { sequence: 2, label: "Writing the answer", summary: "Answered", durationMs: 1750 }
run_finished    { status: "succeeded", answer, rounds: 2, usage: { inputTokens: 13167, … } }
```

### Labels and summaries are written by our code

The AI never writes what the feed says, so it stays short, consistent and honest.

- **The label** comes from the tool's `label(input)`, once the AI's arguments have been checked and
  before the tool runs: "Pulling income for November 2026", "Saving Groceries, $45.00". A failed
  call that couldn't even be read gets "Trying …". `step_finished` repeats the label, and may make
  it more exact: a delete held for approval starts as "Deleting an entry" and finishes as "Asking
  you to approve: Delete Groceries, $45.00 on 30 Nov 2026".
- **The summary** comes from the tool's `summary(data)`, from what it returned: "$13,039.50 from 11
  entries", "No entries found", "Saved 1 entry", "Deleted Coles, $45.00", "8 categories", "Added
  Packaging", "Waiting for your approval". A failed call gets "Couldn't do this: " and the first
  sentence of the error ("Unknown category "Food"."). Step 0 says "Chose a tool", "Chose 2 tools"
  or "Ready to answer": only what's known then, because the AI may choose more after seeing the
  results.
- The summary is saved on the step (`run_steps.summary`), so an old run can be shown again.

### How the engine emits them

**Every model call is a step**, so the feed never looks frozen while Agentaus thinks (a call takes
1 to 7 seconds; a tool takes milliseconds). `runAgent` emits `step_started` for step 0 ("Reading
your request") as soon as the run is recorded and finishes it when the first reply arrives; each
later call starts as "Thinking it through" and finishes as "Choosing the next step" or "Writing the
answer". For each tool call, `executeToolCall(…, { onStart })` reports the label the
moment the arguments are checked, which is when `step_started` goes out; the step is saved, then
`step_finished` goes out. `run_finished` or `run_failed` comes from the same place the run is
closed. If Agentaus fails before the first reply, step 0 finishes as failed and `run_failed` points
at it (`failedSequence: 0`).

`card_created` is defined now but nothing creates cards until Phase 6.

**Watch them:** `pnpm --filter @fincanvas/engine try-agent` prints the feed as it arrives: `…` when
a step starts, `✓` or `✗` with its summary when it finishes.

## Run endpoints (step 3.2)

In `apps/api/src/routes/runs.ts`, all signed in, all limited to the user's own Spaces (anyone
else's is the same 404 as a missing one). Full reference: [API](../api.md#runs-and-the-live-feed).

| Endpoint                               | What it's for                                                         |
| -------------------------------------- | --------------------------------------------------------------------- |
| `POST /api/spaces/:spaceId/runs`       | Start a run and stream its live feed as SSE                           |
| `GET /api/spaces/:spaceId/runs`        | The Space's history, newest first                                     |
| `GET /api/runs/:runId`                 | One run with its steps: "See how I did this"                          |
| `GET /api/runs/:runId/steps/:sequence` | One step with its filter, totals and the entries behind it: the panel |
| `GET /api/spaces/:spaceId/actions`     | Approval cards still waiting                                          |
| `POST /api/actions/:actionId`          | Approve or reject one                                                 |

**One request starts and streams a run.** The guide's "the browser opens one stream per run" is
exactly this: the `POST` stays open and the events come down it. There's no separate "open the
stream" endpoint, because a run only exists while someone is watching it; if the page closes, the
run is cancelled, and its saved steps can still be reopened from the history. The stream opens
on the first event, so problems found before the run starts (bad prompt, someone else's Space)
are plain JSON with the right status. The reads are in `packages/engine/src/runs.ts` (`listRuns`,
`getRun`, `getStepDetail`), each checking ownership in the same query.

The step 2.6 test routes (`/api/dev/agent`, `/api/dev/actions`) and page are gone: these replace
them.

## Labels in code (step 3.3)

`packages/engine/src/tools/labels.ts` holds one template per tool (`LABEL_TEMPLATES`), filled by
`fillLabel` from the checked input:

| Tool              | Template                                                           | Example                                                                                     |
| ----------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `query_entries`   | `Pulling {what}{filter}{space} for {period}{comparison}{grouping}` | Pulling spending on Groceries and Eating out for November 2026 vs October 2026, by category |
| `add_entries`     | `Saving {entries}`                                                 | Saving Groceries, $45.00 · Saving 3 entries                                                 |
| `update_entry`    | `Updating an entry`                                                |                                                                                             |
| `delete_entry`    | `Deleting an entry`                                                | (finishes as "Asking you to approve: Delete …")                                             |
| `list_categories` | `Checking your categories`                                         |                                                                                             |
| `create_category` | `Adding the {name} category`                                       | Adding the Packaging category                                                               |

**Naming the Space for linked reads:** each label gets the names of the run's Space and its linked
Spaces (`spaceNames` on the tool context). `fromSpace` adds " from Photography" when a step reads
a linked Space, and nothing for the run's own. Tools only read their own Space until Phase 4
(linked Spaces), so `{space}` is empty today; the test shows the linked wording. A test also checks
every tool has a template and every placeholder is filled.

## The feed (step 3.4)

Each Space's page, **`/spaces/<id>`** (`apps/web/app/spaces/[spaceId]/`), has a prompt bar with the
gate prompts one click away. Press **Run** and:

- **"Thinking about your request" shows at once**, before anything comes back.
- **Steps appear one by one:** `…` while running, then ✓ with the summary, or ✗ in red.
- Approval cards with **Approve** and **Cancel**; the answer as it streams; then the tokens and cost.

What the feed shows is worked out by `applyLiveFeedEvent(state, event)` in
`packages/shared/src/live-feed-state.ts`, a pure function the page only draws, so every rule is
tested without a browser (`packages/shared/tests/live-feed-state.test.ts`).

## Tap a step (step 3.5)

A step with data behind it is a button. Tapping it opens a **side panel** that loads the saved step
(`GET /api/runs/:runId/steps/:sequence`), so it shows exactly what the figure came from:

- **Filter used:** the AI's arguments in plain words (type, dates, categories, comparison…).
- **Result:** the total and count, the comparison and its change, any subtotals.
- **The entries behind it:** date, description, contact, category, amount, and a tag naming the
  receipt or invoice it came from ("Invoice INV-0042"). Entries deleted since are still listed,
  greyed out. Escape or × closes it.

Document pages come in Phases 7 and 8; until then the tag names the document rather than linking
to it.

## Failure and history (step 3.6)

- **A failed run** keeps its finished steps, turns the failed one red (`failedSequence`; a step
  still running when the run stopped also turns red), shows the plain message, and offers
  **Try again**, which asks the same prompt again.
- **Earlier** lists the Space's past runs, newest first, with their answers. **See how I did this**
  reopens a run's saved steps (`GET /api/runs/:runId`, shown through `feedFromRun`), and its steps
  can be tapped like live ones.

## The Phase 3 gate (step 3.7)

The guide: _"asking 'What did I spend on food this month vs last?' shows at least three live
steps, and tapping the 'Pulling' step lists the exact entries used."_

`pnpm --filter @fincanvas/api phase-3-gate` (with `pnpm dev`) signs in as Maya, asks in Personal
through the run endpoint, and times each event as it arrives. It checks:

| Claim                                     | How                                                                                                                                                                                                                                             |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| At least three steps                      | Counts `step_started`                                                                                                                                                                                                                           |
| They're live                              | Step 0 shows within a second, a tool's result arrives at least a second after that, and at least a second before the run ends                                                                                                                   |
| Each step finishes with a summary         | Every `step_started` has a `step_finished`                                                                                                                                                                                                      |
| Tapping "Pulling" lists the exact entries | For each "Pulling" step, `GET …/steps/:n` lists exactly the step's `entryIds`; they're the same rows a plain database query with the step's own filter finds; they add up to the step's totals (both periods); and the answer quotes our figure |

**Result, 30 November 2026: passed 3 times out of 3.**

```text
   25 ms  … Reading your request
 3883 ms  ✓ Chose a tool
 3884 ms  … Pulling spending on Groceries and Eating out for November 2026 vs October 2026, by category
 3900 ms  ✓ $613.20 vs $561.90 (+9%)
 3900 ms  … Thinking it through
 6160 ms  ✓ Answered
```

Tapping the "Pulling" step listed 11 entries (6 in November, 5 in October), matching the database
exactly. The answer: "This month (November): $613.20 — Groceries $519.90, Eating out $93.30. Last
month (October): $561.90. Change: up $51.30 (+9%)." Every figure in it came from the tool (its
total, subtotals and comparison). About 0.9 cents a run.

Why the first version of this check failed: it wanted the three steps to _start_ at three
different moments. But a tool takes milliseconds, so "Pulling" starts and finishes in the same
instant as the step before it ends; the waits are Agentaus's. What "live" means is that steps
reach the feed while the run is still working, which is what it checks now.
