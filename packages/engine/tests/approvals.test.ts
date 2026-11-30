import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ActionAlreadyDecidedError,
  ActionNotFoundError,
  decideAction,
  listPendingActions,
} from "../src/approvals";
import { runAgent, type RunEvent } from "../src/run-agent";
import { fakeAgentaus } from "./helpers/fake-agentaus";
import { createTestDb } from "./helpers/test-db";

// The approval gate (step 2.5) end to end: the AI asks to delete, the run waits, the user
// decides. Real Postgres, scripted Agentaus. Skipped when DATABASE_URL isn't set (CI).
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("approval gate in Postgres", () => {
  const db = createTestDb();
  const tag = randomUUID().slice(0, 8);
  const ids: Record<string, string> = {};

  /** A fresh Space with one $45.00 Groceries expense, and a run that asks to delete it. */
  async function runThatAsksToDelete(events?: RunEvent[]) {
    const space = await db.space.create({
      data: {
        ownerId: ids.user!,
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
    const fake = fakeAgentaus([
      { calls: [{ name: "delete_entry", args: { entry_id: entry.id } }] },
      { text: "I've asked you to confirm deleting it." },
    ]);
    const result = await runAgent({
      db,
      agentaus: fake.client,
      userId: ids.user!,
      spaceId: space.id,
      prompt: "Delete the Coles entry",
      onEvent: events ? (e) => events.push(e) : undefined,
      logError: () => {},
    });
    return { space, entry, fake, result };
  }

  beforeAll(async () => {
    const user = await db.user.create({
      data: { email: `approve-${tag}@test.invalid`, name: "Ana" },
    });
    const other = await db.user.create({
      data: { email: `approve-other-${tag}@test.invalid`, name: "Other" },
    });
    ids.user = user.id;
    ids.other = other.id;
  });

  afterAll(async () => {
    await db.user.deleteMany({ where: { id: { in: [ids.user!, ids.other!] } } });
    await db.$disconnect();
  });

  it("holds the delete: nothing is deleted, the AI is told it's waiting, the run awaits approval", async () => {
    const events: RunEvent[] = [];
    const { space, entry, fake, result } = await runThatAsksToDelete(events);
    const title = "Delete Groceries, Coles, $45.00 on 30 Nov 2026";

    expect(result).toMatchObject({
      status: "awaiting_approval",
      answer: "I've asked you to confirm deleting it.",
      pendingActions: [{ toolName: "delete_entry", title }],
    });
    expect(result.steps[1]).toMatchObject({
      label: `Asking you to approve: ${title}`,
      status: "succeeded",
    });
    expect(events.find((e) => e.type === "approval_needed")).toMatchObject({
      data: { title, toolName: "delete_entry", sequence: 1 },
    });
    expect(events.find((e) => e.type === "step_finished" && e.data.sequence === 1)).toMatchObject({
      data: { summary: "Waiting for your approval", label: `Asking you to approve: ${title}` },
    });
    expect(events.at(-1)).toMatchObject({
      type: "run_finished",
      data: { status: "awaiting_approval", pendingActions: [{ title }] },
    });
    expect(await db.entry.findUniqueOrThrow({ where: { id: entry.id } })).toMatchObject({
      deletedAt: null,
    });

    const toolMessage = fake.requests[1]!.messages.at(-1);
    expect(toolMessage).toMatchObject({
      role: "tool",
      content: expect.stringContaining("waiting_for_approval"),
    });
    expect((await db.agentRun.findUniqueOrThrow({ where: { id: result.runId } })).status).toBe(
      "awaiting_approval",
    );
    expect(await listPendingActions(db, { userId: ids.user!, spaceId: space.id })).toMatchObject([
      { title },
    ]);
  });

  it("approve: runs the delete, records a step and a chat message, and closes the run", async () => {
    const { space, entry, result } = await runThatAsksToDelete();
    const decided = await decideAction({
      db,
      userId: ids.user!,
      actionId: result.pendingActions[0]!.id,
      decision: "approve",
    });

    expect(decided).toMatchObject({
      status: "approved",
      message: "Done: Delete Groceries, Coles, $45.00 on 30 Nov 2026.",
      entryIds: [entry.id],
    });
    expect(
      (await db.entry.findUniqueOrThrow({ where: { id: entry.id } })).deletedAt,
    ).not.toBeNull();
    const audit = await db.auditLog.findFirstOrThrow({
      where: { rowId: entry.id, action: "delete" },
    });
    expect(audit).toMatchObject({ actorUserId: ids.user, agentRunId: result.runId });

    const run = await db.agentRun.findUniqueOrThrow({
      where: { id: result.runId },
      include: {
        steps: { orderBy: { sequence: "asc" } },
        messages: { orderBy: { createdAt: "asc" } },
      },
    });
    expect(run.status).toBe("succeeded");
    expect(run.steps.at(-1)).toMatchObject({
      sequence: 3,
      label: "Approved: Delete Groceries, Coles, $45.00 on 30 Nov 2026",
      status: "succeeded",
      dataRefs: [{ table: "entries", ids: [entry.id] }],
    });
    expect(run.messages.at(-1)).toMatchObject({ role: "assistant", content: decided.message });
    expect(await db.pendingAction.findUniqueOrThrow({ where: { id: decided.id } })).toMatchObject({
      status: "approved",
      decidedById: ids.user,
      result: { deleted: { amount: "$45.00" } },
    });
    expect(await listPendingActions(db, { userId: ids.user!, spaceId: space.id })).toEqual([]);
  });

  it("reject: deletes nothing, and records that you cancelled", async () => {
    const { entry, result } = await runThatAsksToDelete();
    const decided = await decideAction({
      db,
      userId: ids.user!,
      actionId: result.pendingActions[0]!.id,
      decision: "reject",
    });
    expect(decided).toMatchObject({
      status: "rejected",
      message: "Cancelled: Delete Groceries, Coles, $45.00 on 30 Nov 2026.",
    });
    expect(await db.entry.findUniqueOrThrow({ where: { id: entry.id } })).toMatchObject({
      deletedAt: null,
    });
    const run = await db.agentRun.findUniqueOrThrow({
      where: { id: result.runId },
      include: { steps: true },
    });
    expect(run.status).toBe("succeeded");
    expect(run.steps.map((s) => s.label)).toContain(
      "You cancelled: Delete Groceries, Coles, $45.00 on 30 Nov 2026",
    );
  });

  it("decides only once, even when asked twice", async () => {
    const { result } = await runThatAsksToDelete();
    const actionId = result.pendingActions[0]!.id;
    const [first, second] = await Promise.allSettled([
      decideAction({ db, userId: ids.user!, actionId, decision: "approve" }),
      decideAction({ db, userId: ids.user!, actionId, decision: "approve" }),
    ]);
    const outcomes = [first, second].map((o) => o.status);
    expect(outcomes.sort()).toEqual(["fulfilled", "rejected"]);
    const failed = [first, second].find((o) => o.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(ActionAlreadyDecidedError);
    await expect(
      decideAction({ db, userId: ids.user!, actionId, decision: "reject" }),
    ).rejects.toBeInstanceOf(ActionAlreadyDecidedError);
  });

  it("records a failure if the entry changed since: approved, but already gone", async () => {
    const { entry, result } = await runThatAsksToDelete();
    await db.entry.update({ where: { id: entry.id }, data: { deletedAt: new Date() } });
    const decided = await decideAction({
      db,
      userId: ids.user!,
      actionId: result.pendingActions[0]!.id,
      decision: "approve",
    });
    expect(decided.status).toBe("failed");
    expect(decided.message).toContain("Couldn't do it");
    expect(await db.pendingAction.findUniqueOrThrow({ where: { id: decided.id } })).toMatchObject({
      status: "failed",
      result: { error: expect.stringContaining("No entry with id") },
    });
  });

  it("only the Space's owner can see or decide its actions", async () => {
    const { space, entry, result } = await runThatAsksToDelete();
    const actionId = result.pendingActions[0]!.id;
    await expect(
      decideAction({ db, userId: ids.other!, actionId, decision: "approve" }),
    ).rejects.toBeInstanceOf(ActionNotFoundError);
    expect(await listPendingActions(db, { userId: ids.other!, spaceId: space.id })).toEqual([]);
    expect(await db.entry.findUniqueOrThrow({ where: { id: entry.id } })).toMatchObject({
      deletedAt: null,
    });
    expect(await db.pendingAction.findUniqueOrThrow({ where: { id: actionId } })).toMatchObject({
      status: "pending",
    });
  });
});
