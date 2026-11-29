# Getting started

## What you need

- **Node.js 24 or 26.** `.node-version` pins 26 for CI.
- **pnpm 12:** `npm install -g pnpm@12`.
- **Docker Desktop**, for Caddy (and, optionally, a local Postgres).
- **A Neon project in AWS Sydney (`ap-southeast-2`)**, with a branch for each developer.
- **An Agentaus key**, one per developer.

## Environment files

Each program reads the `.env` in its own folder, and only gets the secrets it needs. Git ignores
every `.env` file; `apps/api/.env.example` is the template. Production uses the hosting
platform's settings, never `.env` files. The web app has no `.env`: anything it read could end up
in the browser.

| File               | Read by                                                          | Variables                                                                                                 |
| ------------------ | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `apps/api/.env`    | The API (`pnpm dev`), the API tests, both Agentaus check scripts | `AGENTAUS_API_KEY`, `DATABASE_URL`, `BETTER_AUTH_SECRET`, optional `BETTER_AUTH_URL`, `ENABLE_DEV_ROUTES` |
| `packages/db/.env` | Prisma (`migrate`, `deploy`, `studio`), the seed, the db tests   | `DATABASE_URL`, `DIRECT_DATABASE_URL`                                                                     |

- `DATABASE_URL` is Neon's **pooled** string (host contains `-pooler`). The app uses it.
- `DIRECT_DATABASE_URL` is Neon's **direct** string (no `-pooler`). Prisma's migrations need it:
  they hold a lock for the whole migration, which the pooler can't keep.
- End both with `sslmode=verify-full`.
- `BETTER_AUTH_SECRET` signs session cookies. Make one with
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
  Use a different one in every environment.
- If you change your Neon password, update `DATABASE_URL` in both files.

## First run

```bash
pnpm install
pnpm db:deploy                 # apply the migrations to your Neon branch
pnpm db:seed                   # demo users Maya and Arjun
docker compose up -d caddy     # Caddy on http://localhost:8080
pnpm dev                       # web app on 3000, API on 4000
```

Open **http://localhost:8080**, never 3000 or 4000 directly: Caddy sends `/api/*` to the API and
everything else to the web app, like production, so login cookies behave the same.

The API's start-up lines tell you what's missing: "AGENTAUS_API_KEY is not set" or "Login is
off". Sign in as a demo user from [the database page](database.md#demo-data).

`pnpm services:up` also starts a local Postgres. If port 5432 is taken on your machine (a
Postgres installed on Windows, or a port Windows has reserved), start only Caddy as above.

## Everyday commands

| Command           | What it does                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------- |
| `pnpm dev`        | Web app and API with hot reload                                                                         |
| `pnpm check`      | Lint, typecheck and test everything (CI also runs `pnpm format:check` and `build`)                      |
| `pnpm format`     | Format every file with Prettier                                                                         |
| `pnpm db:migrate` | Create and apply a migration after editing the schema (see [Database](database.md#changing-the-schema)) |
| `pnpm db:deploy`  | Apply migrations that haven't run yet                                                                   |
| `pnpm db:seed`    | Recreate the demo users                                                                                 |
| `pnpm db:studio`  | Browse the data in Prisma Studio                                                                        |

## How we work

- One branch per piece of work, one pull request, reviewed by the other person. CI must be green.
- Run `pnpm check` and `pnpm format` before you push.
- Lockfile conflict: take `main`'s `pnpm-lock.yaml`, run `pnpm install`, commit. Never merge it by hand.
- If a tool offers to install "AI agent skills" into the repo, say no. `.gitignore` blocks them anyway.
