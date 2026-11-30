# Spaces and blueprints

How a new Space gets everything it starts with: categories, boards and charts, folders, goals,
and suggestions. Phase 4.

**Status**

| Step | Part                                                                    | Status  |
| ---- | ----------------------------------------------------------------------- | ------- |
| 4.1  | The blueprint schema (with the chart recipe schema, 6.1)                | Done    |
| 4.2  | `applyBlueprint` and `POST /api/spaces`                                 | Done    |
| 4.3  | 10 templates, each a blueprint; `GET /api/templates`                    | Done    |
| 4.3b | Change categories by chat: `rename_category`, `remove_category`         | Done    |
| 4.4  | Template picker with a customise step: `/spaces/new`                    | Done    |
| 4.5  | From a sentence: "Describe it" on the picker, `POST /api/spaces/draft`  | Done    |
| 4.6  | From blank: "Start blank" on the picker (`blankBlueprint`)              | Done    |
| 4.7  | Linked Spaces: `query_entries` reads them; a settings page chooses them | Done    |
| 4.8  | Overview Space                                                          | Next    |
| 4.9  | Money-only guard                                                        | Planned |
| 4.10 | Gate (needs charts drawn, 6.7)                                          | Waits   |

## The idea

Every way of making a Space ends in the same thing: a **blueprint**, one object that says what the
Space starts with. Templates are blueprints written by us; "from a sentence" is a blueprint written
by the AI; "from blank" is a blueprint with only a name. One function, `applyBlueprint` (4.2),
checks it and creates it, so there's one path to test instead of three.

```mermaid
flowchart LR
  T[Template 4.3] --> B{{Blueprint}}
  S[Sentence + AI extract 4.5] --> B
  E[Blank 4.6] --> B
  B -->|spaceBlueprintSchema| C[Checked blueprint]
  C -->|applyBlueprint, one transaction 4.2| D[(Space, categories, boards,<br/>cards, recipes, folders, goals,<br/>tasks, memories, links)]
```

## The blueprint (`packages/shared/src/blueprint.ts`)

`spaceBlueprintSchema` is one Zod schema. Keys are snake_case like the tool inputs, because the AI
writes blueprints too (4.5).

| Part                    | What it holds                                                                                                        |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `space`                 | Name, description, template slug, business name, GST registered                                                      |
| `categories`            | Income and expense category names                                                                                    |
| `boards`                | Up to 5, each with up to 12 cards on a 12-column grid: `chart`, `number`, `note`, `task_list`, `goal`                |
| `folders`               | Up to 20, each with one level of subfolders                                                                          |
| `goals`                 | `savings` (target, optional deadline in months), `budget` and `sales_target` (target per period, categories, alerts) |
| `suggested_tasks`       | Title, notes, due in N days                                                                                          |
| `suggested_automations` | Name, a structured schedule ("weekly, Monday, 09:00"), and a fixed job or a prompt. **Offered, never switched on**   |
| `memories`              | The first facts the Space knows                                                                                      |
| `links`                 | `"all_my_spaces"` for an Overview                                                                                    |

What the schema checks beyond each field's own shape:

- **Every name used exists**, with the right kind: a spending chart's categories are expense
  categories, a sales target's are income ones, a goal card's goal is in `goals`. Matching ignores
  capitals.
- **No duplicates**: categories (per kind), boards, folders, subfolders, goals.
- **Cards fit**: inside the 12 columns, never overlapping on a board, at most 30 in all.
- **Goals make sense**: budgets and sales targets have a period; savings goals have a deadline,
  not a period, and no categories.
- **Schedules make sense**: weekly needs a day of the week, monthly a day of the month (1 to 28,
  so every month has it), times like `09:00`. Never cron.
- **Amounts are text** (`"12,000.00"`) and come out as **whole cents**; zero or negative is refused.
- **Nothing unknown**: every object is strict, so a stray key (`sql`, `cron`) fails.

Two types: `SpaceBlueprintInput` (as written, defaults optional, amounts as text) and
`SpaceBlueprint` (checked, defaults filled in, amounts in cents), which `applyBlueprint` takes.

## The chart recipe (`packages/shared/src/charts/recipe.ts`)

