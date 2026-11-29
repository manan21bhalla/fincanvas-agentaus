/**
 * Real-world check of step 2.3: gives Agentaus the Phase 2 tools and Maya's demo data, and checks
 * the two prompts from the Phase 2 gate:
 *
 *   1. "How much did I earn in November?" in Maya's Kitchen must come back as exactly $13,039.50,
 *      worked out by query_entries, not by the AI.
 *   2. "I spent $45 on groceries today" in Maya's Personal Space must save one $45.00 Groceries
 *      expense. The script then deletes it again with delete_entry (soft delete, so the demo totals
 *      are unchanged; `pnpm db:seed` removes it completely).
 *
 * This is a small hand-written round trip, not the agent loop: that's step 2.4, which adds run
 * records, steps and the 8-round limit.
 *
 * Run from the repo root (after seeding):
 *   pnpm --filter @fincanvas/engine try-tools
 *   pnpm --filter @fincanvas/engine try-tools -- "Your own question"        (in Maya's Kitchen)
 *
 * Reads DATABASE_URL from packages/db/.env and AGENTAUS_API_KEY / AGENTAUS_BASE_URL from
 * apps/api/.env. The key is never printed. Costs a few cents of Agentaus credit.
 */
import { AgentausError, createAgentausClient, type ChatMessage } from "@fincanvas/agent";
import { createDb, type Db } from "@fincanvas/db";
import { formatAud } from "@fincanvas/shared";
import {
  buildSystemMessage,
  executeToolCall,
  loadSpaceContext,
  PHASE_2_TOOLS,
  todayIn,
  toolDefinitions,
} from "../src/index";

const MAYA_EMAIL = "maya@demo.fincanvas.invalid";
const MAX_ROUNDS = 5;

const databaseUrl = process.env.DATABASE_URL;
const apiKey = process.env.AGENTAUS_API_KEY;
if (!databaseUrl || !apiKey) {
  console.error(
    "Needs DATABASE_URL (packages/db/.env) and AGENTAUS_API_KEY (apps/api/.env). One is missing.",
  );
  process.exit(1);
}

const db = createDb(databaseUrl);
const client = createAgentausClient({
  baseUrl: process.env.AGENTAUS_BASE_URL ?? "https://agentaus.com.au",
  apiKey,
});
const tools = toolDefinitions(PHASE_2_TOOLS);

interface Outcome {
  answer: string;
  calls: { name: string; ok: boolean; refs: string[]; data: unknown }[];
}

/** Ask one question in one Space, running every tool call Agentaus makes. */
async function ask(db: Db, userId: string, spaceId: string, question: string): Promise<Outcome> {
  const context = await loadSpaceContext(db, { userId, spaceId });
  const messages: ChatMessage[] = [
    buildSystemMessage(context, todayIn(context.user.timeZone)),
    { role: "user", content: question },
  ];
  const calls: Outcome["calls"] = [];
  let input = 0;
  let output = 0;
  let cost = 0;

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const reply = await client.chat({ messages, tools, reasoning_effort: "high" });
    input += reply.usage?.inputTokens ?? 0;
    output += reply.usage?.outputTokens ?? 0;
    cost += reply.usage?.costMicroAud ?? 0;
    const toolCalls = reply.message.tool_calls ?? [];

    if (toolCalls.length === 0) {
      console.log(
        `  Tokens: ${input} in, ${output} out. Cost: ${(cost / 10_000).toFixed(2)} cents.`,
      );
      return { answer: reply.message.content?.trim() ?? "", calls };
    }

    // Echo the assistant message back unchanged, then one tool message per call.
    messages.push(reply.message);
    for (const call of toolCalls) {
      const result = await executeToolCall(
        PHASE_2_TOOLS,
        { db, userId, spaceId, agentRunId: null },
        call.function,
      );
      console.log(`  Round ${round}: ${call.function.name}(${call.function.arguments})`);
      console.log(
        `    -> ${result.ok ? "" : "ERROR "}${result.content.slice(0, 300)}${result.content.length > 300 ? "…" : ""}`,
      );
      calls.push({
        name: result.name,
        ok: result.ok,
        refs: result.ok ? result.refs : [],
        data: result.ok ? result.data : null,
      });
      messages.push({ role: "tool", tool_call_id: call.id, content: result.content });
    }
  }
  throw new Error(`No answer after ${MAX_ROUNDS} rounds`);
}

function check(label: string, pass: boolean): boolean {
  console.log(`  ${pass ? "PASS" : "FAIL"}: ${label}`);
  return pass;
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
    for (const question of own) {
      console.log(`\n=== Maya's Kitchen: ${question}`);
      console.log(`A: ${(await ask(db, maya.id, kitchen.id, question)).answer}`);
    }
  } else {
    let allPassed = true;

    console.log(`\n=== 1. Maya's Kitchen: "How much did I earn in November?"`);
    const income = await ask(db, maya.id, kitchen.id, "How much did I earn in November?");
    console.log(`A: ${income.answer}`);
    const query = income.calls.find((c) => c.name === "query_entries" && c.ok);
    // Check the tool's figure against the database directly, from the ids it returned.
    const behind = query
      ? await db.entry.aggregate({ where: { id: { in: query.refs } }, _sum: { amountCents: true } })
      : null;
    allPassed &&= check("query_entries was called", Boolean(query));
    allPassed &&= check(
      `the entries behind it add up to $13,039.50 (got ${formatAud(behind?._sum.amountCents ?? 0)})`,
      behind?._sum.amountCents === 1_303_950,
    );
    allPassed &&= check("the answer quotes $13,039.50", income.answer.includes("13,039.50"));

    console.log(`\n=== 2. Maya's Personal: "I spent $45 on groceries today"`);
    const spent = await ask(db, maya.id, personal.id, "I spent $45 on groceries today");
    console.log(`A: ${spent.answer}`);
    const added = spent.calls.find((c) => c.name === "add_entries" && c.ok);
    const saved = added
      ? await db.entry.findMany({ where: { id: { in: added.refs } }, include: { category: true } })
      : [];
    allPassed &&= check("add_entries was called", Boolean(added));
    allPassed &&= check(
      "it saved one $45.00 Groceries expense for today, marked as from the AI",
      saved.length === 1 &&
        saved[0]?.amountCents === 4500 &&
        saved[0].type === "expense" &&
        saved[0].category?.name === "Groceries" &&
        saved[0].source === "ai" &&
        saved[0].occurredOn.toISOString().slice(0, 10) === todayIn(maya.timeZone).isoDate,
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
      allPassed ? "\nOK: step 2.3 tools work with the real Agentaus." : "\nFAILED: see above.",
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
