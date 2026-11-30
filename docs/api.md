# API reference

The API is the only part of FinCanvas that talks to Agentaus or the database. Every route is
under `/api`. Reach it through Caddy at **http://localhost:8080** (or directly at
http://localhost:4000 when testing).

Request and response shapes that the web app also reads are Zod schemas in `packages/shared`,
so both sides agree.

## Conventions

- Bodies are JSON. Errors are `{ "error": "A plain-English message" }`.
- **Login uses a cookie** (`fincanvas.session_token`), set by sign-in and sent back
  automatically. There are no tokens to copy.
- **Every POST needs `Origin: http://localhost:8080`.** Browsers send it themselves; in Postman,
  add it. Without it, signed-in POSTs are refused (CSRF protection).

| Status | Meaning                                                                                    |
| ------ | ------------------------------------------------------------------------------------------ |
| 200    | Done                                                                                       |
| 400    | Something in the request is wrong (for example, a password that's too short)               |
| 401    | Not signed in, or wrong email and password                                                 |
| 403    | Request came from another website                                                          |
| 404    | No such route                                                                              |
| 503    | That feature isn't set up on this server (for example, login without `BETTER_AUTH_SECRET`) |

## Health

### `GET /api/health`

Answers when the API is up. Used by the web app, Caddy and hosting checks.

```json
{ "status": "ok", "service": "api", "time": "2026-11-29T11:56:05.660Z" }
```

## Login

Handled by Better Auth. See [Login](auth.md) for how it works.

### `POST /api/auth/sign-up/email`

Creates an account and signs you in.

```json
{ "name": "Taran", "email": "taran@example.com", "password": "at least ten characters" }
```

Passwords are 10 to 128 characters. An email that's already used gives an error.

### `POST /api/auth/sign-in/email`

```json
{ "email": "maya@demo.fincanvas.invalid", "password": "maya-demo-password" }
```

200 and the session cookie, or 401 for a wrong email or password.

### `POST /api/auth/sign-out`

Body `{}`. Ends the session.

### `GET /api/auth/get-session`

The signed-in user and session, or `null`.

## You

### `GET /api/me`

**Needs login.** Who you are, and your Spaces: only Spaces you own, never deleted ones, oldest
first. `readsSpaceIds` lists the Spaces each one may read (an Overview reads the Spaces it
combines). Schema: `meResponseSchema` in `packages/shared/src/me.ts`.

```json
{
  "user": {
    "id": "019…",
    "name": "Maya",
    "email": "maya@demo.fincanvas.invalid",
    "timeZone": "Australia/Sydney",
    "plan": "free"
  },
  "spaces": [
    {
      "id": "019…",
      "name": "Maya's Kitchen",
      "description": "My catering business…",
      "template": "small-business",
      "currency": "AUD",
      "readsSpaceIds": []
    },
    {
      "id": "019…",
      "name": "Personal",
      "description": "My own money…",
      "template": "personal-budget",
      "currency": "AUD",
      "readsSpaceIds": []
    },
    {
      "id": "019…",
      "name": "Overview",
      "description": "Everything together…",
      "template": "overview",
      "currency": "AUD",
      "readsSpaceIds": ["019…", "019…"]
    }
  ]
}
```

401 when you're not signed in.

## Spaces

### `GET /api/templates`

No login needed. The 10 Space templates (step 4.3), for the template picker: `slug`, `title`,
`description`, `defaultName`, `asksGst`, and `target` (the question to ask) when the template
has a goal that needs an amount. Schema: `templatesResponseSchema` in
`packages/shared/src/spaces.ts`.

```json
{
  "templates": [
    {
      "slug": "personal-budget",
      "title": "Personal Budget",
      "description": "Everyday money: pay in, rent, bills, groceries and the rest out.",
      "defaultName": "Personal",
      "target": { "question": "Monthly spending budget (optional)", "example": "2500" },
      "asksGst": false
    }
  ]
}
```

### `POST /api/spaces/draft`

**Needs login.** The AI proposes a Space from a sentence (step 4.5). **Nothing is created**: the
picker shows the draft to customise, then sends it to `POST /api/spaces`.

```json
{ "sentence": "I walk dogs on weekends and sell homemade treats at the Saturday market." }
```

**200**, always with a blueprint:

```json
{
  "blueprint": { "space": { "name": "Dog walking", "description": "I walk dogs…" }, "categories": { … } },
  "template": "small-business",
  "fallback": false,
  "costMicroAud": 9000
}
```

When the AI can't shape it (two replies that don't fit, or Agentaus unreachable), `fallback` is
`true`, `template` is `null`, the blueprint is blank with the sentence as its description, and
`note` says so. **400** for an empty sentence or one over 500 characters; **503** when
`AGENTAUS_API_KEY` isn't set; **401** when you're not signed in. Costs about a cent.

