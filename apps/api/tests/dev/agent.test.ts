import { randomUUID } from "node:crypto";
import type { AgentausClient, ChatRequest, StreamEvent } from "@fincanvas/agent";
import {
  devActionResultSchema,
  devAgentEventSchemas,
  devPendingActionsSchema,
  readSseEvents,
  type SseEvent,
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

/** A fake Agentaus that plays back replies in order. Only chatStream is used by the loop. */
function fakeAgentaus(replies: Reply[]) {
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
  // Tests may add replies after setup, once they know the ids to put in them.
  return { client: client as unknown as AgentausClient, requests, replies };
}

describe("dev agent routes without a database", () => {
  it("need you to be signed in", async () => {
    const auth = createAuth(
      testAuthSettings,
      memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    );
    const base = await startApi({ auth, agentaus: fakeAgentaus([]).client });
    const person = browser(base);
    const prompt = { spaceId: randomUUID(), prompt: "Hi" };
    expect((await person.request("/api/dev/agent", { method: "POST", body: prompt })).status).toBe(
      401,
    );
    expect((await person.request(`/api/dev/actions?spaceId=${randomUUID()}`)).status).toBe(401);
    const decide = await person.request(`/api/dev/actions/${randomUUID()}`, {
      method: "POST",
      body: { decision: "approve" },
    });
    expect(decide.status).toBe(401);
  });
});

// Against Postgres: skipped without DATABASE_URL (CI). Signs up throwaway users and deletes them.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("dev agent routes with Postgres", () => {
  const db = createTestDb();
  const auth = createDbAuth(testAuthSettings, db);
  const emails: string[] = [];
  /** A throwaway address, deleted (with everything the user owns) at the end. */
  const newEmail = () => {
    const email = `dev-agent-${randomUUID()}@example.invalid`;
    emails.push(email);
    return email;
  };

  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { in: emails } } });
    await db.$disconnect();
  });

  /** Sign up, and give the new user a Space with one $45.00 Groceries expense. */
  async function signedInWithSpace(base: string, email: string) {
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
        categories: { create: [{ name: "Groceries", kind: "expense" }] },
      },
      include: { categories: true },
    });
    const entry = await db.entry.create({
      data: {
        spaceId: space.id,
        type: "expense",
        amountCents: 4500,
        occurredOn: new Date("2026-11-30"),
        description: "Coles",
        categoryId: space.categories[0]!.id,
      },
    });
    return { person, space, entry };
  }

  /** POST a prompt and read every SSE event, with the session cookie. */
  async function runPrompt(base: string, person: ReturnType<typeof browser>, body: unknown) {
    const res = await fetch(`${base}/api/dev/agent`, {
      method: "POST",
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        cookie: [...person.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      },
      body: JSON.stringify(body),
    });
    const events: SseEvent[] = [];
    if (res.headers.get("content-type")?.includes("text/event-stream")) {
      for await (const event of readSseEvents(res.body!)) events.push(event);
    }
    return { status: res.status, events, json: events.length ? null : await res.json() };
  }

  it("streams a whole run: started, steps, text, done with tokens and cost", async () => {
    const fake = fakeAgentaus([
      {
        calls: [
          {
            name: "query_entries",
            args: { type: "expense", from: "2026-11-01", to: "2026-11-30" },
          },
        ],
      },
      { text: "You spent $45.00 in November." },
    ]);
    const base = await startApi({ auth, db, agentaus: fake.client });
    const { person, space, entry } = await signedInWithSpace(base, newEmail());

    const { status, events } = await runPrompt(base, person, {
      spaceId: space.id,
      prompt: "What did I spend?",
    });
    expect(status).toBe(200);
    expect(events.map((e) => e.event)).toEqual(["run_started", "step", "step", "text", "done"]);

    const steps = events
      .filter((e) => e.event === "step")
      .map((e) => devAgentEventSchemas.step.parse(JSON.parse(e.data)));
    expect(steps[1]).toMatchObject({
      label: "Pulling spending for November 2026",
      entryIds: [entry.id],
    });
    const done = devAgentEventSchemas.done.parse(JSON.parse(events.at(-1)!.data));
    expect(done).toMatchObject({
      status: "succeeded",
      answer: "You spent $45.00 in November.",
      rounds: 2,
      usage: { inputTokens: 2000, cachedInputTokens: 1800, outputTokens: 80, costMicroAud: 876 },
    });
    expect(await db.agentRun.findUniqueOrThrow({ where: { id: done.runId } })).toMatchObject({
      status: "succeeded",
    });
  });

  it("holds a delete for approval, lists it, and lets you approve it once", async () => {
    const fake = fakeAgentaus([]);
    const base = await startApi({ auth, db, agentaus: fake.client });
    const { person, space, entry } = await signedInWithSpace(base, newEmail());
    fake.replies.push(
      { calls: [{ name: "delete_entry", args: { entry_id: entry.id } }] },
      { text: "That's waiting for your approval." },
    );

    const { events } = await runPrompt(base, person, {
      spaceId: space.id,
      prompt: "Delete the Coles entry",
    });
    const card = devAgentEventSchemas.approval_needed.parse(
      JSON.parse(events.find((e) => e.event === "approval_needed")!.data),
    );
    expect(card.title).toBe("Delete Groceries, Coles, $45.00 on 30 Nov 2026");
    expect(devAgentEventSchemas.done.parse(JSON.parse(events.at(-1)!.data)).status).toBe(
      "awaiting_approval",
    );
    expect(await db.entry.findUniqueOrThrow({ where: { id: entry.id } })).toMatchObject({
      deletedAt: null,
    });

    const waiting = await person.request(`/api/dev/actions?spaceId=${space.id}`);
    expect(devPendingActionsSchema.parse(waiting.body).actions).toEqual([card]);

    const approved = await person.request(`/api/dev/actions/${card.id}`, {
      method: "POST",
      body: { decision: "approve" },
    });
    expect(approved.status).toBe(200);
    expect(devActionResultSchema.parse(approved.body)).toMatchObject({
      status: "approved",
      entryIds: [entry.id],
    });
    expect(
      (await db.entry.findUniqueOrThrow({ where: { id: entry.id } })).deletedAt,
    ).not.toBeNull();

    const again = await person.request(`/api/dev/actions/${card.id}`, {
      method: "POST",
      body: { decision: "reject" },
    });
    expect(again).toEqual({ status: 409, body: { error: "That action is already approved." } });
  });

  it("won't run in, list or decide for someone else's Space", async () => {
    const fake = fakeAgentaus([{ text: "should not be asked" }]);
    const base = await startApi({ auth, db, agentaus: fake.client });
    const owner = await signedInWithSpace(base, newEmail());
    const stranger = await signedInWithSpace(base, newEmail());

    const run = await runPrompt(base, stranger.person, { spaceId: owner.space.id, prompt: "Hi" });
    expect(run).toMatchObject({ status: 404, json: { error: "That Space can't be found." } });
    expect(fake.requests).toHaveLength(0);
    const listed = await stranger.person.request(`/api/dev/actions?spaceId=${owner.space.id}`);
    expect(listed.body).toEqual({ actions: [] });
    const decided = await stranger.person.request(`/api/dev/actions/${randomUUID()}`, {
      method: "POST",
      body: { decision: "approve" },
    });
    expect(decided.status).toBe(404);
  });

  it("answers 400 for a bad request, before anything runs", async () => {
    const fake = fakeAgentaus([]);
    const base = await startApi({ auth, db, agentaus: fake.client });
    const { person, space } = await signedInWithSpace(base, newEmail());
    expect((await runPrompt(base, person, { spaceId: space.id, prompt: "   " })).status).toBe(400);
    expect((await runPrompt(base, person, { spaceId: "not-an-id", prompt: "Hi" })).status).toBe(
      400,
    );
    const decided = await person.request(`/api/dev/actions/${randomUUID()}`, {
      method: "POST",
      body: { decision: "maybe" },
    });
    expect(decided.status).toBe(400);
    expect(fake.requests).toHaveLength(0);
  });
});
