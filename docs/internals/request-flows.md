# Request flows

What happens, step by step, in the paths that exist today. When a new path is built, it gets a
section here.

## Every request: through Caddy

Locally, everything goes to http://localhost:8080. Caddy sends `/api/*` to the API (port 4000)
and everything else to the web app (port 3000). The browser sees one address, so there's no CORS,
and the login cookie works exactly as it will in production.

## Opening the home page

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as Web app
  participant A as API
  participant D as Postgres
  B->>W: GET /
  W-->>B: the page (static HTML and scripts)
  B->>A: GET /api/health
  A-->>B: { status: "ok" } → "API: connected"
  B->>A: GET /api/me (with the session cookie, if any)
  A->>D: look up the session
  alt signed in
    A->>D: the user and their Spaces
    A-->>B: 200 → "Signed in as Maya" and her Spaces
  else not signed in
    A-->>B: 401 → "Sign in or create an account"
  end
```

## Signing in

1. `app/sign-in/sign-in-form.tsx` calls `authClient.signIn.email(...)` from `lib/auth-client.ts`.
2. That sends `POST /api/auth/sign-in/email`. The browser adds `Origin: http://localhost:8080`
   by itself.
3. In the API, `app.ts` hands every `/api/auth/*` request to Better Auth **before**
   `express.json()` runs (Better Auth reads the body itself).
4. Better Auth checks the Origin against `trustedOrigins` (CSRF protection), finds the user by
   email, and checks the password against the scrypt hash in `accounts`.
5. It inserts a row in `sessions` and answers with a `Set-Cookie: fincanvas.session_token=…`
   (HTTP-only, so page scripts can't read it).
6. The form goes to `/`, and the account panel's `GET /api/me` now succeeds.

Sign-out (`POST /api/auth/sign-out`) deletes the session row and clears the cookie.

## A protected route: `GET /api/me`

```
request ─▶ requireUser(auth) ─▶ handler in routes/me.ts ─▶ JSON
              │                      │
              │ no session: 401      │ signedInUser(res) gives the user id
              │ no login set up: 503 │ Prisma: user + Spaces WHERE owner = that id
              ▼                      ▼   AND deleted_at IS NULL
```

1. `requireUser` (`src/require-user.ts`) asks Better Auth for the session from the request's
   cookie. No session: 401, and the handler never runs.
2. It puts the user on `res.locals`. The handler reads it with `signedInUser(res)`.
3. The handler queries **only** rows owned by that user. This "only your own" filter is the
   permission check, and it lives in code. Every later route follows the same pattern.
4. The response matches `meResponseSchema` from `shared`, which the web app parses with the same
   schema.

## Streaming a reply: `GET /api/dev/hello`

1. The test page opens a request and reads the response as it arrives.
2. The API calls `chatStream` in `packages/agent`, which calls Agentaus with `stream: true`.
3. As each piece of text arrives, the API writes it to the browser as a server-sent event
   (`event: delta`), then `event: done` with the token counts.
4. Caddy is set to pass streamed bytes straight through, never buffering them.

## A run in the live feed: `POST /api/spaces/:spaceId/runs`

1. The Space page (`/spaces/<id>`) shows "Thinking about your request" at once, then `POST`s the
   prompt and reads the response as it arrives (`fetch` + `readSseEvents`).
2. `requireUser` lets the person through; `runsRouter` checks the prompt and calls `runAgent` in
   `packages/engine`, which checks the Space is theirs before recording anything (404 if not).
3. `runAgent` emits each live feed event (`run_started`, `step_started`, `step_finished`,
   `text_delta`, `approval_needed`, `run_finished` or `run_failed`); the route writes each one
   straight to the stream as SSE, and Caddy passes the bytes through unbuffered.
4. The page runs each event through `applyLiveFeedEvent` (in `shared`) and draws the result.
   Tapping a step fetches `GET /api/runs/:runId/steps/:sequence` for the side panel.
5. Closing the page closes the request, which cancels the run.

See [the live feed](live-feed.md).

## Starting the API

`src/server.ts`:

1. `loadEnv()` checks every setting. In production, missing login settings stop the start.
2. If `DATABASE_URL` and `BETTER_AUTH_SECRET` are set: one database client, and login on it.
   Otherwise login is off, and `/api/auth/*` and protected routes answer 503.
3. `createApp(env, { auth, db })` builds the app; `listen` starts it.
4. On Ctrl+C or a stop signal: stop taking requests, close the database pool, exit.

## Seeding the demo users

`pnpm db:seed` → `prisma db seed` → `tsx seed/index.ts`:

1. Refuses if `NODE_ENV=production`.
2. For Maya, then Arjun: `expandUser` (pure code) works out every invoice total with the money
   helpers and adds the income entry for each paid invoice.
3. `writeUser` hashes the demo password, then in **one transaction** deletes any earlier copy of
   that user (everything they own cascades) and writes the user, login, Spaces, categories,
   contacts, documents, entries, goals, tasks, automations, memories and links.

## A change to the database

1. Edit `schema.prisma`.
2. `prisma migrate dev` compares the schema with the migrations so far, writes the SQL for the
   difference into a new folder, and applies it. Prisma records each applied migration, and a
   checksum of its file, in `_prisma_migrations`.
3. `prisma generate` rebuilds the TypeScript client so code sees the new tables.
4. In CI and production, `prisma migrate deploy` applies migrations that haven't run yet, and
   never writes new ones.