### `POST /api/spaces`

**Needs login.** Two ways to make a Space.

**From a template, as it is** (step 4.3):

```json
{ "template": "small-business", "name": "Sam's Café", "target": "12000", "gst_registered": true }
```

`template` is one of the 10 slugs; `name` is required; `target` (the goal's amount) and
`gst_registered` are optional and only used by templates that ask for them. With no `target`,
the template adds a task to set one instead of a goal.

**From a blueprint** (step 4.2): any blueprint, for example a template the user customised: the Space and everything
it starts with, in one transaction. Either way, the result is checked as a blueprint. The blueprint's full shape is `spaceBlueprintSchema` in
`packages/shared/src/blueprint.ts`; see [Spaces and blueprints](internals/spaces-and-blueprints.md).
The smallest one is just a name:

```json
{ "blueprint": { "space": { "name": "Holiday fund" } } }
```

A fuller one:

```json
{
  "blueprint": {
    "space": { "name": "Tutoring", "description": "Maths tutoring on weekends" },
    "categories": { "income": ["Lessons"], "expense": ["Books", "Travel"] },
    "boards": [
      {
        "name": "Overview",
        "cards": [
          {
            "type": "number",
            "x": 0,
            "y": 0,
            "w": 6,
            "h": 2,
            "recipe": {
              "title": "Income this month",
              "measure": "income",
              "range": "this_month",
              "chart": "number"
            }
          },
          {
            "type": "chart",
            "x": 0,
            "y": 2,
            "w": 12,
            "h": 4,
            "recipe": {
              "title": "Income by month",
              "measure": "income",
              "range": "last_6_months",
              "group_by": "month",
              "chart": "line"
            }
          }
        ]
      }
    ],
    "goals": [{ "type": "sales_target", "name": "Monthly", "target": "800", "period": "month" }],
    "suggested_tasks": [{ "title": "Add your first lesson", "due_in_days": 0 }]
  }
}
```

**201**:

```json
{
  "space": { "id": "019…", "name": "Tutoring" },
  "created": {
    "categories": 3,
    "boards": 1,
    "cards": 2,
    "charts": 2,
    "folders": 0,
    "goals": 1,
    "tasks": 1,
    "memories": 0,
    "linksOut": 0,
    "addedToOverviews": 1
  }
}
```

`addedToOverviews`: your existing Overviews now read the new Space too. A blueprint with
`"links": "all_my_spaces"` (an Overview) reads all your other Spaces (`linksOut`).

**400** when the blueprint is wrong, with every problem and where it is:

```json
{
  "error": "The blueprint has problems.",
  "problems": ["goals.0.target: The amount must be more than $0"]
}
```

**409** when you already have a Space with that name (capitals don't count):
`{ "error": "You already have a Space called \"Tutoring\"" }`. **401** when you're not signed in.

### `GET /api/spaces/:spaceId/links`

**Needs login.** Which of your other Spaces this one reads (step 4.7b): every other Space you
have (never deleted ones), ticked when linked. **404** for a Space that isn't yours.

```json
{
  "space": { "id": "019…", "name": "Overview" },
  "choices": [
    { "id": "019…", "name": "Maya's Kitchen", "linked": true },
    { "id": "019…", "name": "Personal", "linked": false }
  ]
}
```

### `PUT /api/spaces/:spaceId/links`

**Needs login.** Sets exactly which Spaces this one reads, replacing what was there:
`{ "readsSpaceIds": ["019…"] }` (an empty list unlinks everything). Answers like the `GET`.
**400** if any id isn't another of your own, non-deleted Spaces (nothing changes); **404** for a
Space that isn't yours. The Space's charts that read linked Spaces follow, and the change is in
the audit log.

## Runs and the live feed

All signed in only, and only ever in your own Spaces: someone else's Space, run, step or card is
the same **404** as a missing one. The shapes are in `packages/shared/src/runs.ts` and
`live-feed.ts`. See [the live feed](internals/live-feed.md) for how they fit together.

### `POST /api/spaces/:spaceId/runs`

Ask a question or give an instruction in a Space: `{ "prompt": "What did I spend on food this month vs last?" }`.
It runs the agent loop and **streams the live feed** as server-sent events while it works (the SSE
`event:` is the event name, the data is JSON):

| Event             | Data                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------ |
| `run_started`     | `{ runId }`, first                                                                               |
| `step_started`    | `{ sequence, label, toolName }`, as each step begins                                             |
| `step_finished`   | `{ sequence, label, toolName, status, summary, entryIds, durationMs }`                           |
| `text_delta`      | `{ text }`, a piece of the answer                                                                |
| `approval_needed` | `{ id, toolName, title, sequence }`: a risky action waits for you                                |
| `card_created`    | `{ cardId, boardId, cardType, title }` (from Phase 6)                                            |
| `run_finished`    | `{ runId, status, answer, rounds, usage, pendingActions }`, last when it worked                  |
| `run_failed`      | `{ runId, status, message, failedSequence, rounds, usage, pendingActions }`, last when it didn't |

Read it with `fetch` and `readSseEvents`, then `parseLiveFeedEvent`, all from `@fincanvas/shared`.
Before the stream starts it answers with JSON: **400** empty or too long a prompt (over 4,000
characters), **401** signed out, **404** "That Space can't be found.", **503** no
`AGENTAUS_API_KEY`. Closing the connection cancels the run. Spends a little Agentaus credit (about
0.4 to 0.9 cents a prompt).

### `GET /api/spaces/:spaceId/runs?limit=20`

The Space's run history, newest first (at most 50): `{ "runs": [{ id, prompt, status, answer,
startedAt, finishedAt, usage, stepCount }] }`.

### `GET /api/runs/:runId`

One run with its steps, for "See how I did this": the same fields plus `error`, `steps` (`sequence`,
`label`, `summary`, `toolName`, `status`, `entryCount`, `durationMs`) and the `pendingActions` still
waiting.

### `GET /api/runs/:runId/steps/:sequence`

One step with everything behind it, for the side panel: the step, its `input` (the filter the AI
asked for), its `output` (the totals our code worked out, or `{ error }`), and `entries`: each
entry behind its figures with `date`, `description`, formatted `amount`, `category`, `contact`,
`source`, the `document` it came from (`{ id, type, number, label: "Invoice INV-0042" }`) and
`deleted` (deleted since the step ran; still listed, so the step still explains its figure).

### `GET /api/spaces/:spaceId/actions`

The approval cards still waiting in the Space: `{ "actions": [{ id, toolName, title }] }`.
Someone else's Space gives an empty list.

### `POST /api/actions/:actionId`

Answer a card: `{ "decision": "approve" }` or `{ "decision": "reject" }`. Returns
`{ id, status, title, message, entryIds }`, with `status` `approved`, `rejected` or `failed`
(approved, but the tool couldn't run, for example the entry was already gone). **404** if it isn't
yours, **409** "That action is already approved." if it was decided before.

## Development only

### `GET /api/dev/hello`

Streams a one-line reply from Agentaus as server-sent events, to check the connection. Only
exists when `ENABLE_DEV_ROUTES` is on (the default outside production). Spends a little
Agentaus credit.

## Trying it in Postman

**Import the collection:** in Postman, **Import** → choose
[`docs/fincanvas.postman_collection.json`](fincanvas.postman_collection.json). It has every
endpoint on this page (25 requests in 7 folders), with example bodies and these collection
variables:

| Variable                                | What it is                                                                      |
| --------------------------------------- | ------------------------------------------------------------------------------- |
| `baseUrl`                               | `http://localhost:8080` (Caddy, so cookies work as in production)               |
| `email`, `password`                     | Maya's demo login; change them to sign in as Arjun                              |
| `spaceId`, `otherSpaceId`, `overviewId` | Filled in by **Me and my Spaces** (Maya's Kitchen, Personal, Overview)          |
| `newSpaceId`                            | Filled in by each "Create…" request                                             |
| `runId`, `sequence`, `actionId`         | Filled in by **Run history**, **One run with its steps**, **Waiting approvals** |
| `draftBlueprint`                        | Filled in by **Draft from a sentence**, sent by **Create from the last draft**  |

**Run it in order:** 2 · Login → **Sign in as Maya**, then 3 · You → **Me and my Spaces**; after
that any request works. Or right-click the collection → **Run** to go through all of it (the
folders are numbered in a working order; sign-out and sign-up come last because they change who
you are). Postman keeps the session cookie, and the collection adds the `Origin` header that
Better Auth checks on POSTs. Requests marked "streams" show the live events as they arrive.
Run `pnpm db:seed` afterwards to reset the demo data.

**Keep it in step:** when you add or change an endpoint, add or change it in the collection too
(edit it in Postman, then **Export** as Collection v2.1 over this file), in the same pull request.

Postman's own workspace folders (`.postman/`, `postman/`) are personal and git ignores them; the
collection file isn't in one of them, so it's kept.
