/**
 * The Phase 2 gate (step 2.7), checked end to end the way the test page does it.
 *
 * The build guide: "the test page answers 'How much did I earn in November?' correctly for Maya,
 * 'I spent $45 on groceries' saves an entry, and both runs show their steps and token cost."
 *
 * Signs in as Maya over HTTP, runs both prompts through POST /api/spaces/:id/runs (the run
 * endpoint the live feed uses, step 3.2), reads the streamed events exactly as the page does, and checks every claim against
 * the database. Then it tidies up through the approval gate: it asks the agent to delete the $45
 * entry, checks nothing is deleted until approval, and approves it with POST /api/actions/:id.
 *
 * Needs the app running (`pnpm dev`, Caddy on :8080) with the demo data seeded, and your key in
 * apps/api/.env. Run from the repo root:
 *   pnpm --filter @fincanvas/api phase-2-gate
 *   pnpm --filter @fincanvas/api phase-2-gate -- --times 3     (run the whole gate 3 times)
 *
 * Costs about 1.5 cents a time. The runs stay in the database like real ones.
 */
import { createDb } from "@fincanvas/db";
import { todayIn } from "@fincanvas/engine";
import {
  actionResultSchema,
  formatAud,
  meResponseSchema,
  parseLiveFeedEvent,
  readSseEvents,
  type LiveFeedEventData,
} from "@fincanvas/shared";

const BASE = process.env.GATE_BASE_URL ?? "http://localhost:8080";
const MAYA = { email: "maya@demo.fincanvas.invalid", password: "maya-demo-password" };
const NOVEMBER_INCOME_CENTS = 1_303_950; // the seed's story: $13,039.50

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("Needs DATABASE_URL in apps/api/.env, to check the results in the database.");
  process.exit(1);
}
const db = createDb(databaseUrl);
let cookie = "";

