# FinCanvas documentation

Written as we build: every pull request that changes how something works updates the page here.

| Page                                  | Read it when you want to know                                                                                         |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| [Getting started](getting-started.md) | How to set up a machine, which `.env` holds what, and how to run everything                                           |
| [API reference](api.md)               | Every endpoint, what to send, what comes back; how to try them in Postman                                             |
| [Login](auth.md)                      | How sign-up and sessions work, and how to protect a new route                                                         |
| [Database](database.md)               | The tables, the rules Postgres enforces, migrations, and the demo data                                                |
| [Testing](testing.md)                 | Where tests live, which need a database, and what CI runs                                                             |
| [Agentaus notes](agentaus-notes.md)   | What we've measured about the Agentaus API                                                                            |
| [Shortcomings](shortcomings.md)       | What doesn't work as the guide planned (Agentaus can't take images, unreliable JSON on payslips), and our workarounds |

## Inside the codebase

For developers: how it works inside, not just how to use it. Start at
**[internals/](internals/README.md)**.

| Page                                        | Read it when you want to know                                                              |
| ------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [Codebase map](internals/codebase-map.md)   | What every folder and important file is for, and who may import whom                       |
| [Request flows](internals/request-flows.md) | What happens, step by step, when a page loads, someone signs in, a protected route runs    |
| [Agent loop](internals/agent-loop.md)       | How a prompt becomes an answer, and how far Phase 2 has got                                |
| [Live feed](internals/live-feed.md)         | The events a run streams while it works, and how far Phase 3 has got                       |
| [Receipts](internals/receipts.md)           | How receipts, payslips and typed entries are read and checked, and how far Phase 5 has got |
| [Recipes](internals/recipes.md)             | How to add a route, a table, a test, a page, a setting                                     |
| [Decisions](internals/decisions.md)         | Why we chose what we chose                                                                 |

The build plan, with every phase and step and what's done, is in the
**[roadmap](roadmap.md)**. Tick steps there in the pull request that finishes them.
Small problems, drawbacks and ideas to come back to are in **[improvements](improvements.md)**.
