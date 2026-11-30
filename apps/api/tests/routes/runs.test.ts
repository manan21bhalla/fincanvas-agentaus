import { randomUUID } from "node:crypto";
import type { AgentausClient, ChatRequest, StreamEvent } from "@fincanvas/agent";
import {
  actionResultSchema,
  parseLiveFeedEvent,
  pendingActionListSchema,
  readSseEvents,
  runDetailSchema,
  runListSchema,
  stepDetailSchema,
  type LiveFeedEvent,
} from "@fincanvas/shared";
import { memoryAdapter } from "better-auth/adapters/memory";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createAuth, createDbAuth } from "../../src/auth";
import {
  browser,
  createTestDb,
  ORIGIN,
  startApi,
  stopApis,
  testAuthSettings,
} from "../helpers/api";

afterEach(stopApis);

/** One scripted Agentaus reply: text, or tool calls. */
type Reply = { text?: string; calls?: { name: string; args: unknown }[] };

/** A fake Agentaus that plays back replies in order. Tests may add replies after setup. */
function fakeAgentaus(replies: Reply[] = []) {
  const requests: ChatRequest[] = [];
  const client = {
    async *chatStream(request: ChatRequest): AsyncGenerator<StreamEvent> {
      requests.push(request);
      const reply = replies[requests.length - 1] ?? { text: "(no more replies scripted)" };
      if (reply.text) yield { type: "text", text: reply.text };
      const tool_calls = (reply.calls ?? []).map((c, i) => ({
        id: `call-${requests.length}-${i}`,
        type: "function" as const,
        function: { name: c.name, arguments: JSON.stringify(c.args) },
      }));
      yield {
        type: "done",
        response: {
          message: { role: "assistant", content: reply.text ?? null, tool_calls },
          finish_reason: tool_calls.length ? "tool_calls" : "stop",
          usage: { inputTokens: 1000, cachedInputTokens: 900, outputTokens: 40, costMicroAud: 438 },
        },
      };
    },
  };
  return { client: client as unknown as AgentausClient, requests, replies };
}

describe("run endpoints without a database", () => {
  it("need you to be signed in", async () => {
    const auth = createAuth(
      testAuthSettings,
      memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    );
    const base = await startApi({ auth, agentaus: fakeAgentaus().client });
    const person = browser(base);
    const id = randomUUID();
    const calls: [string, string, unknown?][] = [
      ["POST", `/api/spaces/${id}/runs`, { prompt: "Hi" }],
      ["GET", `/api/spaces/${id}/runs`],
      ["GET", `/api/runs/${id}`],
      ["GET", `/api/runs/${id}/steps/0`],
      ["GET", `/api/spaces/${id}/actions`],
      ["POST", `/api/actions/${id}`, { decision: "approve" }],
    ];
    for (const [method, path, body] of calls) {
      expect((await person.request(path, { method, body })).status, `${method} ${path}`).toBe(401);
    }
  });
});

