# Inside FinCanvas

How the codebase works on the inside: what each part is for, how a request travels through it, why
it's built this way, and how to add things. The pages one level up say how to **use** things; these
say how they **work**.

Kept up to date as we build: a pull request that changes how something works inside updates the
page here in the same PR.

| Page                                              | Read it when you want to know                                                                           |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [Codebase map](codebase-map.md)                   | What every folder and important file is for, and who may import whom                                    |
| [Request flows](request-flows.md)                 | Step by step, what happens when a page loads, someone signs in, a protected route runs, a reply streams |
| [Agent loop](agent-loop.md)                       | How a prompt becomes an answer (Phase 2), and which parts exist yet                                     |
| [Live feed](live-feed.md)                         | The events a run streams, how steps get their labels and summaries, and how far Phase 3 has got         |
| [Spaces and blueprints](spaces-and-blueprints.md) | How a new Space gets its categories, boards, charts, goals and suggestions; how far Phase 4 has got     |
| [Receipts](receipts.md)                           | How a receipt or payslip becomes checked fields or "needs review" (Phase 5), and how far it has got     |
| [Recipes](recipes.md)                             | How to add a route, a table, a migration, a test, a page, a setting                                     |
| [Decisions](decisions.md)                         | Why we chose what we chose, and what we turned down                                                     |

## The idea in one paragraph

The browser talks only to our API. The API is the only thing that talks to Agentaus (the AI) and
to Postgres. Agentaus decides **what** to do: which tool to call, with which filters. Our code does
**everything else**: checks permissions, runs exact database queries, does every calculation in
whole cents, and records each step. So every figure a user sees was calculated by our code and
links back to the rows it came from.

## The shape of the system

```mermaid
flowchart LR
  B[Browser] -->|"http://localhost:8080"| C[Caddy]
  C -->|"/api/*"| A[API<br/>apps/api]
  C -->|everything else| W[Web app<br/>apps/web]
  A --> E[engine<br/>agent loop and tools]
  E --> G[agent<br/>Agentaus client]
  E --> D[db<br/>Prisma]
  A --> D
  G -->|HTTPS| X[(Agentaus<br/>Australia)]
  D -->|SQL| P[(Postgres on Neon<br/>Sydney)]
  W -.->|imports| S[shared<br/>schemas, money helpers]
  A -.-> S
  E -.-> S
```

`engine` arrives in Phase 2 (step 2.2). Everything else exists today.
