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

## Development only

### `GET /api/dev/hello`

Streams a one-line reply from Agentaus as server-sent events, to check the connection. Only
exists when `ENABLE_DEV_ROUTES` is on (the default outside production). Spends a little
Agentaus credit.

### `POST /api/dev/agent`

Runs the full agent loop for one prompt (step 2.6) and streams what happens as server-sent events.
**Signed in only**, and only in your own Spaces. Development only (`ENABLE_DEV_ROUTES`). Spends a
little Agentaus credit (about 0.3 to 0.8 cents a prompt). Phase 3 replaces it with the real run
endpoints.

Send `{ "spaceId": "<one of your Space ids from /api/me>", "prompt": "How much did I earn in November?" }`.

| Event             | Data                                                                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `run_started`     | `{ runId }`, first                                                                                                                       |
| `step`            | `{ sequence, label, toolName, status, entryIds, durationMs }`, once each step is saved                                                   |
| `text`            | `{ text }`, a piece of the answer                                                                                                        |
| `approval_needed` | `{ id, toolName, title }`, a risky action is waiting: show a card                                                                        |
| `done`            | `{ runId, status, answer, rounds, usage, pendingActions, error? }`, last. `usage` has input, cached and output tokens and `costMicroAud` |
| `error`           | `{ message }`, something broke after the stream started                                                                                  |

Before the stream starts it answers with JSON instead: **400** for a bad body or an empty prompt,
**401** signed out, **404** "That Space can't be found." (missing, deleted or not yours), **503** no
`AGENTAUS_API_KEY`. The shapes are `devAgentRequestSchema` and `devAgentEventSchemas` in
`packages/shared/src/dev-agent.ts`.

### `GET /api/dev/actions?spaceId=…`

The approval cards still waiting in one of your Spaces: `{ "actions": [{ id, toolName, title }] }`.
Someone else's Space gives an empty list.

### `POST /api/dev/actions/:id`

Answer a card: `{ "decision": "approve" }` or `{ "decision": "reject" }`. Returns
`{ id, status, title, message, entryIds }`, with `status` `approved`, `rejected` or `failed` (approved,
but the tool couldn't run, for example the entry was already gone). **404** if it isn't yours,
**409** "That action is already approved." if it was decided before.

## Trying it in Postman

1. Make a collection with a variable `base` = `http://localhost:8080`.
2. On every POST, add the headers `Origin: http://localhost:8080` and
   `Content-Type: application/json`.
3. Postman keeps the session cookie for you after sign-in.
4. Run in order: `GET /api/me` (401), sign in as Maya, `GET /api/me` (her 3 Spaces), sign out,
   `GET /api/me` (401 again).

Postman's own workspace files (`.postman/`, `postman/`) are personal and git ignores them.
