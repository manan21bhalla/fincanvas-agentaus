# Login

Built with [Better Auth](https://better-auth.com) inside the API. Sessions live in our own
Postgres, not with a hosted login service, so personal data stays in Australia.

## How it works

1. The browser (or Postman) sends email and password to `POST /api/auth/sign-in/email`.
2. Better Auth checks the password against the hash in `accounts` and creates a row in
   `sessions`.
3. It sets the `fincanvas.session_token` cookie: HTTP-only, so page scripts can't read it, and
   HTTPS-only in production.
4. Every later request sends the cookie back. Better Auth looks the session up, and extends it
   once a day while it's being used. Sessions last 30 days.
5. Sign-out deletes the session row.

The setup is in one file, `apps/api/src/auth.ts`:

| Setting            | Value                                | Why                                                                                                                   |
| ------------------ | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Passwords          | 10 to 128 characters, no other rules | Long beats complicated. The numbers are in `packages/shared/src/auth.ts`, used by the API and the sign-up form.       |
| Password storage   | scrypt hash in `accounts.password`   | Never the password itself                                                                                             |
| Origin check       | Always on, including in tests        | Only our own address may send signed-in requests. Better Auth turns it off in tests by itself, so we turn it back on. |
| Rate limit         | 30 requests a minute                 | Production only                                                                                                       |
| IDs                | UUIDv7 from Prisma                   | Same as every other table                                                                                             |
| Telemetry          | Off                                  | Nothing leaves Australia                                                                                              |
| Email verification | Not yet                              | Comes with email sending (Phase 7)                                                                                    |

Login is **off** unless both `DATABASE_URL` and `BETTER_AUTH_SECRET` are set: `/api/auth/*`
answers 503. In production the API refuses to start without them.

## Tables

| Table           | What's in it                                                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `users`         | Shared with the rest of FinCanvas: name, email, time zone, plan                                                                                  |
| `sessions`      | One row per signed-in browser: the cookie's token, expiry, IP address and browser                                                                |
| `accounts`      | One row per way of signing in. Email and password is the `credential` provider, holding the password hash. Google or Apple would add rows later. |
| `verifications` | Short-lived codes for email checks and password resets (not used yet)                                                                            |

## Protecting a route

Put `requireUser(auth)` in front of it, then read the person with `signedInUser(res)`:

```ts
import { requireUser, signedInUser } from "../require-user";

router.get("/things", requireUser(auth), async (_req, res) => {
  const { id } = signedInUser(res);
  // Only ever read rows that belong to this user's Spaces.
});
```

Not signed in gives 401. The guard only says **who** is asking. Each route must still check that
the Spaces and rows it touches belong to that person: that check lives in code, never in a
prompt. `GET /api/me` (in `apps/api/src/routes/me.ts`) is the first example.

## In the web app

`apps/web/lib/auth-client.ts` is Better Auth's browser client. It calls `/api/auth/*` on the same
address the page was opened at (Caddy's), so the cookie just works.

| Page       | What it does                                                                                    |
| ---------- | ----------------------------------------------------------------------------------------------- |
| `/sign-up` | Name, email and password; signs you in and goes home                                            |
| `/sign-in` | Email and password                                                                              |
| `/`        | Shows who's signed in and their Spaces (from `GET /api/me`), with Sign out; or links to sign in |

Error codes from Better Auth are turned into plain English in `friendlyAuthError`.

## Demo logins

After `pnpm db:seed`, sign in as `maya@demo.fincanvas.invalid` / `maya-demo-password` or
`arjun@demo.fincanvas.invalid` / `arjun-demo-password`. Development only: the seed refuses to
run in production.

## Not done yet

Two-factor sign-in and Postgres row-level security come in Phase 11 (security and privacy).
