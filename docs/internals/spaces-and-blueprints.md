# Spaces and blueprints

How a new Space gets everything it starts with: categories, boards and charts, folders, goals,
and suggestions. Phase 4.

**Status**

| Step | Part                                                                     | Status      |
| ---- | ------------------------------------------------------------------------ | ----------- |
| 4.1  | The blueprint schema (with the chart recipe schema, 6.1)                 | Done        |
| 4.2  | `applyBlueprint`: check it, create everything in one transaction         | Next        |
| 4.3  | 10 templates, each a blueprint                                           | Planned     |
| 4.4  | Template picker screen                                                   | Planned     |
| 4.5  | From a sentence: the AI writes a blueprint with `extract`, user previews | Planned     |
| 4.6  | From blank: `blankBlueprint(name)`                                       | Schema done |
| 4.7  | Linked Spaces: read tools take Space ids, the server checks each link    | Planned     |
| 4.8  | Overview Space                                                           | Planned     |
| 4.9  | Money-only guard                                                         | Planned     |
| 4.10 | Gate (needs charts drawn, 6.7)                                           | Waits       |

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

## Next: `applyBlueprint` (4.2)

Lives in `packages/engine` (it needs the database). Given a user and a checked blueprint, in one
transaction: the Space, categories, boards and cards (each chart card gets its `chart_recipes` row),
folders, goals (category names turned into ids), suggested tasks as open tasks, memories, and links
to all the user's other Spaces when asked. Suggested automations are kept on the Space as
suggestions for the user to switch on (10.5).
