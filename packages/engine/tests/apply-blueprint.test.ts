import { randomUUID } from "node:crypto";
import { TEMPLATES, type SpaceBlueprintInput } from "@fincanvas/shared";
import { afterAll, describe, expect, it } from "vitest";
import {
  addMonths,
  applyBlueprint,
  BlueprintError,
  SpaceNameTakenError,
} from "../src/apply-blueprint";
import { createTestDb } from "./helpers/test-db";

describe("addMonths", () => {
  it("keeps the day, or uses the month's last day when it's shorter", () => {
    expect(addMonths("2026-11-30", 1)).toBe("2026-12-30");
    expect(addMonths("2026-11-30", 3)).toBe("2027-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-11-15", 14)).toBe("2028-01-15");
  });
});

// Real Postgres; skipped when DATABASE_URL isn't set (CI). Each test makes its own user.
const url = process.env.DATABASE_URL;

/** 13:30 UTC on 29 Nov is already 30 Nov in Sydney. */
const NOW = new Date("2026-11-29T13:30:00Z");

const business: SpaceBlueprintInput = {
  space: {
    name: "Bella's Grooming",
    description: "Mobile dog grooming",
    template: "small-business",
    business_name: "Bella's Grooming",
    gst_registered: true,
  },
  categories: { income: ["Grooming"], expense: ["Supplies", "Fuel"] },
  boards: [
    {
      name: "Overview",
      cards: [
        {
          type: "number",
          x: 0,
          y: 0,
          w: 6,
          h: 2,
          recipe: {
            title: "Income this month",
            measure: "income",
            range: "this_month",
            chart: "number",
          },
        },
        { type: "goal", x: 6, y: 0, w: 6, h: 2, goal: "Supplies budget" },
        {
          type: "chart",
          x: 0,
          y: 2,
          w: 12,
          h: 4,
          recipe: {
            title: "Spending by category",
            measure: "spending",
            range: "this_month",
            group_by: "category",
            chart: "donut",
            categories: ["supplies", "Fuel"],
          },
        },
        { type: "note", x: 0, y: 6, w: 6, h: 2, text: "Vans serviced every 6 months" },
        { type: "task_list", x: 6, y: 6, w: 6, h: 2, title: "To do" },
      ],
    },
  ],
  folders: [{ name: "Invoices", children: [{ name: "2026" }, { name: "2027" }] }],
  goals: [
    {
      type: "budget",
      name: "Supplies budget",
      target: "400.00",
      period: "month",
      categories: ["Supplies"],
      alerts: [80, 100],
    },
    { type: "savings", name: "New van", target: "15,000", deadline_in_months: 3 },
  ],
  suggested_tasks: [
    { title: "Add your ABN", due_in_days: 0 },
    { title: "Upload last month's receipts" },
  ],
  suggested_automations: [
    {
      name: "Chase overdue invoices",
      schedule: { frequency: "weekly", day_of_week: "monday", time: "09:00" },
      action: { kind: "fixed", job: "remind_overdue_clients" },
    },
  ],
  memories: [{ fact: "Clients pay on the day", kind: "fact" }],
};

