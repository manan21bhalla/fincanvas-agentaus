/**
 * The Phase 3 gate (step 3.7), checked end to end the way the live feed does it.
 *
 * The build guide: "asking 'What did I spend on food this month vs last?' shows at least three
 * live steps, and tapping the 'Pulling' step lists the exact entries used."
 *
 * Signs in as Maya, asks in her Personal Space through POST /api/spaces/:id/runs (what the feed
 * page sends), and times each event as it arrives, to show the steps really come one by one
 * while the run works. Then, for each "Pulling" step, it does what tapping the step does
 * (GET /api/runs/:id/steps/:n) and checks the entries listed are exactly the ones used: the
 * same as the step's own references, adding up to the step's totals, and the same as a plain
 * database query with the step's filter.
 *
 * Needs the app running (`pnpm dev`) with the demo data seeded, and your key in apps/api/.env.
 * Run from the repo root:
 *   pnpm --filter @fincanvas/api phase-3-gate
 *   pnpm --filter @fincanvas/api phase-3-gate -- --times 3
 */
import { createDb } from "@fincanvas/db";
import {
  formatAud,
  meResponseSchema,
  parseAudToCents,
  parseLiveFeedEvent,
  readSseEvents,
  stepDetailSchema,
  sumCents,
  type LiveFeedEvent,
} from "@fincanvas/shared";

const BASE = process.env.GATE_BASE_URL ?? "http://localhost:8080";
const MAYA = { email: "maya@demo.fincanvas.invalid", password: "maya-demo-password" };
const PROMPT = "What did I spend on food this month vs last?";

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

let failures = 0;
function check(label: string, pass: boolean): void {
  if (!pass) failures++;
  console.log(`  ${pass ? "PASS" : "FAIL"}: ${label}`);
}

/** The step's filter, as query_entries got it. */
interface Filter {
  type: "income" | "expense" | "transfer";
  from: string;
  to: string;
  categories?: string[];
  contact?: string;
  search?: string;
  compare_from?: string;
  compare_to?: string;
}

/** A plain database query with the step's filter: the entries it must have used. */
async function entriesMatching(spaceId: string, filter: Filter, from: string, to: string) {
  const rows = await db.entry.findMany({
    where: {
      spaceId,
      deletedAt: null,
      type: filter.type,
      occurredOn: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) },
      ...(filter.categories?.length
        ? { category: { name: { in: filter.categories, mode: "insensitive" } } }
        : {}),
      ...(filter.contact
        ? { contact: { name: { equals: filter.contact, mode: "insensitive" } } }
        : {}),
      ...(filter.search ? { description: { contains: filter.search, mode: "insensitive" } } : {}),
    },
    select: { id: true, amountCents: true },
  });
  return rows;
}

const sameIds = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

