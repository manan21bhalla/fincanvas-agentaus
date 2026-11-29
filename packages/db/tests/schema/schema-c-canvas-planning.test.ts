import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectDbError } from "../helpers/db-errors";
import { createTestDb } from "../helpers/test-db";

// Rules the database enforces for Schema C (canvas, charts, goals, tasks, automations, memory).
// Needs a real Postgres with the migrations applied; skipped when DATABASE_URL isn't set (CI).
// Each run creates its own test user and deletes it at the end, which removes everything else.
const url = process.env.DATABASE_URL;

const salesRecipe = {
  measure: "sum",
  of: "income",
  groupBy: "month",
  range: "this_year",
  compareWith: "previous_period",
  chart: "line",
};

describe.skipIf(!url)("Schema C rules in Postgres", () => {
  const db = createTestDb();
  let userId = "";
  let businessId = "";
  let overviewId = "";
  let boardId = "";

  beforeAll(async () => {
    const user = await db.user.create({
      data: { email: `schema-c-test-${randomUUID()}@example.invalid`, name: "Schema C Test" },
    });
    userId = user.id;
    const business = await db.space.create({ data: { ownerId: userId, name: "Catering" } });
    businessId = business.id;
    const overview = await db.space.create({
      data: { ownerId: userId, name: "Overview", template: "overview" },
    });
    overviewId = overview.id;
    await db.spaceLink.create({ data: { fromSpaceId: overviewId, toSpaceId: businessId } });
    const board = await db.board.create({ data: { spaceId: overviewId, name: "Money in" } });
    boardId = board.id;
  });

  afterAll(async () => {
    if (userId) await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  });

  it("puts a chart on a board from a recipe that reads several Spaces", async () => {
    const recipe = await db.chartRecipe.create({
      data: {
        spaceId: overviewId,
        title: "Income this year",
        spec: salesRecipe,
        reads: { create: [{ spaceId: overviewId }, { spaceId: businessId }] },
      },
      include: { reads: true },
    });
    expect(recipe.version).toBe(1);
    expect(recipe.reads.map((read) => read.spaceId).sort()).toEqual(
      [overviewId, businessId].sort(),
    );

    const card = await db.card.create({
      data: {
        boardId,
        type: "chart",
        gridX: 0,
        gridY: 0,
        gridW: 6,
        gridH: 4,
        chartRecipeId: recipe.id,
      },
    });
    expect(card.chartRecipeId).toBe(recipe.id);

    // Removing the recipe removes its card too.
    await db.chartRecipe.delete({ where: { id: recipe.id } });
    expect(await db.card.findUnique({ where: { id: card.id } })).toBeNull();
  });

  it("refuses a card that doesn't point at what its type shows, or has no size", async () => {
    await expectDbError(
      db.card.create({ data: { boardId, type: "chart", gridX: 0, gridY: 0, gridW: 4, gridH: 3 } }),
      "cards_target_matches_type",
    );
    await expectDbError(
      db.card.create({
        data: {
          boardId,
          type: "note",
          gridX: 0,
          gridY: 0,
          gridW: 0,
          gridH: 3,
          content: { text: "x" },
        },
      }),
      "cards_grid_position",
    );
    // Notes and task lists need no target.
    await db.card.create({
      data: {
        boardId,
        type: "note",
        gridX: 6,
        gridY: 0,
        gridW: 3,
        gridH: 2,
        content: { text: "Hi" },
      },
    });
  });

  it("keeps one snapshot per recipe and period, with the period the right way round", async () => {
    const recipe = await db.chartRecipe.create({
      data: { spaceId: businessId, title: "Monthly income", spec: salesRecipe },
    });
    const november = { periodStart: new Date("2026-11-01"), periodEnd: new Date("2026-11-30") };
    await db.chartSnapshot.create({
      data: { chartRecipeId: recipe.id, ...november, data: { totalCents: 1234500 } },
    });
    await expect(
      db.chartSnapshot.create({ data: { chartRecipeId: recipe.id, ...november, data: {} } }),
    ).rejects.toThrow();
    await expectDbError(
      db.chartSnapshot.create({
        data: {
          chartRecipeId: recipe.id,
          periodStart: new Date("2026-12-31"),
          periodEnd: new Date("2026-12-01"),
          data: {},
        },
      }),
      "chart_snapshots_period_order",
    );
    await expectDbError(
      db.chartRecipe.create({
        data: { spaceId: businessId, title: "Bad", spec: ["not", "an", "object"] },
      }),
      "chart_recipes_spec_object",
    );
  });

  it("saves savings goals with a deadline and budgets with a period and alert thresholds", async () => {
    const laptop = await db.goal.create({
      data: {
        spaceId: businessId,
        type: "savings",
        name: "New laptop",
        targetCents: 180000,
        deadline: new Date("2027-03-31"),
        startsOn: new Date("2026-09-01"),
      },
    });
    expect(laptop.status).toBe("active");
    expect(laptop.alertThresholds).toEqual([]);

    const groceries = await db.category.create({
      data: { spaceId: businessId, name: "Groceries", kind: "expense" },
    });
    const budget = await db.goal.create({
      data: {
        spaceId: businessId,
        type: "budget",
        name: "Groceries",
        targetCents: 60000,
        period: "month",
        startsOn: new Date("2026-11-01"),
        categoryIds: [groceries.id],
        alertThresholds: [80, 100],
      },
    });
    expect(budget.categoryIds).toEqual([groceries.id]);

    await db.card.create({
      data: { boardId, type: "goal", gridX: 0, gridY: 4, gridW: 3, gridH: 2, goalId: laptop.id },
    });
  });

  it("refuses goals with no target, no period or deadline, or a zero threshold", async () => {
    const base = { spaceId: businessId, type: "budget" as const, name: "x", startsOn: new Date() };
    await expectDbError(
      db.goal.create({ data: { ...base, targetCents: 0, period: "month" } }),
      "goals_target_positive",
    );
    await expectDbError(
      db.goal.create({ data: { ...base, targetCents: 100 } }),
      "goals_period_or_deadline",
    );
    await expectDbError(
      db.goal.create({
        data: { ...base, targetCents: 100, period: "week", alertThresholds: [0, 80] },
      }),
      "goals_thresholds_positive",
    );
  });

  it("saves tasks linked to documents, and refuses a blank title", async () => {
    const invoice = await db.document.create({
      data: { spaceId: businessId, type: "invoice", number: "INV-0042", status: "overdue" },
    });
    const task = await db.task.create({
      data: {
        spaceId: businessId,
        title: "Chase Café Rio about INV-0042",
        documentId: invoice.id,
        createdBy: "system",
        agentPrompt: "Send Café Rio a friendly reminder about INV-0042",
        dueOn: new Date("2026-12-01"),
      },
    });
    expect(task.status).toBe("open");
    await expectDbError(
      db.task.create({ data: { spaceId: businessId, title: "   ", createdBy: "user" } }),
      "tasks_title_not_blank",
    );
  });

  it("saves automations with a 5-field cron in a real time zone, and nothing else", async () => {
    const morning = await db.automation.create({
      data: {
        spaceId: businessId,
        name: "Morning card",
        kind: "prompt",
        cron: "0 8 * * *",
        timeZone: "Australia/Sydney",
        action: { prompt: "Summarise last week's earnings", deliver: "card" },
        createdBy: "system",
      },
    });
    expect(morning.enabled).toBe(true);
    expect(morning.approvedAt).toBeNull();

    const automation = {
      spaceId: businessId,
      name: "x",
      kind: "fixed" as const,
      action: { type: "remind_overdue", days: 7 },
      createdBy: "user" as const,
    };
    await expectDbError(
      db.automation.create({
        data: { ...automation, cron: "every monday", timeZone: "Australia/Sydney" },
      }),
      "automations_cron_fields",
    );
    await expectDbError(
      db.automation.create({
        data: { ...automation, cron: "0 8 * * 1", timeZone: "Mars/Olympus" },
      }),
      "not recognized",
    );
  });

  it("checks users' time zones too", async () => {
    await expectDbError(
      db.user.update({ where: { id: userId }, data: { timeZone: "Sydney" } }),
      "not recognized",
    );
    const perth = await db.user.update({
      where: { id: userId },
      data: { timeZone: "Australia/Perth" },
    });
    expect(perth.timeZone).toBe("Australia/Perth");
  });

  it("remembers facts per Space, and refuses an empty one", async () => {
    const fact = await db.memory.create({
      data: { spaceId: businessId, fact: "Clients pay weekly", kind: "fact", createdBy: "user" },
    });
    expect(fact.active).toBe(true);
    await expectDbError(
      db.memory.create({ data: { spaceId: businessId, fact: " ", kind: "rule", createdBy: "ai" } }),
      "memories_fact_length",
    );
  });
});
