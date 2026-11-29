/**
 * Real-world check of the agent loop (steps 2.3 and 2.4): runs `runAgent` against Agentaus with
 * Maya's demo data, prints each step as it's saved and the answer as it streams, then checks the
 * two prompts from the Phase 2 gate:
 *
 *   1. "How much did I earn in November?" in Maya's Kitchen must come back as exactly $13,039.50,
 *      worked out by query_entries, with the run, its steps, tokens and cost saved.
 *   2. "I spent $45 on groceries today" in Maya's Personal Space must save one $45.00 Groceries
 *      expense, linked to the run. The script then deletes it again with delete_entry (soft
 *      delete, so the demo totals are unchanged; `pnpm db:seed` removes it completely).
 *
 * Run from the repo root (after seeding):
 *   pnpm --filter @fincanvas/engine try-agent
 *   pnpm --filter @fincanvas/engine try-agent -- "Your own question"        (in Maya's Kitchen)
 *
 * Reads DATABASE_URL from packages/db/.env and AGENTAUS_API_KEY / AGENTAUS_BASE_URL from
 * apps/api/.env. The key is never printed. Costs a few cents of Agentaus credit.
 * The runs stay in agent_runs, run_steps and messages, like any real run.
 */
import { AgentausError, createAgentausClient } from "@fincanvas/agent";
import { createDb } from "@fincanvas/db";
import { formatAud } from "@fincanvas/shared";
import { executeToolCall, PHASE_2_TOOLS, runAgent, todayIn, type RunResult } from "../src/index";

const MAYA_EMAIL = "maya@demo.fincanvas.invalid";

const databaseUrl = process.env.DATABASE_URL;
const apiKey = process.env.AGENTAUS_API_KEY;
if (!databaseUrl || !apiKey) {
  console.error(
    "Needs DATABASE_URL (packages/db/.env) and AGENTAUS_API_KEY (apps/api/.env). One is missing.",
  );
  process.exit(1);
}

const db = createDb(databaseUrl);
const agentaus = createAgentausClient({
  baseUrl: process.env.AGENTAUS_BASE_URL ?? "https://agentaus.com.au",
  apiKey,
});

/** Run one prompt, printing steps and the streamed answer as they happen. */
async function ask(userId: string, spaceId: string, prompt: string): Promise<RunResult> {
  let streaming = false;
  const result = await runAgent({
    db,
    agentaus,
    userId,
    spaceId,
    prompt,
    onEvent(event) {
      if (event.type === "step") {
        const { sequence, label, status, durationMs, entryIds } = event.step;
        const rows = entryIds.length
          ? `, ${entryIds.length} ${entryIds.length === 1 ? "entry" : "entries"}`
          : "";
        console.log(`  Step ${sequence}: ${label} (${status}, ${durationMs} ms${rows})`);
      } else if (event.type === "text") {
        if (!streaming) process.stdout.write("  A: ");
        streaming = true;
        process.stdout.write(event.text);
      }
    },
  });
  if (streaming) process.stdout.write("\n");
  const { inputTokens, cachedInputTokens, outputTokens, costMicroAud } = result.usage;
  console.log(
    `  Run ${result.runId}: ${result.status}, ${result.rounds} rounds, ${inputTokens} tokens in ` +
      `(${cachedInputTokens} cached), ${outputTokens} out, ${(costMicroAud / 10_000).toFixed(2)} cents`,
  );
  return result;
}

function check(label: string, pass: boolean): boolean {
  console.log(`  ${pass ? "PASS" : "FAIL"}: ${label}`);
  return pass;
}

/** The run as saved: the steps and messages must match what runAgent reported. */
async function savedMatches(result: RunResult): Promise<boolean> {
  const saved = await db.agentRun.findUniqueOrThrow({
    where: { id: result.runId },
    include: { _count: { select: { steps: true, messages: true } } },
  });
  return (
    saved.status === result.status &&
    saved.finishedAt !== null &&
    saved._count.steps === result.steps.length &&
    saved._count.messages === 2 &&
    saved.inputTokens === result.usage.inputTokens &&
    saved.costMicroAud === result.usage.costMicroAud &&
    saved.costMicroAud > 0 &&
    saved.promptVersion !== null
  );
}