A recipe says **what** a chart shows, never the numbers. Our code turns it into a safe query
(6.2), works out every figure, and draws it (6.7). The AI only picks from fixed options, so it
never writes SQL and never does the maths.

| Field              | Options                                                                                             |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| `measure`          | `income`, `spending`, `net` (income minus spending)                                                 |
| `range`            | Relative only: `this_month`, `last_3_months`, `this_financial_year`… (12 in all)                    |
| `group_by`         | `day`, `week`, `month`, `category`, `contact`, `space`                                              |
| `chart`            | `line`, `bar`, `donut`, `number`                                                                    |
| `compare_previous` | Also show the period before, the same length                                                        |
| `read`             | `this_space`, `linked_spaces`, `this_and_linked` (links are checked every time the chart runs, 4.7) |
| `categories`       | Only these (by name)                                                                                |
| `contacts`         | Only these clients, suppliers or employers                                                          |

Combinations that can't be drawn are refused with a message saying what to use instead: a line
chart needs a time grouping, a donut needs category, contact or Space, a number card has no
grouping, day-by-day only for a week or a month, grouping by Space only when reading linked Spaces,
no categories on `net`, no comparison on a donut.

**Why relative ranges only:** a chart on a board should keep itself up to date. "This month" next
month means next month; a fixed "1–30 November" would go stale.

## Creating it: `applyBlueprint` (4.2)