// Against Postgres: skipped without DATABASE_URL (CI). Signs up throwaway users and deletes them.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("run endpoints with Postgres", () => {
  const db = createTestDb();
  const auth = createDbAuth(testAuthSettings, db);
  const emails: string[] = [];
  /** A throwaway address, deleted (with everything the user owns) at the end. */
  const newEmail = () => {
    const email = `runs-${randomUUID()}@example.invalid`;
    emails.push(email);
    return email;
  };

  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { in: emails } } });
    await db.$disconnect();
  });

  /** Sign up; the new user gets a Space with a $45.00 Groceries expense and a $450 invoice payment. */
  async function signedInWithSpace(base: string) {
    const email = newEmail();
    const person = browser(base);
    const res = await person.request("/api/auth/sign-up/email", {
      method: "POST",
      body: { name: "Tess", email, password: "a long test password" },
    });
    expect(res.status).toBe(200);
    const user = await db.user.findUniqueOrThrow({ where: { email } });
    const space = await db.space.create({
      data: {
        ownerId: user.id,
        name: "Home",
        categories: {
          create: [
            { name: "Groceries", kind: "expense" },
            { name: "Sales", kind: "income" },
          ],
        },
      },
      include: { categories: true },
    });
    const category = (name: string) => space.categories.find((c) => c.name === name)!.id;
    const invoice = await db.document.create({
      data: { spaceId: space.id, type: "invoice", number: "INV-0042", status: "paid" },
    });
    const groceries = await db.entry.create({
      data: {
        spaceId: space.id,
        type: "expense",
        amountCents: 4500,
        occurredOn: new Date("2026-11-30"),
        description: "Coles",
        categoryId: category("Groceries"),
      },
    });
    const sale = await db.entry.create({
      data: {
        spaceId: space.id,
        type: "income",
        amountCents: 45000,
        occurredOn: new Date("2026-11-14"),
        description: "Catering",
        categoryId: category("Sales"),
        source: "invoice",
        sourceDocumentId: invoice.id,
      },
    });
    return { person, space, groceries, sale, invoice };
  }

  /** POST a prompt and read the live feed, with the session cookie. */
  async function startRun(
    base: string,
    person: ReturnType<typeof browser>,
    spaceId: string,
    body: unknown,
  ) {
    const res = await fetch(`${base}/api/spaces/${spaceId}/runs`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        cookie: [...person.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      },
      body: JSON.stringify(body),
    });
    const events: LiveFeedEvent[] = [];
    if (res.headers.get("content-type")?.includes("text/event-stream")) {
      for await (const event of readSseEvents(res.body!)) events.push(parseLiveFeedEvent(event));
      return { status: res.status, events, json: null };
    }
    return { status: res.status, events, json: (await res.json()) as unknown };
  }

  it("streams the live feed: started, each step started then finished, text, finished", async () => {
    const fake = fakeAgentaus([
      {
        calls: [
          { name: "query_entries", args: { type: "income", from: "2026-11-01", to: "2026-11-30" } },
        ],
      },
      { text: "You earned $450.00 in November." },
    ]);
    const base = await startApi({ auth, db, agentaus: fake.client });
    const { person, space, sale } = await signedInWithSpace(base);

    const { status, events } = await startRun(base, person, space.id, {
      prompt: "What did I earn?",
    });
    expect(status).toBe(200);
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
    const pulling = events.find(
      (e) => e.type === "step_finished" && e.data.toolName === "query_entries",
    );
    expect(pulling?.data).toMatchObject({ summary: "$450.00 from 1 entry", entryIds: [sale.id] });
    expect(events.at(-1)).toMatchObject({
      type: "run_finished",
      data: { status: "succeeded", answer: "You earned $450.00 in November.", rounds: 2 },
    });
  });

  it("keeps the history: the run list, one run with its steps, and one step with its entries", async () => {
    const fake = fakeAgentaus([
      {
        calls: [
          { name: "query_entries", args: { type: "income", from: "2026-11-01", to: "2026-11-30" } },
        ],
      },
      { text: "You earned $450.00." },
    ]);
    const base = await startApi({ auth, db, agentaus: fake.client });
    const { person, space, sale, invoice } = await signedInWithSpace(base);
    const { events } = await startRun(base, person, space.id, { prompt: "What did I earn?" });
    const runId = (events[0] as Extract<LiveFeedEvent, { type: "run_started" }>).data.runId;

    const list = runListSchema.parse((await person.request(`/api/spaces/${space.id}/runs`)).body);
    expect(list.runs).toMatchObject([
      {
        id: runId,
        prompt: "What did I earn?",
        status: "succeeded",
        answer: "You earned $450.00.",
        stepCount: 3,
      },
    ]);

    const run = runDetailSchema.parse((await person.request(`/api/runs/${runId}`)).body);
    expect(run.steps.map((s) => [s.sequence, s.status, s.summary, s.entryCount])).toEqual([
      [0, "succeeded", "Chose a tool", 0],
      [1, "succeeded", "$450.00 from 1 entry", 1],
      [2, "succeeded", "Answered", 0],
    ]);

    const step = stepDetailSchema.parse((await person.request(`/api/runs/${runId}/steps/1`)).body);
    expect(step).toMatchObject({
      label: "Pulling income for November 2026",
      input: { type: "income", from: "2026-11-01", to: "2026-11-30" },
      output: { total: "$450.00", count: 1 },
    });
    expect(step.entries).toEqual([
      {
        id: sale.id,
        date: "2026-11-14",
        type: "income",
        description: "Catering",
        amount: "$450.00",
        category: "Sales",
        contact: null,
        source: "invoice",
        document: {
          id: invoice.id,
          type: "invoice",
          number: "INV-0042",
          label: "Invoice INV-0042",
        },
        deleted: false,
      },
    ]);

    // An entry deleted since still explains the step, marked as deleted.
    await db.entry.update({ where: { id: sale.id }, data: { deletedAt: new Date() } });
    const later = stepDetailSchema.parse((await person.request(`/api/runs/${runId}/steps/1`)).body);
    expect(later.entries[0]).toMatchObject({ id: sale.id, deleted: true });
    expect((await person.request(`/api/runs/${runId}/steps/9`)).status).toBe(404);
  });

  it("holds a delete for approval, lists the card, and lets you decide once", async () => {
    const fake = fakeAgentaus();
    const base = await startApi({ auth, db, agentaus: fake.client });
    const { person, space, groceries } = await signedInWithSpace(base);
    fake.replies.push(
      { calls: [{ name: "delete_entry", args: { entry_id: groceries.id } }] },
      { text: "That's waiting for your approval." },
    );

    const { events } = await startRun(base, person, space.id, { prompt: "Delete the Coles entry" });
    const card = events.find((e) => e.type === "approval_needed");
    expect(card?.data).toMatchObject({
      title: "Delete Groceries, Coles, $45.00 on 30 Nov 2026",
      sequence: 1,
    });
    expect(events.at(-1)).toMatchObject({
      type: "run_finished",
      data: { status: "awaiting_approval" },
    });
    const actionId = (card as Extract<LiveFeedEvent, { type: "approval_needed" }>).data.id;

    const waiting = pendingActionListSchema.parse(
      (await person.request(`/api/spaces/${space.id}/actions`)).body,
    );
    expect(waiting.actions.map((a) => a.id)).toEqual([actionId]);

    const decided = await person.request(`/api/actions/${actionId}`, {
      method: "POST",
      body: { decision: "approve" },
    });
    expect(actionResultSchema.parse(decided.body)).toMatchObject({
      status: "approved",
      entryIds: [groceries.id],
    });
    expect(
      (await db.entry.findUniqueOrThrow({ where: { id: groceries.id } })).deletedAt,
    ).not.toBeNull();
    const again = await person.request(`/api/actions/${actionId}`, {
      method: "POST",
      body: { decision: "reject" },
    });
    expect(again).toEqual({ status: 409, body: { error: "That action is already approved." } });
  });

  it("shows nobody else's Space, runs, steps or cards: the same 404 as a missing one", async () => {
    const fake = fakeAgentaus([
      {
        calls: [
          { name: "query_entries", args: { type: "income", from: "2026-11-01", to: "2026-11-30" } },
        ],
      },
      { text: "Done." },
    ]);
    const base = await startApi({ auth, db, agentaus: fake.client });
    const owner = await signedInWithSpace(base);
    const stranger = await signedInWithSpace(base);
    const { events } = await startRun(base, owner.person, owner.space.id, { prompt: "Hi" });
    const runId = (events[0] as Extract<LiveFeedEvent, { type: "run_started" }>).data.runId;
    const asked = fake.requests.length;

    const run = await startRun(base, stranger.person, owner.space.id, { prompt: "Hi" });
    expect(run).toMatchObject({ status: 404, json: { error: "That Space can't be found." } });
    expect(fake.requests).toHaveLength(asked);
    for (const path of [
      `/api/spaces/${owner.space.id}/runs`,
      `/api/runs/${runId}`,
      `/api/runs/${runId}/steps/1`,
    ]) {
      expect((await stranger.person.request(path)).status, path).toBe(404);
    }
    expect((await stranger.person.request(`/api/spaces/${owner.space.id}/actions`)).body).toEqual({
      actions: [],
    });
    // Malformed ids are just "not found" too.
    for (const path of ["/api/spaces/nope/runs", "/api/runs/nope", "/api/runs/nope/steps/x"]) {
      expect((await owner.person.request(path)).status, path).toBe(404);
    }
  });

  it("answers 400 for a bad request, before anything runs", async () => {
    const fake = fakeAgentaus();
    const base = await startApi({ auth, db, agentaus: fake.client });
    const { person, space } = await signedInWithSpace(base);
    expect((await startRun(base, person, space.id, { prompt: "   " })).status).toBe(400);
    expect((await startRun(base, person, space.id, { prompt: "x".repeat(4001) })).status).toBe(400);
    const decided = await person.request(`/api/actions/${randomUUID()}`, {
      method: "POST",
      body: { decision: "maybe" },
    });
    expect(decided.status).toBe(400);
    expect(fake.requests).toHaveLength(0);
  });
});