async function api(path: string, init: { method?: string; body?: unknown } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method: init.method ?? "GET",
    headers: {
      origin: BASE,
      ...(cookie ? { cookie } : {}),
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const set = res.headers.getSetCookie().map((c) => c.split(";")[0]);
  if (set.length) cookie = set.join("; ");
  return res;
}

interface Run {
  steps: LiveFeedEventData<"step_finished">[];
  text: string;
  cards: LiveFeedEventData<"approval_needed">[];
  done: {
    runId: string;
    status: string;
    answer: string;
    rounds: number;
    usage: LiveFeedEventData<"run_finished">["usage"];
  };
}

/** One prompt through the run endpoint the feed uses, read the way the feed reads it. */
async function runPrompt(spaceId: string, prompt: string): Promise<Run> {
  const res = await api(`/api/spaces/${spaceId}/runs`, { method: "POST", body: { prompt } });
  if (!res.ok || !res.body) {
    throw new Error(`POST /api/spaces/:id/runs: HTTP ${res.status} ${await res.text()}`);
  }
  const run: Partial<Run> = { steps: [], text: "", cards: [] };
  for await (const sse of readSseEvents(res.body)) {
    const event = parseLiveFeedEvent(sse);
    if (event.type === "step_finished") run.steps!.push(event.data);
    if (event.type === "text_delta") run.text += event.data.text;
    if (event.type === "approval_needed") run.cards!.push(event.data);
    if (event.type === "run_finished") run.done = event.data;
    if (event.type === "run_failed") run.done = { ...event.data, answer: event.data.message };
  }
  if (!run.done) throw new Error("The stream ended without run_finished or run_failed");
  return run as Run;
}

let failures = 0;
function check(label: string, pass: boolean): void {
  if (!pass) failures++;
  console.log(`  ${pass ? "PASS" : "FAIL"}: ${label}`);
}

function show(run: Run): void {
  for (const s of run.steps) {
    const rows = s.entryIds.length
      ? `, ${s.entryIds.length} ${s.entryIds.length === 1 ? "entry" : "entries"}`
      : "";
    console.log(`  Step ${s.sequence}: ${s.label} (${s.status}, ${s.durationMs} ms${rows})`);
  }
  for (const card of run.cards) console.log(`  Card: ${card.title}?`);
  console.log(`  Answer: ${run.done.answer.replace(/\s+/g, " ").slice(0, 200)}`);
  const u = run.done.usage;
  console.log(
    `  ${run.done.status}, ${run.done.rounds} rounds, ${u.inputTokens} tokens in (${u.cachedInputTokens} cached), ` +
      `${u.outputTokens} out, ${(u.costMicroAud / 10_000).toFixed(2)} cents`,
  );
}

/** "Both runs show their steps and token cost": in the stream, and saved the same in the database. */
async function checkStepsAndCost(run: Run): Promise<void> {
  const saved = await db.agentRun.findUniqueOrThrow({
    where: { id: run.done.runId },
    include: { steps: { orderBy: { sequence: "asc" } } },
  });
  check(
    "it shows its steps, each with a plain-English label, and they're saved the same",
    run.steps.length >= 2 &&
      run.steps[0]?.label === "Reading your request" &&
      run.steps.every((s) => s.label.trim().length > 0) &&
      saved.steps.map((s) => s.label).join("|") === run.steps.map((s) => s.label).join("|"),
  );
  check(
    "it shows its token cost, and the run saved the same tokens and cost",
    run.done.usage.inputTokens > 0 &&
      run.done.usage.outputTokens > 0 &&
      run.done.usage.costMicroAud > 0 &&
      saved.inputTokens === run.done.usage.inputTokens &&
      saved.outputTokens === run.done.usage.outputTokens &&
      saved.costMicroAud === run.done.usage.costMicroAud,
  );
}

async function gateOnce(round: number): Promise<void> {
  console.log(`\n##### Phase 2 gate, run ${round}`);
  const me = meResponseSchema.parse(await (await api("/api/me")).json());
  const kitchen = me.spaces.find((s) => s.name === "Maya's Kitchen");
  const personal = me.spaces.find((s) => s.name === "Personal");
  if (!kitchen || !personal) throw new Error("Maya's Spaces are missing. Run: pnpm db:seed");

  console.log(`\n=== Maya's Kitchen: "How much did I earn in November?"`);
  const income = await runPrompt(kitchen.id, "How much did I earn in November?");
  show(income);
  const query = income.steps.find(
    (s) => s.toolName === "query_entries" && s.status === "succeeded",
  );
  const behind = query
    ? await db.entry.aggregate({
        where: { id: { in: query.entryIds } },
        _sum: { amountCents: true },
      })
    : null;
  check("the run succeeded", income.done.status === "succeeded");
  check(
    `our code worked it out: the entries behind the query_entries step add up to ${formatAud(NOVEMBER_INCOME_CENTS)} (got ${formatAud(behind?._sum.amountCents ?? 0)})`,
    behind?._sum.amountCents === NOVEMBER_INCOME_CENTS,
  );
  check("the answer says $13,039.50", income.done.answer.includes("13,039.50"));
  await checkStepsAndCost(income);

  console.log(`\n=== Maya's Personal: "I spent $45 on groceries"`);
  const spent = await runPrompt(personal.id, "I spent $45 on groceries");
  show(spent);
  const added = spent.steps.find((s) => s.toolName === "add_entries" && s.status === "succeeded");
  const entries = added
    ? await db.entry.findMany({
        where: { id: { in: added.entryIds } },
        include: { category: true },
      })
    : [];
  const entry = entries[0];
  check("the run succeeded", spent.done.status === "succeeded");
  check(
    "it saved one $45.00 Groceries expense for today in Maya's time zone, from the AI, linked to the run",
    entries.length === 1 &&
      entry?.amountCents === 4500 &&
      entry.type === "expense" &&
      entry.category?.name === "Groceries" &&
      entry.source === "ai" &&
      entry.agentRunId === spent.done.runId &&
      // No date was given, so it's today where Maya is, not the server's (UTC) date.
      entry.occurredOn.toISOString().slice(0, 10) === todayIn(me.user.timeZone).isoDate &&
      entry.deletedAt === null,
  );
  await checkStepsAndCost(spent);

  // Tidy up through the approval gate, so Maya's demo totals stay as the seed made them.
  console.log(`\n=== Tidy up: "Delete the $45 groceries entry I just added", then approve`);
  const removal = await runPrompt(personal.id, "Delete the $45 groceries entry I just added");
  show(removal);
  const card = removal.cards[0];
  const untouched = entry ? await db.entry.findUniqueOrThrow({ where: { id: entry.id } }) : null;
  check(
    "nothing is deleted before approval: one card, run awaiting approval",
    removal.done.status === "awaiting_approval" &&
      removal.cards.length === 1 &&
      untouched?.deletedAt === null,
  );
  if (card) {
    const res = await api(`/api/actions/${card.id}`, {
      method: "POST",
      body: { decision: "approve" },
    });
    const decided = actionResultSchema.parse(await res.json());
    console.log(`  Approved: ${decided.message}`);
    check(
      "approving deletes exactly that entry",
      decided.status === "approved" && Boolean(entry && decided.entryIds.includes(entry.id)),
    );
  }
  if (entry && (await db.entry.findUniqueOrThrow({ where: { id: entry.id } })).deletedAt === null) {
    await db.entry.update({ where: { id: entry.id }, data: { deletedAt: new Date() } });
    console.log(
      "  (The agent didn't remove it; removed directly so the demo totals stay the same.)",
    );
  }
}

try {
  const timesArg = process.argv.indexOf("--times");
  const times = timesArg === -1 ? 1 : Math.max(1, Number(process.argv[timesArg + 1]) || 1);

  const health = await fetch(`${BASE}/api/health`).catch(() => null);
  if (!health?.ok) throw new Error(`The app isn't answering at ${BASE}. Start it with pnpm dev.`);
  const signIn = await api("/api/auth/sign-in/email", { method: "POST", body: MAYA });
  if (!signIn.ok)
    throw new Error(`Couldn't sign in as Maya (HTTP ${signIn.status}). Run: pnpm db:seed`);

  for (let round = 1; round <= times; round++) await gateOnce(round);

  console.log(
    failures === 0
      ? `\nOK: the Phase 2 gate passes (${times} ${times === 1 ? "time" : "times"}).`
      : `\nFAILED: ${failures} check${failures === 1 ? "" : "s"} failed. See above.`,
  );
  if (failures) process.exitCode = 1;
} catch (err) {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