describe.skipIf(!url)("applyBlueprint in Postgres", () => {
  const db = createTestDb();
  const tag = randomUUID().slice(0, 8);
  const userIds: string[] = [];

  async function newUser(name = "Bella") {
    const user = await db.user.create({
      data: {
        email: `${name.toLowerCase()}-${tag}-${userIds.length}@test.invalid`,
        name,
        timeZone: "Australia/Sydney",
      },
    });
    userIds.push(user.id);
    return user.id;
  }

  afterAll(async () => {
    // Audit rows can't be deleted or edited one by one; deleting the Spaces removes them.
    await db.space.deleteMany({ where: { ownerId: { in: userIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  });

  it("creates the Space and everything in it, joined up", async () => {
    const userId = await newUser();
    const result = await applyBlueprint({ db, userId, blueprint: business, now: NOW });

    expect(result.created).toEqual({
      categories: 3,
      boards: 1,
      cards: 5,
      charts: 2,
      folders: 3,
      goals: 2,
      tasks: 2,
      memories: 1,
      linksOut: 0,
      addedToOverviews: 0,
    });

    const space = await db.space.findUniqueOrThrow({
      where: { id: result.spaceId },
      include: {
        categories: true,
        boards: { include: { cards: { include: { chartRecipe: { include: { reads: true } } } } } },
        folders: true,
        goals: true,
        tasks: true,
        memories: true,
      },
    });
    expect(space).toMatchObject({
      ownerId: userId,
      name: "Bella's Grooming",
      template: "small-business",
      businessName: "Bella's Grooming",
      gstRegistered: true,
    });
    // Automations are kept as suggestions, not created.
    expect(space.settings).toEqual({
      suggestedAutomations: [business.suggested_automations![0]],
    });
    expect(await db.automation.count({ where: { spaceId: space.id } })).toBe(0);

    // Cards point at the right things.
    const cards = space.boards[0]!.cards.sort((a, b) => a.gridY - b.gridY || a.gridX - b.gridX);
    const [number, goalCard, donut, note, tasks] = cards;
    expect(number!.chartRecipe!.spec).toMatchObject({
      title: "Income this month",
      chart: "number",
    });
    expect(number!.chartRecipe!.reads.map((r) => r.spaceId)).toEqual([space.id]);
    expect(donut!.chartRecipe!.spec).toMatchObject({ categories: ["supplies", "Fuel"] });
    const budget = space.goals.find((g) => g.name === "Supplies budget")!;
    expect(goalCard!.goalId).toBe(budget.id);
    expect(note!.content).toEqual({ text: "Vans serviced every 6 months" });
    expect(tasks!.content).toEqual({ title: "To do" });

    // Goals: cents, category ids, dates in the user's time zone (30 Nov in Sydney).
    const supplies = space.categories.find((c) => c.name === "Supplies")!;
    expect(budget).toMatchObject({
      targetCents: 40_000,
      period: "month",
      categoryIds: [supplies.id],
      alertThresholds: [80, 100],
    });
    expect(budget.startsOn.toISOString().slice(0, 10)).toBe("2026-11-30");
    const van = space.goals.find((g) => g.name === "New van")!;
    expect(van.targetCents).toBe(1_500_000);
    expect(van.deadline!.toISOString().slice(0, 10)).toBe("2027-02-28");

    // Folders: Invoices › 2026, 2027.
    const invoices = space.folders.find((f) => f.name === "Invoices")!;
    expect(
      space.folders
        .filter((f) => f.parentId === invoices.id)
        .map((f) => f.name)
        .sort(),
    ).toEqual(["2026", "2027"]);

    // Tasks are open, made by the system; due today when due_in_days is 0.
    const abn = space.tasks.find((t) => t.title === "Add your ABN")!;
    expect(abn).toMatchObject({ status: "open", createdBy: "system" });
    expect(abn.dueOn!.toISOString().slice(0, 10)).toBe("2026-11-30");
    expect(space.memories).toMatchObject([
      { fact: "Clients pay on the day", kind: "fact", active: true },
    ]);

    // One audit row says who created it.
    const audit = await db.auditLog.findMany({ where: { spaceId: space.id } });
    expect(audit).toMatchObject([
      { tableName: "spaces", action: "create", actorType: "user", actorUserId: userId },
    ]);
  });

  it("creates a blank Space with nothing else", async () => {
    const userId = await newUser();
    const result = await applyBlueprint({
      db,
      userId,
      blueprint: { space: { name: "Holiday fund" } },
    });
    expect(result.created).toMatchObject({ categories: 0, boards: 0, goals: 0, tasks: 0 });
    expect(await db.space.count({ where: { ownerId: userId } })).toBe(1);
  });

  it("refuses a bad blueprint before writing anything", async () => {
    const userId = await newUser();
    const bad = structuredClone(business);
    bad.goals![0]!.categories = ["Snacks"];
    const error = await applyBlueprint({ db, userId, blueprint: bad }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BlueprintError);
    expect((error as BlueprintError).problems).toEqual([
      'goals.0.categories: No expense category called "Snacks"',
    ]);
    expect(await db.space.count({ where: { ownerId: userId } })).toBe(0);
  });

  it("refuses a name the user already has, ignoring capitals", async () => {
    const userId = await newUser();
    await applyBlueprint({ db, userId, blueprint: { space: { name: "Personal" } } });
    await expect(
      applyBlueprint({ db, userId, blueprint: { space: { name: "  personal " } } }),
    ).rejects.toBeInstanceOf(SpaceNameTakenError);
    // Another user may use the same name.
    const other = await newUser("Other");
    await expect(
      applyBlueprint({ db, userId: other, blueprint: { space: { name: "Personal" } } }),
    ).resolves.toBeDefined();
  });

  it("leaves nothing behind when something fails part-way", async () => {
    const userId = await newUser();
    // A failure the schema can't see: the amount is a valid number of cents, but too big for
    // Postgres' int column, so creating the second goal fails after the Space already exists.
    const huge = structuredClone(business);
    huge.space.name = "Huge";
    huge.goals![1]!.target = "99,999,999,999.00";
    await expect(applyBlueprint({ db, userId, blueprint: huge, now: NOW })).rejects.toThrow();
    expect(await db.space.count({ where: { ownerId: userId } })).toBe(0);
    expect(await db.category.count({ where: { space: { ownerId: userId } } })).toBe(0);
  });

  it("links an Overview to the user's own Spaces, and new Spaces into existing Overviews", async () => {
    const userId = await newUser();
    const stranger = await newUser("Stranger");
    const job = await applyBlueprint({ db, userId, blueprint: { space: { name: "Job" } } });
    const deleted = await applyBlueprint({ db, userId, blueprint: { space: { name: "Old" } } });
    await db.space.update({ where: { id: deleted.spaceId }, data: { deletedAt: new Date() } });
    await applyBlueprint({ db, userId: stranger, blueprint: { space: { name: "Theirs" } } });

    const overview = await applyBlueprint({
      db,
      userId,
      blueprint: {
        space: { name: "Overview", template: "overview" },
        links: "all_my_spaces",
        boards: [
          {
            name: "Everything",
            cards: [
              {
                type: "chart",
                x: 0,
                y: 0,
                w: 6,
                h: 4,
                recipe: {
                  title: "Income by source",
                  measure: "income",
                  range: "this_year",
                  group_by: "space",
                  chart: "donut",
                  read: "linked_spaces",
                },
              },
            ],
          },
        ],
      },
    });
    // Only the user's own, non-deleted Spaces.
    expect(overview.created.linksOut).toBe(1);
    const links = await db.spaceLink.findMany({ where: { fromSpaceId: overview.spaceId } });
    expect(links.map((l) => l.toSpaceId)).toEqual([job.spaceId]);
    // The linked chart reads the linked Spaces, not the Overview itself.
    const recipe = await db.chartRecipe.findFirstOrThrow({
      where: { spaceId: overview.spaceId },
      include: { reads: true },
    });
    expect(recipe.reads.map((r) => r.spaceId)).toEqual([job.spaceId]);

    // A Space made later joins the Overview automatically.
    const side = await applyBlueprint({
      db,
      userId,
      blueprint: { space: { name: "Side hustle" } },
    });
    expect(side.created.addedToOverviews).toBe(1);
    const after = await db.spaceLink.findMany({ where: { fromSpaceId: overview.spaceId } });
    expect(after.map((l) => l.toSpaceId).sort()).toEqual([job.spaceId, side.spaceId].sort());
  });

  it("creates every template, as it is and with every answer filled in (4.3)", async () => {
    const userId = await newUser("Templates");
    for (const template of TEMPLATES) {
      const plain = await applyBlueprint({
        db,
        userId,
        blueprint: template.build({ name: `${template.title} plain` }),
        now: NOW,
      });
      expect(plain.created.boards, template.slug).toBe(1);
      const full = await applyBlueprint({
        db,
        userId,
        blueprint: template.build({
          name: `${template.title} full`,
          ...(template.target ? { target: template.target.example } : {}),
          ...(template.asksGst ? { gstRegistered: true } : {}),
        }),
        now: NOW,
      });
      expect(full.created.goals, template.slug).toBe(template.target ? 1 : 0);
    }
    // 20 Spaces, and the two Overviews read every other Space the user had when made.
    expect(await db.space.count({ where: { ownerId: userId } })).toBe(20);
  });
});