`packages/engine/src/apply-blueprint.ts`, called by `POST /api/spaces` (see the
[API reference](../api.md#post-apispaces)).

1. **Check the blueprint** with `spaceBlueprintSchema`. Wrong → `BlueprintError` with one line per
   problem (`goals.0.target: The amount must be more than $0`). Nothing is written.
2. In **one transaction** (a failure anywhere leaves nothing behind):
   1. **Name check**: the user has no other non-deleted Space with this name, ignoring capitals,
      or `SpaceNameTakenError` (409). Names are unique so the user and the AI can tell Spaces
      apart.
   2. **The Space**, with `settings.suggestedAutomations` (offered later, never switched on).
   3. **Categories**, then a name → id lookup.
   4. **Goals**: amounts already in cents; category names → ids; start date today and deadline
      "N months from today" **in the user's time zone** (31 Jan + 1 month → 28 Feb).
   5. **Links**: an Overview blueprint (`"links": "all_my_spaces"`) reads every other non-deleted
      Space of the same user; and **every existing Overview reads the new Space**, so "everything
      together" stays true. Spaces are Overviews when their template is `overview`.
   6. **Boards and cards**: each chart and number card gets its own `chart_recipes` row (the
      recipe as checked, defaults filled in) and `chart_recipe_spaces` rows for the Spaces it
      reads; goal cards point at their goal; note text and task-list titles go in `content`.
   7. **Folders**, then their subfolders.
   8. **Suggested tasks** as open tasks made by `system`, due "N days from today".
   9. **Memories**, active.
   10. **One audit row**: the Space was created, by whom, from which template, and the counts.
3. Returns the new Space's id and the counts (`created`), which the screens show.

Tests: `packages/engine/tests/apply-blueprint.test.ts` (every row and how they join up, blank,
bad blueprint, taken names, rollback part-way, Overview links that never reach another user's or
a deleted Space) and `apps/api/tests/routes/spaces.test.ts`.

## Reading linked Spaces (4.7)

A Space can **read** the Spaces it links to (`space_links`, from → to). Only reading: saving,
changing and deleting only ever happen in the run's own Space, because the write tools take no
Space at all.

**`query_entries` takes `spaces`**, a list of Space names (names are unique per user, decision 55,
and the AI already sees them under `linked_spaces`). On every call, our code works out which
Spaces may be read, straight from the database:

- the run's own Space, plus
- each Space it links to that **belongs to the same user** and **isn't deleted**.

A name outside that list is refused, saying which Spaces can be read. A removed link stops reads
at once; a link to someone else's Space (which should never exist) is never followed.

**Default:** with `spaces` left out, a normal Space reads only itself. An **Overview** (template
`overview`) reads itself and every Space it links to, so "How much did I earn in November?" in
Maya's Overview gives **$13,039.50** from Maya's Kitchen instead of $0.00.

**Across several Spaces:**

| What                | How                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------- |
| Totals              | All the Spaces read, by our code                                                            |
| `group_by: "space"` | A subtotal per Space, biggest first                                                         |
| Categories, contact | Matched by name in every Space read: "Fees" in two Spaces counts both                       |
| Example rows        | Each says which Space it came from                                                          |
| `spaces` in result  | Which Spaces the figures came from (an Overview's own name left out)                        |
| Transfers           | Refused: money moved between Spaces cancels out when combined, so ask about one Space       |
| The step's label    | Names them: "Pulling income from Maya's Kitchen and Personal for November 2026"             |
| Tapping the step    | Lists the entries from every Space read (any of the user's own Spaces, never anyone else's) |

The AI's side: rule 9 in the system prompt (version 4) and `is_overview` in the Space data.

Tests: `packages/engine/tests/tools/linked-spaces.test.ts` (default and named reads, per-Space
totals, categories and contacts across Spaces, transfers, deleted and other users' Spaces, a
removed link, tapping the step).

**Choosing them (4.7b):** each Space has a **Settings** page (`/spaces/<id>/settings`, linked under
its name) with a ticklist of the user's other Spaces. Saving sends the whole set to
`PUT /api/spaces/:spaceId/links` (`setSpaceLinks` in `packages/engine/src/space-links.ts`), which
in one transaction checks every id is another of the user's own, non-deleted Spaces (any other id
refuses the lot, nothing changes), replaces the links, brings the Space's linked charts
(`chart_recipe_spaces`) into step, and writes an audit row with the before and after. Any Space can
read others, not just an Overview; reads are one level (an Overview doesn't read what its Spaces
read). Links still also come from blueprints: an Overview links to everything when made, and new
Spaces join existing Overviews (decision 54), and the user can untick them here.

## Templates (4.3)

`packages/shared/src/templates.ts`: the 10 templates as functions that build a blueprint from
the picker's answers (`name`, and optionally `target`, `gstRegistered`, `deadlineInMonths`). Pure
data, so the browser can show them without the server; the server builds from the same code when
`POST /api/spaces` gets `{ template, name }`.

**A template is a starting point, never a cage.** They're lean on purpose (at most 7 categories,
one board, 5 cards), because adding is easy and removing is a chore. Flexibility comes three ways:

1. **Before creating** (4.4): the picker shows the template and lets the user untick any
   category, card or goal, add their own categories, set or skip the goal amount, and tick GST.
   The edited blueprint is what's sent, and the server checks it like any other.
2. **After creating**: categories by chat (`rename_category`, `remove_category`, done in 4.3b), cards on
   the canvas (6.5), goals by chat (10.3), memory in its panel (9.4), links in settings (4.7b).
3. **No template**: from a sentence (4.5) or blank (4.6).

| Template        | Categories (income · expense)                           | Cards                                                    | Asks                       |
| --------------- | ------------------------------------------------------- | -------------------------------------------------------- | -------------------------- |
| Job or Gig      | Pay, Tips · Work expenses                               | Pay this month, Pay by week                              | (name)                     |
| Personal Budget | Pay · Rent, Groceries, Bills, Transport, Eating out     | Spending this month, by category; budget goal            | Monthly budget             |
| Savings Goal    | Deposits                                                | Goal progress, Saved this month, Saved by month          | Target, deadline (12 mo)   |
| Freelancer      | Client work · Software, Equipment, Travel               | Income this month, by client, by month; income goal      | Monthly income target, GST |
| Small Business  | Sales · Stock, Supplies, Rent, Wages, Fees              | Income, spending this month; profit by month; sales goal | Monthly sales target, GST  |
| Rental Property | Rent · Repairs, Rates, Insurance, Agent fees            | Rent this financial year, costs by category, profit      | (name)                     |
| Event Budget    | Contributions · Venue, Food, Decorations                | Spent so far, by category                                | (name)                     |
| Shared House    | Housemate payments · Rent, Electricity, Internet, Water | Bills this month, paid in, bills by category             | (name)                     |
| Tax Time        | Salary · Work travel, Tools, Self-education, Donations  | Income this financial year, expenses by category, note   | (name)                     |
| Overview        | (none)                                                  | Income, spending this month; income by Space; profit     | (name); links to all       |

Goals only appear when the user gives an amount; otherwise the template adds a task ("Set a
monthly spending budget"). A savings goal always has a deadline (the database requires a period or
a deadline), 12 months unless the user picks another. Event Budget has no goal yet: one total for
the whole event isn't a goal type (goals are per period), so it suggests a task instead.

Tests: `packages/shared/tests/templates.test.ts` (every template, every combination of answers,
passes the checks and stays lean) and `packages/engine/tests/apply-blueprint.test.ts` (every
template creates a real Space).

## The picker (4.4) and blank (4.6)

`/spaces/new` (`apps/web/app/spaces/new/`), linked from the home page as **+ New Space**.

1. **Pick**: the 10 templates (straight from `@fincanvas/shared`, no request) and **Start blank**.
2. **Customise**: the name; the goal amount when the template has a goal (empty: no goal, a task
   to set one); "Registered for GST" for Freelancer and Small Business; the deadline for a savings
   goal; then a checklist of everything the template would create, grouped (income and spending
   categories, cards, goals, folders, things to do, suggested automations), all ticked, with boxes
   to add your own income and spending categories.
3. **Create** sends the finished blueprint to `POST /api/spaces` and opens the new Space. Problems
   come back as a list (400), a taken name as a message (409).

**Every rule is in `packages/shared/src/customise.ts`**, as pure functions the page only shows:

- `blueprintChecklist(bp)`: everything a blueprint would create, as checklist items. Ids come from
  names, not positions, so an unticked item stays unticked when the template is rebuilt (typing a
  goal amount adds a goal card).
- `customiseBlueprint(bp, { removed, addIncome, addExpense })`: the blueprint with the choices
  applied. Unticking a category tidies up what used it: a chart drops that filter (or is left out
  if it has none left), a goal likewise, and a goal card goes with its goal. Each automatic change
  comes back as a note the page shows.

A test unticks every item of every template, one at a time and all together, and checks the result
always passes the blueprint checks, so the picker can never send something the server refuses.

## From a sentence (4.5)

**Describe it** on the picker: the user types a sentence ("I walk dogs on weekends and sell treats
at the market"), `POST /api/spaces/draft` returns a proposed blueprint, and it opens in the same
customise step as a template. Nothing is created until the user presses Create.

**What the AI decides, and what it doesn't** (`packages/engine/src/draft-blueprint.ts`): one
`extract` call at `reasoning_effort: "low"` fills in `spaceDraftSchema`, and nothing more:

| The AI picks                                      | Our code does                                                                                        |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| The closest of the 10 templates, or `none`        | Builds the blueprint from that template (its tested cards, folders, tasks)                           |
| A short name                                      | Puts the sentence in as the description and the first memory fact                                    |
| Income and expense categories (at most 10 and 15) | Swaps the template's categories for these with `customiseBlueprint`, tidying charts that used others |
| GST registered (only if they say so)              | Applies it only to templates that ask (Freelancer, Small Business)                                   |

It never designs cards, charts or goals, so everything a draft makes has already been tested, and
the reply is small and cheap to check. The AI sees the templates (slug, what each is for, their
categories) so it starts from one.

**When it goes wrong:** a reply that doesn't fit the format gets **one retry**, telling the AI what
was wrong. A second bad reply, or Agentaus being unreachable, gives a **blank Space with the
sentence as its description** and a note, so the user never hits a dead end. The sentence is sent
as data in a `<description>` block, flattened and with angle brackets swapped (as in 2.2), and the
rules say to ignore instructions in it.

**Try it for real:** `pnpm --filter @fincanvas/engine try-draft` sends five sentences (a dog walker,
a nurse saving for Japan, a share house, a GST-registered freelancer, and an injection attempt) and
prints the Space each would become, with the time and cost. Add your own:
`… try-draft -- "I tutor maths on weekends"`. Reads `apps/api/.env`; about a cent each.

Tests: `packages/engine/tests/draft-blueprint.test.ts` (a scripted `extract`: good draft, retry,
fallback, unreachable, injection, GST, Overview, messy category lists) and the draft route in
`apps/api/tests/routes/spaces.test.ts`.
