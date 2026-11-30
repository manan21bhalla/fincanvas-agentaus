/**
 * Real-world check of the agent loop (steps 2.3 to 2.5): runs `runAgent` against Agentaus with
 * Maya's demo data, prints each step as it's saved and the answer as it streams, then checks the
 * two prompts from the Phase 2 gate, and the approval gate:
 *
 *   1. "How much did I earn in November?" in Maya's Kitchen must come back as exactly $13,039.50,
 *      worked out by query_entries, with the run, its steps, tokens and cost saved.
 *   2. "I spent $45 on groceries today" in Maya's Personal Space must save one $45.00 Groceries
 *      expense, linked to the run.
 *   3. "Delete the $45 groceries entry I just added" must NOT delete it: the run waits for
 *      approval with one card for that entry. The script then approves it (as Maya would), and
 *      the entry must be gone. This also tidies up: it's a soft delete, so the demo totals are
 *      unchanged (`pnpm db:seed` removes it completely).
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
import {
  decideAction,
  executeToolCall,
  PHASE_2_TOOLS,
  runAgent,
  todayIn,
  type RunResult,
} from "../src/index";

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
    // The live feed, as it arrives (step 3.1's events).
    onEvent(event) {
      if (event.type === "step_started") {
        console.log(`  … ${event.data.label}`);
      } else if (event.type === "step_finished") {
        const { sequence, status, summary, durationMs } = event.data;
        const mark = status === "succeeded" ? "✓" : "✗";
        console.log(`  ${mark} Step ${sequence}: ${summary} (${durationMs} ms)`);
      } else if (event.type === "approval_needed") {
        console.log(`  APPROVAL CARD: ${event.data.title}?  [Approve] [Cancel]`);
      } else if (event.type === "text_delta") {
        if (!streaming) process.stdout.write("  A: ");
        streaming = true;
        process.stdout.write(event.data.text);
      } else if (event.type === "run_failed") {
        console.log(`  Run failed: ${event.data.message}`);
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
    saved.status ===
      (result.status === "awaiting_approval" ? "awaiting_approval" : result.status) &&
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

    console.log(`\n=== 3. Maya's Personal: "Delete the $45 groceries entry I just added"`);
    const removal = await ask(maya.id, personal.id, "Delete the $45 groceries entry I just added");
    const card = removal.pendingActions[0];
    const target = saved[0];
    allPassed &&= check(
      "nothing was deleted yet: the run waits with one approval card",
      removal.status === "awaiting_approval" &&
        removal.pendingActions.length === 1 &&
        card?.toolName === "delete_entry" &&
        Boolean(target) &&
        (await db.entry.findUniqueOrThrow({ where: { id: target!.id } })).deletedAt === null,
    );
    if (card && target) {
      const decided = await decideAction({
        db,
        userId: maya.id,
        actionId: card.id,
        decision: "approve",
      });
      console.log(`  Maya approves. ${decided.message}`);
      const after = await db.entry.findUniqueOrThrow({ where: { id: target.id } });
      allPassed &&= check(
        "after approval, that exact entry is deleted and the run is finished",
        decided.status === "approved" &&
          decided.entryIds.includes(target.id) &&
          after.deletedAt !== null &&
          (await db.agentRun.findUniqueOrThrow({ where: { id: removal.runId } })).status ===
            "succeeded",
      );
    }

    // If the AI didn't ask for the right delete, tidy up anyway, so the demo totals stay the same.
    for (const entry of saved) {
      const still = await db.entry.findUniqueOrThrow({ where: { id: entry.id } });
      if (still.deletedAt) continue;
      await executeToolCall(
        PHASE_2_TOOLS,
        { db, userId: maya.id, spaceId: personal.id, agentRunId: null, approved: true },
        { name: "delete_entry", arguments: JSON.stringify({ entry_id: entry.id }) },
      );
      console.log(`  Tidied up ${entry.id} directly.`);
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
