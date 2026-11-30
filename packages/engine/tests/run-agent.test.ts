import { randomUUID } from "node:crypto";
import { AgentausError, type AgentausClient } from "@fincanvas/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  FIRST_STEP_LABEL,
  HISTORY_MESSAGES,
  MAX_ROUNDS,
  runAgent,
  RunInputError,
  type RunEvent,
} from "../src/run-agent";
import { SpaceNotFoundError } from "../src/space-context";
import { PROMPT_VERSION } from "../src/system-prompt";
import { fakeAgentaus, USAGE } from "./helpers/fake-agentaus";
import { createTestDb } from "./helpers/test-db";
import { liveFeedEventSchemas } from "@fincanvas/shared";

// The agent loop against a real Postgres, with a scripted fake Agentaus (no credit spent).
// Skipped when DATABASE_URL isn't set (CI). Makes its own users and deletes them afterwards.
const url = process.env.DATABASE_URL;

const novemberIncome = {
  name: "query_entries",
  args: { type: "income", from: "2026-11-01", to: "2026-11-30" },
};

describe.skipIf(!url)("runAgent in Postgres", () => {
  const db = createTestDb();
  const tag = randomUUID().slice(0, 8);
  const ids: Record<string, string> = {};
  const now = new Date("2026-11-30T01:00:00Z"); // 12 pm Monday 30 November in Sydney

  /** A fresh Space each test, so history and runs don't leak between tests. */
  async function newSpace(name = "Bakery") {
    const space = await db.space.create({
      data: {
        ownerId: ids.user!,
        name,
        categories: { create: [{ name: "Groceries", kind: "expense" }] },
        entries: {
          create: [
            {
              type: "income",
              amountCents: 45000,
              occurredOn: new Date("2026-11-03"),
              description: "Catering",
            },
            {
              type: "income",
              amountCents: 12050,
              occurredOn: new Date("2026-11-20"),
              description: "Market",
            },
          ],
        },
      },
      include: { entries: true },
    });
    return space;
  }

  const run = (
    spaceId: string,
    agentaus: Pick<AgentausClient, "chatStream">,
    prompt: string,
    events?: RunEvent[],
  ) =>
    runAgent({
      db,
      agentaus,
      userId: ids.user!,
      spaceId,
      prompt,
      now,
      onEvent: events ? (e) => events.push(e) : undefined,
      logError: () => {},
    });

  beforeAll(async () => {
    const user = await db.user.create({
      data: { email: `run-${tag}@test.invalid`, name: "Tess", timeZone: "Australia/Sydney" },
    });
    const other = await db.user.create({
      data: { email: `run-other-${tag}@test.invalid`, name: "Other" },
    });
    ids.user = user.id;
    ids.other = other.id;
  });

  afterAll(async () => {
    await db.user.deleteMany({ where: { id: { in: [ids.user!, ids.other!] } } });
    await db.$disconnect();
  });

  it("answers with a tool round: records the run, its steps, tokens, cost and messages", async () => {
    const space = await newSpace();
    const fake = fakeAgentaus([
      { calls: [novemberIncome], extra: { reasoning_content: "keep me" } },
      { text: "You earned $570.50 in November.\n\n" },
    ]);
    const events: RunEvent[] = [];
    const result = await run(space.id, fake.client, "  How much did I earn in November?  ", events);

    expect(result).toMatchObject({
      status: "succeeded",
      answer: "You earned $570.50 in November.",
      rounds: 2,
      usage: { inputTokens: 2000, cachedInputTokens: 1600, outputTokens: 100, costMicroAud: 1350 },
    });
    expect(result.steps.map((s) => [s.sequence, s.label, s.toolName, s.status])).toEqual([
      [0, FIRST_STEP_LABEL, null, "succeeded"],
      [1, "Pulling income for November 2026", "query_entries", "succeeded"],
      // Every model call is a step: the second one wrote the answer.
      [2, "Writing the answer", null, "succeeded"],
    ]);
    expect(new Set(result.steps[1]!.entryIds)).toEqual(new Set(space.entries.map((e) => e.id)));

    // The run row: totals over both calls, and the prompt version.
    const saved = await db.agentRun.findUniqueOrThrow({
      where: { id: result.runId },
      include: {
        steps: { orderBy: { sequence: "asc" } },
        messages: { orderBy: { createdAt: "asc" } },
      },
    });
    expect(saved).toMatchObject({
      status: "succeeded",
      trigger: "prompt",
      prompt: "How much did I earn in November?",
      userId: ids.user,
      promptVersion: PROMPT_VERSION,
      inputTokens: 2000,
      cachedInputTokens: 1600,
      outputTokens: 100,
      costMicroAud: 1350,
      error: null,
    });
    expect(saved.finishedAt).not.toBeNull();
    // The step keeps what the AI asked for, what it got, and the rows behind it.
    expect(saved.steps[1]).toMatchObject({
      toolName: "query_entries",
      input: novemberIncome.args,
      output: { total: "$570.50", count: 2 },
      dataRefs: [{ table: "entries", ids: expect.any(Array) }],
    });
    expect(saved.messages.map((m) => [m.role, m.content])).toEqual([
      ["user", "How much did I earn in November?"],
      ["assistant", "You earned $570.50 in November."],
    ]);

    // What was sent: our system message and tools only, with high effort, and in round 2 the
    // assistant message echoed back unchanged before the tool result with the matching id.
    const [first, second] = fake.requests;
    expect(first!.reasoning_effort).toBe("high");
    expect(first!.tools?.map((t) => t.function.name)).toContain("query_entries");
    expect(first!.messages[0]).toMatchObject({ role: "system" });
    expect(first!.messages[0]!.content).toContain("Today is Monday 30 November 2026");
    expect(first!.messages.at(-1)).toEqual({
      role: "user",
      content: "How much did I earn in November?",
    });
    expect(second!.messages.slice(-2)).toEqual([
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call-1-0",
            type: "function",
            function: { name: "query_entries", arguments: JSON.stringify(novemberIncome.args) },
          },
        ],
        reasoning_content: "keep me",
      },
      {
        role: "tool",
        tool_call_id: "call-1-0",
        content: expect.stringContaining('"total":"$570.50"'),
      },
    ]);

    // Events, in order, for the live feed.
    // The live feed (step 3.1): each step starts before it finishes, and the run ends last.
    expect(events.map((e) => e.type)).toEqual([
      "run_started",
      "step_started",
      "step_finished",
      "step_started",
      "step_finished",
      "step_started",
      "text_delta",
      "step_finished",
      "run_finished",
    ]);
    for (const event of events) {
      const schema = liveFeedEventSchemas[event.type];
      expect(schema.parse(event.data)).toEqual(event.data);
    }
    expect(events.slice(1, 5).map((e) => e.data)).toEqual([
      { sequence: 0, label: FIRST_STEP_LABEL, toolName: null },
      expect.objectContaining({ sequence: 0, status: "succeeded", summary: "Chose a tool" }),
      { sequence: 1, label: "Pulling income for November 2026", toolName: "query_entries" },
      expect.objectContaining({ sequence: 1, summary: "$570.50 from 2 entries" }),
    ]);
    expect(events.at(-1)).toEqual({
      type: "run_finished",
      data: {
        runId: result.runId,
        status: "succeeded",
        answer: "You earned $570.50 in November.",
        rounds: 2,
        usage: result.usage,
        pendingActions: [],
      },
    });
    // The summary is saved with the step, for showing the run again later.
    expect(saved.steps.map((s) => s.summary)).toEqual([
      "Chose a tool",
      "$570.50 from 2 entries",
      "Answered",
    ]);
  });

  it("saves entries with the run's id, so they trace back to it", async () => {
    const space = await newSpace();
    const fake = fakeAgentaus([
      {
        calls: [
          {
            name: "add_entries",
            args: {
              entries: [
                {
                  type: "expense",
                  amount: "45",
                  date: "2026-11-30",
                  description: "Groceries",
                  category: "Groceries",
                },
              ],
            },
          },
        ],
      },
      { text: "Saved: Groceries, $45.00." },
    ]);
    const result = await run(space.id, fake.client, "I spent $45 on groceries");
    expect(result.steps[1]).toMatchObject({
      label: "Saving Groceries, $45.00",
      status: "succeeded",
    });
    const entry = await db.entry.findUniqueOrThrow({
      where: { id: result.steps[1]!.entryIds[0]! },
    });
    expect(entry).toMatchObject({ amountCents: 4500, agentRunId: result.runId, source: "ai" });
    const audit = await db.auditLog.findFirstOrThrow({ where: { rowId: entry.id } });
    expect(audit.agentRunId).toBe(result.runId);
  });

  it("runs several tool calls from one reply, each with its own step and result, in order", async () => {
    const space = await newSpace();
    const fake = fakeAgentaus([
      { calls: [novemberIncome, { name: "list_categories", args: {} }] },
      { text: "Done." },
    ]);
    const result = await run(space.id, fake.client, "Income and categories?");
    expect(result.steps.map((s) => s.toolName)).toEqual([
      null,
      "query_entries",
      "list_categories",
      null,
    ]);
    const tools = fake.requests[1]!.messages.filter((m) => m.role === "tool");
    expect(tools.map((m) => m.role === "tool" && m.tool_call_id)).toEqual(["call-1-0", "call-1-1"]);
  });

  it("sends a tool's error back to the AI, records a failed step, and carries on", async () => {
    const space = await newSpace();
    const fake = fakeAgentaus([
      {
        calls: [{ name: "query_entries", args: { ...novemberIncome.args, categories: ["Food"] } }],
      },
      {
        calls: [
          {
            name: "query_entries",
            args: { ...novemberIncome.args, type: "expense", categories: ["Groceries"] },
          },
        ],
      },
      { text: "You spent nothing on groceries." },
    ]);
    const events: RunEvent[] = [];
    const result = await run(space.id, fake.client, "Food spending?", events);
    expect(result.status).toBe("succeeded");
    expect(events.find((e) => e.type === "step_finished" && e.data.sequence === 1)).toMatchObject({
      data: { status: "failed", summary: 'Couldn\'t do this: Unknown category "Food".' },
    });
    expect(result.steps.map((s) => s.status)).toEqual([
      "succeeded", // reading
      "failed", // the unknown category
      "succeeded", // choosing the next step
      "succeeded", // the corrected query
      "succeeded", // writing the answer
    ]);
    const toolMessage = fake.requests[1]!.messages.at(-1);
    expect(toolMessage).toMatchObject({
      role: "tool",
      content: expect.stringContaining('Unknown category \\"Food\\"'),
    });
    const failed = await db.runStep.findFirstOrThrow({
      where: { agentRunId: result.runId, sequence: 1 },
    });
    expect(failed.output).toMatchObject({ error: expect.stringContaining("Unknown category") });
  });

  it(`stops after ${MAX_ROUNDS} rounds and says what was done so far`, async () => {
    const space = await newSpace();
    const fake = fakeAgentaus(() => ({ calls: [novemberIncome] }));
    const result = await run(space.id, fake.client, "Loop forever");
    expect(fake.requests).toHaveLength(MAX_ROUNDS);
    expect(result).toMatchObject({ status: "failed", rounds: MAX_ROUNDS });
    // Each round is a model call and a tool call.
    expect(result.steps).toHaveLength(2 * MAX_ROUNDS);
    expect(result.answer).toContain("too many steps");
    expect(result.answer).toContain("Pulling income for November 2026");
    const saved = await db.agentRun.findUniqueOrThrow({ where: { id: result.runId } });
    expect(saved).toMatchObject({ status: "failed", error: expect.stringContaining("8 rounds") });
    expect(saved.inputTokens).toBe(MAX_ROUNDS * USAGE.inputTokens);
  });

  it("ends the run as failed, with a plain answer, when Agentaus fails", async () => {
    const space = await newSpace();
    const fake = fakeAgentaus([
      new AgentausError("busy", "Agentaus is busy. Try again in a minute."),
    ]);
    const events: RunEvent[] = [];
    const result = await run(space.id, fake.client, "Hello", events);
    // The feed shows step 0 failed, then run_failed pointing at it, so it can be marked red.
    expect(events.map((e) => e.type)).toEqual([
      "run_started",
      "step_started",
      "step_finished",
      "run_failed",
    ]);
    expect(events.at(-1)).toMatchObject({
      type: "run_failed",
      data: {
        status: "failed",
        message: "Sorry, I couldn't finish that. Agentaus is busy. Try again in a minute.",
        failedSequence: 0,
      },
    });
    expect(result).toMatchObject({
      status: "failed",
      answer: "Sorry, I couldn't finish that. Agentaus is busy. Try again in a minute.",
      error: "Agentaus is busy. Try again in a minute.",
    });
    expect(result.steps).toMatchObject([{ label: FIRST_STEP_LABEL, status: "failed" }]);
    const saved = await db.agentRun.findUniqueOrThrow({ where: { id: result.runId } });
    expect(saved.status).toBe("failed");
    expect(saved.finishedAt).not.toBeNull();
  });

  it("marks a cancelled run as cancelled", async () => {
    const space = await newSpace();
    const controller = new AbortController();
    const fake = fakeAgentaus(() => {
      controller.abort();
      return new DOMException("aborted", "AbortError");
    });
    const result = await runAgent({
      db,
      agentaus: fake.client,
      userId: ids.user!,
      spaceId: space.id,
      prompt: "Hi",
      signal: controller.signal,
      logError: () => {},
    });
    expect(result.status).toBe("cancelled");
    expect((await db.agentRun.findUniqueOrThrow({ where: { id: result.runId } })).status).toBe(
      "cancelled",
    );
  });

  it(`sends the last ${HISTORY_MESSAGES} messages of this Space, oldest first, and notes older ones`, async () => {
    const space = await newSpace();
    const otherSpace = await newSpace("Other");
    for (let i = 1; i <= 12; i++) {
      await db.message.create({
        data: {
          spaceId: space.id,
          role: i % 2 ? "user" : "assistant",
          content: `message ${i}`,
          createdAt: new Date(Date.UTC(2026, 10, 1, 0, i)),
        },
      });
    }
    await db.message.create({
      data: { spaceId: otherSpace.id, role: "user", content: "elsewhere" },
    });

    const fake = fakeAgentaus([{ text: "Hi." }]);
    await run(space.id, fake.client, "And now?");
    const sent = fake.requests[0]!.messages;
    expect(sent.slice(1).map((m) => m.content)).toEqual([
      "Earlier messages in this Space are not shown.",
      // Each marked with the day it was sent where the user is (Sydney: 11 am, 1 November).
      ...Array.from({ length: 10 }, (_, i) => `[Sent Sunday 1 November 2026] message ${i + 3}`),
      "And now?",
    ]);
    expect(sent[2]).toEqual({ role: "user", content: "[Sent Sunday 1 November 2026] message 3" });
  });

  it("dates earlier messages in the user's time zone, so yesterday's 'today' isn't taken as today", async () => {
    const space = await newSpace();
    // 2 pm Sunday in UTC is already 1 am Monday in Sydney.
    await db.message.create({
      data: {
        spaceId: space.id,
        role: "assistant",
        content: "Saved $45.00 for groceries today.",
        createdAt: new Date("2026-11-28T12:00:00Z"),
      },
    });
    await db.message.create({
      data: {
        spaceId: space.id,
        role: "user",
        content: "Thanks",
        createdAt: new Date("2026-11-29T14:00:00Z"),
      },
    });
    const fake = fakeAgentaus([{ text: "Hi." }]);
    await run(space.id, fake.client, "Hello");
    expect(fake.requests[0]!.messages.slice(1, 3).map((m) => m.content)).toEqual([
      "[Sent Saturday 28 November 2026] Saved $45.00 for groceries today.",
      "[Sent Monday 30 November 2026] Thanks",
    ]);
  });

  it("refuses someone else's Space before recording anything", async () => {
    const theirs = await db.space.create({ data: { ownerId: ids.other!, name: "Theirs" } });
    const fake = fakeAgentaus([{ text: "should not be asked" }]);
    await expect(run(theirs.id, fake.client, "Hi")).rejects.toBeInstanceOf(SpaceNotFoundError);
    expect(fake.requests).toHaveLength(0);
    expect(await db.agentRun.count({ where: { spaceId: theirs.id } })).toBe(0);
  });

  it("refuses an empty or very long prompt before recording anything", async () => {
    const space = await newSpace();
    const fake = fakeAgentaus([]);
    await expect(run(space.id, fake.client, "   ")).rejects.toBeInstanceOf(RunInputError);
    await expect(run(space.id, fake.client, "x".repeat(4001))).rejects.toBeInstanceOf(
      RunInputError,
    );
    expect(await db.agentRun.count({ where: { spaceId: space.id } })).toBe(0);
  });
});
