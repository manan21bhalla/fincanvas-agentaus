import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideAction } from "../../src/approvals";
import { executeToolCall, PHASE_2_TOOLS, type ToolContext } from "../../src/tools/index";
import { createTestDb } from "../helpers/test-db";

// Step 4.3b: changing a Space's categories by chat. Real Postgres; skipped without DATABASE_URL.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("rename_category and remove_category (4.3b)", () => {
  const db = createTestDb();
  const tag = randomUUID().slice(0, 8);
  const ids: Record<string, string> = {};
  let owner: ToolContext;

  const call = (name: string, args: unknown, as: ToolContext = owner) =>
    executeToolCall(PHASE_2_TOOLS, as, { name, arguments: JSON.stringify(args) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ok = async (name: string, args: unknown, as: ToolContext = owner): Promise<any> => {
    const result = await call(name, args, as);
    if (!result.ok) throw new Error(`${name} failed: ${result.error}`);
    return result;
  };
  const fails = async (name: string, args: unknown, as: ToolContext = owner) => {
    const result = await call(name, args, as);
    if (result.ok) throw new Error(`${name} should have failed`);
    return result.error;
  };
  const category = (name: string) =>
    db.category.findFirstOrThrow({ where: { spaceId: ids.space!, name } });

  beforeAll(async () => {
    const user = await db.user.create({
      data: { email: `cats-${tag}@test.invalid`, name: "Sam", timeZone: "Australia/Sydney" },
    });
    ids.user = user.id;
    const space = await db.space.create({
      data: {
        ownerId: user.id,
        name: "Café",
        template: "small-business",
        categories: {
          create: [
            { name: "Sales", kind: "income" },
            { name: "Stock", kind: "expense" },
            { name: "Rent", kind: "expense" },
            { name: "Wages", kind: "expense" },
            { name: "Fees", kind: "expense" },
            // The same name as income and as expense.
            { name: "Fees", kind: "income" },
            { name: "Old", kind: "expense", deletedAt: new Date() },
          ],
        },
      },
      include: { categories: true },
    });
    ids.space = space.id;
    const id = (name: string, kind = "expense") =>
      space.categories.find((c) => c.name === name && c.kind === kind)!.id;
    const day = new Date("2026-11-10T00:00:00Z");
    await db.entry.createMany({
      data: [
        {
          spaceId: space.id,
          type: "expense",
          amountCents: 30_000,
          occurredOn: day,
          description: "Coffee beans",
          categoryId: id("Stock"),
        },
        {
          spaceId: space.id,
          type: "expense",
          amountCents: 50_000,
          occurredOn: day,
          description: "Payroll",
          categoryId: id("Wages"),
        },
        {
          spaceId: space.id,
          type: "expense",
          amountCents: 50_000,
          occurredOn: day,
          description: "Payroll",
          categoryId: id("Wages"),
        },
      ],
    });
    // Two charts: one on Stock and Rent, one on income (not touched by an expense rename).
    await db.chartRecipe.createMany({
      data: [
        {
          spaceId: space.id,
          title: "Stock and rent",
          spec: {
            title: "Stock and rent",
            measure: "spending",
            range: "this_month",
            chart: "number",
            categories: ["Stock", "Rent"],
          },
        },
        {
          spaceId: space.id,
          title: "Sales",
          spec: {
            title: "Sales",
            measure: "income",
            range: "this_month",
            chart: "number",
            categories: ["Sales"],
          },
        },
      ],
    });
    owner = { db, userId: user.id, spaceId: space.id, agentRunId: null };
  });

  afterAll(async () => {
    await db.space.deleteMany({ where: { ownerId: ids.user! } });
    await db.user.deleteMany({ where: { id: ids.user! } });
    await db.$disconnect();
  });

  describe("rename_category", () => {
    it("renames it, keeps its entries, follows the charts, and records the change", async () => {
      const before = await category("Stock");
      const result = await ok("rename_category", { name: "stock", new_name: "Materials" });
      expect(result.label).toBe("Renaming stock to Materials");
      expect(result.data).toEqual({
        from: "Stock",
        to: "Materials",
        kind: "expense",
        charts_updated: 1,
      });

      const after = await category("Materials");
      expect(after.id).toBe(before.id);
      // Its entries are still under it.
      const totals = await ok("query_entries", {
        type: "expense",
        from: "2026-11-01",
        to: "2026-11-30",
        categories: ["Materials"],
      });
      expect(totals.data.total).toBe("$300.00");

      const recipes = await db.chartRecipe.findMany({
        where: { spaceId: ids.space! },
        orderBy: { title: "asc" },
      });
      expect(recipes.map((r) => (r.spec as { categories: string[] }).categories)).toEqual([
        ["Sales"],
        ["Materials", "Rent"],
      ]);

      const audit = await db.auditLog.findFirstOrThrow({
        where: { rowId: before.id, action: "update" },
      });
      expect(audit).toMatchObject({
        actorType: "ai",
        before: { name: "Stock" },
        after: { name: "Materials" },
      });
    });

    it("can change just the capitals", async () => {
      expect((await ok("rename_category", { name: "rent", new_name: "RENT" })).data.to).toBe(
        "RENT",
      );
      await ok("rename_category", { name: "RENT", new_name: "Rent" });
    });

    it("won't take a name another category has, live or removed", async () => {
      expect(await fails("rename_category", { name: "Rent", new_name: "wages" })).toBe(
        `There's already a category called "Wages". Pick another name.`,
      );
      expect(await fails("rename_category", { name: "Rent", new_name: "Old" })).toBe(
        `A removed category is already called "Old". Add it back with create_category, or pick another name.`,
      );
    });

    it("says which categories exist, and asks which kind when a name is both", async () => {
      expect(await fails("rename_category", { name: "Snacks", new_name: "Treats" })).toBe(
        'No category called "Snacks". Categories: Fees, Sales, Materials, Rent, Wages.',
      );
      expect(await fails("rename_category", { name: "Fees", new_name: "Charges" })).toBe(
        '"Fees" is both an income and an expense category: say which with kind.',
      );
      const result = await ok("rename_category", {
        name: "Fees",
        new_name: "Bank fees",
        kind: "expense",
      });
      expect(result.data).toMatchObject({ from: "Fees", to: "Bank fees", kind: "expense" });
    });
  });

  describe("remove_category", () => {
    it("asks first, saying what it affects, and changes nothing until approved", async () => {
      const run = await db.agentRun.create({
        data: {
          spaceId: ids.space!,
          userId: ids.user!,
          trigger: "prompt",
          prompt: "I don't need Wages",
        },
      });
      const result = await call(
        "remove_category",
        { name: "wages" },
        { ...owner, agentRunId: run.id },
      );
      expect(result).toMatchObject({
        ok: true,
        pendingAction: {
          toolName: "remove_category",
          title: "Remove the Wages category? 2 entries keep it; it won't be offered for new ones.",
        },
      });
      expect((await category("Wages")).deletedAt).toBeNull();

      // The user says yes.
      const action = await db.pendingAction.findFirstOrThrow({ where: { agentRunId: run.id } });
      const decided = await decideAction({
        db,
        userId: ids.user!,
        actionId: action.id,
        decision: "approve",
      });
      expect(decided.status).toBe("approved");

      const wages = await category("Wages");
      expect(wages.deletedAt).not.toBeNull();
      // Its entries keep it.
      expect(await db.entry.count({ where: { categoryId: wages.id, deletedAt: null } })).toBe(2);
      // It's no longer offered.
      const list = await ok("list_categories", { kind: "expense" });
      expect(list.data.categories.map((c: { name: string }) => c.name)).not.toContain("Wages");
      const audit = await db.auditLog.findFirstOrThrow({
        where: { rowId: wages.id, action: "delete" },
      });
      expect(audit).toMatchObject({ before: { name: "Wages" }, after: null });
    });

    it("never asks about a category that isn't there", async () => {
      expect(await fails("remove_category", { name: "Unicorns" })).toContain(
        'No category called "Unicorns"',
      );
    });

    it("can be undone by adding it again, with its entries", async () => {
      const result = await ok("create_category", { name: "Wages", kind: "expense" });
      expect(result.data).toMatchObject({ created: true, note: "Restored." });
      const wages = await category("Wages");
      expect(wages.deletedAt).toBeNull();
      expect(await db.entry.count({ where: { categoryId: wages.id } })).toBe(2);
    });

    it("says when a category has no entries", async () => {
      const run = await db.agentRun.create({
        data: { spaceId: ids.space!, userId: ids.user!, trigger: "prompt", prompt: "remove rent" },
      });
      const result = await call(
        "remove_category",
        { name: "Rent" },
        { ...owner, agentRunId: run.id },
      );
      expect(result.ok && result.pendingAction?.title).toBe(
        "Remove the Rent category? It has no entries; it won't be offered for new ones.",
      );
    });
  });
});
