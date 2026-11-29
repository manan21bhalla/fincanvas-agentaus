import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectDbError } from "../helpers/db-errors";
import { createTestDb } from "../helpers/test-db";

// Rules the database enforces for Schema D (agent runs, run steps, messages).
// Needs a real Postgres with the migrations applied; skipped when DATABASE_URL isn't set (CI).
// Each run creates its own test user and deletes it at the end, which removes everything else,
// including audit rows that point at agent runs.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("Schema D rules in Postgres", () => {
  const db = createTestDb();
  let userId = "";
  let spaceId = "";

  beforeAll(async () => {
    const user = await db.user.create({
      data: { email: `schema-d-test-${randomUUID()}@example.invalid`, name: "Schema D Test" },
    });
    userId = user.id;
    const space = await db.space.create({ data: { ownerId: userId, name: "Catering" } });
    spaceId = space.id;
  });

  afterAll(async () => {
    if (userId) await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  });

  it("records a run with its steps, messages and everything it created", async () => {
    const run = await db.agentRun.create({
      data: {
        spaceId,
        userId,
        trigger: "prompt",
        prompt: "Add $45.20 for groceries today",
        steps: {
          create: [
            { sequence: 0, label: "Reading your request", status: "succeeded", durationMs: 1200 },
            {
              sequence: 1,
              label: "Saving the expense",
              toolName: "add_entries",
              input: { amountCents: 4520 },
              status: "succeeded",
            },
          ],
        },
        messages: {
          create: [
            { spaceId, role: "user", content: "Add $45.20 for groceries today" },
            { spaceId, role: "assistant", content: "Saved: Groceries, $45.20, today." },
          ],
        },
      },
    });
    expect(run.status).toBe("running");
    expect(run.costMicroAud).toBe(0);

    const entry = await db.entry.create({
      data: {
        spaceId,
        type: "expense",
        amountCents: 4520,
        occurredOn: new Date("2026-11-29"),
        description: "Groceries",
        source: "ai",
        confidence: 0.98,
        agentRunId: run.id,
      },
    });
    await db.runStep.update({
      where: { agentRunId_sequence: { agentRunId: run.id, sequence: 1 } },
      data: { dataRefs: [{ table: "entries", ids: [entry.id] }] },
    });
    await db.memory.create({
      data: {
        spaceId,
        fact: "Groceries are a weekly expense",
        kind: "fact",
        createdBy: "ai",
        agentRunId: run.id,
      },
    });
    await db.auditLog.create({
      data: {
        spaceId,
        tableName: "entries",
        rowId: entry.id,
        action: "create",
        actorType: "ai",
        actorUserId: userId,
        agentRunId: run.id,
        after: { amountCents: 4520 },
      },
    });

    const finished = await db.agentRun.update({
      where: { id: run.id },
      data: {
        status: "succeeded",
        finishedAt: new Date(),
        inputTokens: 1830,
        outputTokens: 412,
        costMicroAud: 2150,
      },
      include: {
        steps: { orderBy: { sequence: "asc" } },
        messages: true,
        entries: true,
        memories: true,
        auditLog: true,
      },
    });
    expect(finished.steps.map((step) => step.label)).toEqual([
      "Reading your request",
      "Saving the expense",
    ]);
    expect(finished.steps[1]?.dataRefs).toEqual([{ table: "entries", ids: [entry.id] }]);
    // Both messages were saved in the same millisecond, so compare without relying on order.
    expect(finished.messages.map((message) => message.role).sort()).toEqual(["assistant", "user"]);
    expect(finished.entries.map((row) => row.id)).toEqual([entry.id]);
    expect(finished.memories).toHaveLength(1);
    expect(finished.auditLog).toHaveLength(1);

    // Step numbers are unique within a run.
    await expect(
      db.runStep.create({ data: { agentRunId: run.id, sequence: 1, label: "Again" } }),
    ).rejects.toThrow();

    // Audit rows can't be edited, so a run they point to can't be deleted on its own.
    await expectDbError(
      db.agentRun.delete({ where: { id: run.id } }),
      "audit_log_agent_run_id_fkey",
    );
  });

  it("deleting a run no audit row points to removes its steps and unlinks what it made", async () => {
    const run = await db.agentRun.create({
      data: {
        spaceId,
        trigger: "prompt",
        prompt: "Make a task",
        steps: { create: [{ sequence: 0, label: "Creating the task" }] },
      },
    });
    const task = await db.task.create({
      data: { spaceId, title: "Renew the lease", createdBy: "ai", agentRunId: run.id },
    });
    await db.agentRun.delete({ where: { id: run.id } });
    expect(await db.runStep.count({ where: { agentRunId: run.id } })).toBe(0);
    const kept = await db.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(kept.agentRunId).toBeNull();
  });

  it("links automation runs to their automation, with no user", async () => {
    const automation = await db.automation.create({
      data: {
        spaceId,
        name: "Morning card",
        kind: "prompt",
        cron: "0 8 * * *",
        timeZone: "Australia/Sydney",
        action: { prompt: "Summarise last week" },
        createdBy: "system",
        approvedAt: new Date(),
      },
    });
    const run = await db.agentRun.create({
      data: {
        spaceId,
        trigger: "automation",
        automationId: automation.id,
        prompt: "Summarise last week",
      },
    });
    expect(run.userId).toBeNull();
    const runs = await db.agentRun.findMany({ where: { automationId: automation.id } });
    expect(runs.map((row) => row.id)).toEqual([run.id]);
  });

  it("refuses blank prompts, negative usage and a finish before the start", async () => {
    const base = { spaceId, trigger: "prompt" as const };
    await expectDbError(
      db.agentRun.create({ data: { ...base, prompt: "  " } }),
      "agent_runs_prompt_not_blank",
    );
    await expectDbError(
      db.agentRun.create({ data: { ...base, prompt: "x", outputTokens: -1 } }),
      "agent_runs_usage_not_negative",
    );
    await expectDbError(
      db.agentRun.create({
        data: {
          ...base,
          prompt: "x",
          startedAt: new Date("2026-11-29T05:00:00Z"),
          finishedAt: new Date("2026-11-29T04:59:00Z"),
        },
      }),
      "agent_runs_finish_after_start",
    );
  });

  it("refuses steps whose data references aren't a list, and blank messages", async () => {
    const run = await db.agentRun.create({ data: { spaceId, trigger: "prompt", prompt: "x" } });
    await expectDbError(
      db.runStep.create({
        data: { agentRunId: run.id, sequence: 0, label: "x", dataRefs: { table: "entries" } },
      }),
      "run_steps_data_refs_array",
    );
    await expectDbError(
      db.message.create({ data: { spaceId, role: "user", content: " " } }),
      "messages_content_not_blank",
    );
  });
});
