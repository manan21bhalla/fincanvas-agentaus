# FinCanvas

**Canva for finances: type what you want, and AI does the rest.**

FinCanvas is an AI-powered, prompt-first finance platform for small businesses and individuals, built on the [Agentaus](https://agentaus.com.au) API by Trellis Data. Instead of menus, forms and accounting jargon, users get one prompt bar and a visual canvas of boards. AI agents build charts, answer money questions, create and send documents, organise files and remember the details, and users can watch every step the AI takes.

> Status: early development. This repo is being built for the ML Research Labs internship project brief (Agentaus).

## The problem

Business owners and individuals both need to know where their money goes, but finance tools are either built for accountants or too basic to help. They are hard to learn, full of manual work, give static reports, scatter records across email and folders, and never remember the business or person using them.

## What FinCanvas does

Everything is done by prompt, in plain English.

| Feature | Example prompt |
| --- | --- |
| Charts and insights | "Show my sales growth this year." |
| Ask anything | "Who are my best clients, and why was October slow?" |
| Create and send documents | "Invoice Café Rio $450 for catering, due in 14 days, and send it." |
| Automations | "Every Monday, remind clients who are more than 7 days overdue." |
| Goals and budgets | "Set a $600 grocery budget and warn me when I hit 80%." |
| Folders and search | "Move all 2025 quotes to Archive." |
| Memory | Each Space remembers its clients, prices and rules, so nobody explains things twice. |

## What makes it different

- **Spaces:** users create a Space for each part of their money life (a business, a job, a side hustle, a savings goal) and link them into an Overview for the combined picture.
- **Live feed:** a step-by-step feed shows what the AI is doing ("Pulling October sales... Calculating the change... Drawing the chart... Done."). Tap any step to see the data behind it.
- **Numbers you can trust:** Agentaus decides which tool to call; our code does the maths exactly, and every figure links back to the rows it came from. Money is stored as whole cents, never floats.
- **Charts that remember:** a chart is saved as a recipe, not a picture, so it reruns on new data and compares itself with the previous period.
- **Data stays in Australia:** AI processing runs on Agentaus, Australia's sovereign AI.

## How a prompt flows

1. The user types in the prompt bar.
2. The server builds the context: system prompt, Space profile, memory and recent chat.
3. The agent loop calls the Agentaus Chat Completions API with FinCanvas's custom tools.
4. Agentaus replies with tool calls. Our tools validate the arguments, check permissions and run exact database queries. Risky actions (sending, deleting, scheduling) wait for user approval.
5. Each step is logged and streamed to the live feed.
6. Results go back to Agentaus until it answers in plain text, and any new chart or document appears as a card on a board.

## Roadmap

| Milestone | Scope |
| --- | --- |
| 1. Foundations | Repo, CI, database schema, money and GST helpers, demo seed data |
| 2. Agent core | Agentaus client, agent loop with tool calling, live feed |
| 3. Spaces and inputs | Spaces, templates, linked Spaces, typed entries, receipt reading |
| 4. Canvas and documents | Boards, chart recipes, invoices following ATO tax invoice rules, folders and search |
| 5. Memory and automations | Per-Space memory, goals, tasks, scheduled automations, security, evaluation set |

Later: payments, bank feeds, cash-flow forecasting, BAS summaries, voice prompts, mobile app, shared Spaces.

## Getting started

The API key is never committed. Copy `.env.example` to `.env` and add your own Agentaus key:

```
AGENTAUS_API_KEY=your-key-here
AGENTAUS_BASE_URL=https://your-agentaus-host
```

Setup instructions will be added as the code lands.

## Team

- Manan Bhalla ([@manan21bhalla](https://github.com/manan21bhalla))
- Taran ([@Tarankalsi](https://github.com/Tarankalsi))