try {
  const maya = await db.user.findUnique({ where: { email: MAYA_EMAIL } });
  const spaces = maya
    ? await db.space.findMany({ where: { ownerId: maya.id, deletedAt: null } })
    : [];
  const kitchen = spaces.find((s) => s.name === "Maya's Kitchen");
  const personal = spaces.find((s) => s.name === "Personal");
  if (!maya || !kitchen || !personal) {
    console.error(`Maya's demo data is missing. Run: pnpm --filter @fincanvas/db db:seed`);
    process.exit(1);
  }

  const own = process.argv.slice(2).filter((arg) => arg !== "--");
  if (own.length) {
    for (const prompt of own) {
      console.log(`\n=== Maya's Kitchen: ${prompt}`);
      await ask(maya.id, kitchen.id, prompt);
    }
  } else {
    let allPassed = true;

    console.log(`\n=== 1. Maya's Kitchen: "How much did I earn in November?"`);
    const income = await ask(maya.id, kitchen.id, "How much did I earn in November?");
    const query = income.steps.find(
      (s) => s.toolName === "query_entries" && s.status === "succeeded",
    );
    // Check the tool's figure against the database directly, from the ids saved on the step.
    const behind = query
      ? await db.entry.aggregate({
          where: { id: { in: query.entryIds } },
          _sum: { amountCents: true },
        })
      : null;
    allPassed &&= check("the run succeeded", income.status === "succeeded");
    allPassed &&= check("a step called query_entries", Boolean(query));
    allPassed &&= check(
      `the entries on that step add up to $13,039.50 (got ${formatAud(behind?._sum.amountCents ?? 0)})`,
      behind?._sum.amountCents === 1_303_950,
    );
    allPassed &&= check("the answer quotes $13,039.50", income.answer.includes("13,039.50"));
    allPassed &&= check(
      "the run, its steps, both messages, tokens and cost are saved",
      await savedMatches(income),
    );

    console.log(`\n=== 2. Maya's Personal: "I spent $45 on groceries today"`);
    const spent = await ask(maya.id, personal.id, "I spent $45 on groceries today");
    const added = spent.steps.find((s) => s.toolName === "add_entries" && s.status === "succeeded");
    const saved = added
      ? await db.entry.findMany({
          where: { id: { in: added.entryIds } },
          include: { category: true },
        })
      : [];
    allPassed &&= check("the run succeeded", spent.status === "succeeded");
    allPassed &&= check("a step called add_entries", Boolean(added));
    allPassed &&= check(
      "it saved one $45.00 Groceries expense for today, linked to the run",
      saved.length === 1 &&
        saved[0]?.amountCents === 4500 &&
        saved[0].type === "expense" &&
        saved[0].category?.name === "Groceries" &&
        saved[0].source === "ai" &&
        saved[0].agentRunId === spent.runId &&
        saved[0].occurredOn.toISOString().slice(0, 10) === todayIn(maya.timeZone).isoDate,
    );
    allPassed &&= check(
      "the run, its steps, both messages, tokens and cost are saved",
      await savedMatches(spent),
    );

    // Tidy up with the tool itself, so the demo totals stay as the seed made them.
    for (const entry of saved) {
      const removed = await executeToolCall(
        PHASE_2_TOOLS,
        { db, userId: maya.id, spaceId: personal.id, agentRunId: null },
        { name: "delete_entry", arguments: JSON.stringify({ entry_id: entry.id }) },
      );
      console.log(`  Tidied up: delete_entry ${removed.ok ? "removed" : "FAILED for"} ${entry.id}`);
    }

    console.log(
      allPassed ? "\nOK: the agent loop works with the real Agentaus." : "\nFAILED: see above.",
    );
    if (!allPassed) process.exitCode = 1;
  }
} catch (err) {
  console.error(
    err instanceof AgentausError ? `Agentaus error (${err.code}): ${err.message}` : err,
  );
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
