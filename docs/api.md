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

## Trying it in Postman

1. Make a collection with a variable `base` = `http://localhost:8080`.
2. On every POST, add the headers `Origin: http://localhost:8080` and
   `Content-Type: application/json`.
3. Postman keeps the session cookie for you after sign-in.
4. Run in order: `GET /api/me` (401), sign in as Maya, `GET /api/me` (her 3 Spaces), sign out,
   `GET /api/me` (401 again).

Postman's own workspace files (`.postman/`, `postman/`) are personal and git ignores them.