async function gateOnce(round: number): Promise<void> {
  console.log(`\n##### Phase 3 gate, run ${round}`);
  const me = meResponseSchema.parse(await (await api("/api/me")).json());
  const personal = me.spaces.find((s) => s.name === "Personal");
  if (!personal) throw new Error("Maya's Personal Space is missing. Run: pnpm db:seed");

  console.log(`\n=== Maya's Personal: "${PROMPT}"`);
  const started = Date.now();
  const res = await api(`/api/spaces/${personal.id}/runs`, {
    method: "POST",
    body: { prompt: PROMPT },
  });
  if (!res.ok || !res.body)
    throw new Error(`POST /api/spaces/:id/runs: HTTP ${res.status} ${await res.text()}`);

  // Each event with the moment it arrived, as the feed would see it.
  const arrived: { at: number; event: LiveFeedEvent }[] = [];
  for await (const sse of readSseEvents(res.body)) {
    const event = parseLiveFeedEvent(sse);
    const at = Date.now() - started;
    arrived.push({ at, event });
    if (event.type === "step_started")
      console.log(`  ${String(at).padStart(5)} ms  … ${event.data.label}`);
    if (event.type === "step_finished") {
      const mark = event.data.status === "succeeded" ? "✓" : "✗";
      console.log(`  ${String(at).padStart(5)} ms  ${mark} ${event.data.summary}`);
    }
  }
  const end = arrived.at(-1);
  if (end?.event.type !== "run_finished") {
    check("the run finished", false);
    return;
  }
  const finished = end.event.data;
  console.log(`  Answer: ${finished.answer.replace(/\s+/g, " ").slice(0, 300)}`);
  const u = finished.usage;
  console.log(
    `  ${finished.status}, ${finished.rounds} rounds, ${u.inputTokens} tokens in (${u.cachedInputTokens} cached), ` +
      `${u.outputTokens} out, ${(u.costMicroAud / 10_000).toFixed(2)} cents`,
  );

  // "Shows at least three live steps."
  const starts = arrived.filter((a) => a.event.type === "step_started");
  const finishes = arrived.filter(
    (a): a is { at: number; event: Extract<LiveFeedEvent, { type: "step_finished" }> } =>
      a.event.type === "step_finished",
  );
  check("the run succeeded", finished.status === "succeeded");
  check(`it shows at least three steps (${starts.length})`, starts.length >= 3);
  // Live means each step reaches the feed while the run is still working, not all at the end.
  // A tool step itself takes milliseconds, so its start and finish often arrive together; the
  // waits are Agentaus's. So: step 0 at once, and a tool's result seconds before the answer.
  const firstStart = starts[0]?.at ?? end.at;
  const toolDone = finishes.find((f) => f.event.data.toolName !== null)?.at ?? end.at;
  check(
    `they're live: the first step showed at ${firstStart} ms, a tool's result at ${toolDone} ms, ` +
      `and the run ended at ${end.at} ms`,
    firstStart < 1000 && end.at - toolDone >= 1000 && toolDone - firstStart >= 1000,
  );
  check(
    "every step that starts also finishes, with a summary",
    starts.every((s) =>
      finishes.some(
        (f) =>
          f.event.data.sequence ===
            (s.event as Extract<LiveFeedEvent, { type: "step_started" }>).data.sequence &&
          f.event.data.summary.length > 0,
      ),
    ),
  );

  // "Tapping the 'Pulling' step lists the exact entries used."
  const pulling = finishes.filter((f) => f.event.data.label.startsWith("Pulling"));
  check(`there's a "Pulling" step (${pulling.length})`, pulling.length > 0);
  for (const { event } of pulling) {
    const step = event.data;
    console.log(`\n  Tapping "${step.label}" (step ${step.sequence})`);
    const tapped = await api(`/api/runs/${finished.runId}/steps/${step.sequence}`);
    const detail = stepDetailSchema.parse(await tapped.json());
    const filter = detail.input as Filter;
    const output = detail.output as { total: string; comparison?: { total: string } };
    console.log(`  Filter: ${JSON.stringify(filter)}`);
    for (const e of detail.entries.slice(0, 6)) {
      console.log(
        `    ${e.date}  ${e.description.padEnd(28).slice(0, 28)} ${e.category ?? "-"}  ${e.amount}`,
      );
    }
    if (detail.entries.length > 6) console.log(`    … and ${detail.entries.length - 6} more`);

    const listed = detail.entries.map((e) => e.id);
    check(
      `the panel lists ${listed.length} entries: exactly the ones the step used`,
      sameIds(listed, step.entryIds),
    );

    const current = await entriesMatching(personal.id, filter, filter.from, filter.to);
    const earlier =
      filter.compare_from && filter.compare_to
        ? await entriesMatching(personal.id, filter, filter.compare_from, filter.compare_to)
        : [];
    check(
      "they're the same entries a plain database query with the step's filter finds",
      sameIds(
        listed,
        [...current, ...earlier].map((e) => e.id),
      ),
    );
    check(
      `they add up to the step's total, ${output.total}`,
      sumCents(current.map((e) => e.amountCents)) === parseAudToCents(output.total),
    );
    if (output.comparison) {
      check(
        `and the earlier period's to its total, ${output.comparison.total}`,
        sumCents(earlier.map((e) => e.amountCents)) === parseAudToCents(output.comparison.total),
      );
    }
    check(
      `the answer quotes our figure ${output.total}`,
      finished.answer.includes(output.total) ||
        finished.answer.includes(formatAud(parseAudToCents(output.total) ?? 0)),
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
      ? `\nOK: the Phase 3 gate passes (${times} ${times === 1 ? "time" : "times"}).`
      : `\nFAILED: ${failures} check${failures === 1 ? "" : "s"} failed. See above.`,
  );
  if (failures) process.exitCode = 1;
} catch (err) {
  console.error(`\nFAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
