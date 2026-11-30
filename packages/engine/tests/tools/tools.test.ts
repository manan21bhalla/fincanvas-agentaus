import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeToolCall, PHASE_2_TOOLS, type ToolContext } from "../../src/tools/index";
import { createTestDb } from "../helpers/test-db";

// Every Phase 2 tool against a real Postgres. Skipped when DATABASE_URL isn't set (CI).
// Makes its own users with random emails and deletes them afterwards (Spaces, entries and audit
// rows cascade), so it never touches the demo data.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("Phase 2 tools in Postgres", () => {
  const db = createTestDb();
  const tag = randomUUID().slice(0, 8);
  const ids: Record<string, string> = {};
  let owner: ToolContext;
  let stranger: ToolContext;

  const call = async (name: string, args: unknown, as: ToolContext = owner) =>
    executeToolCall(PHASE_2_TOOLS, as, { name, arguments: JSON.stringify(args) });

  /** A call that must succeed: returns its data and refs. */
  const ok = async (name: string, args: unknown, as: ToolContext = owner) => {
    const result = await call(name, args, as);
    if (!result.ok) throw new Error(`${name} failed: ${result.error}`);
    // What the AI reads is exactly the data, as JSON.
    expect(JSON.parse(result.content)).toEqual(result.data);
    // Tests read deep into results; a loose type keeps them short. The shapes are checked below.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return result as typeof result & { data: Record<string, any> };
  };
  /** A call that must fail: returns the message the AI reads. */
  const fails = async (name: string, args: unknown, as?: ToolContext) => {
    const result = await call(name, args, as);
    if (result.ok) throw new Error(`${name} should have failed`);
    return result.error;
  };

  const entry = (data: Record<string, unknown>) =>
    db.entry.create({
      data: { spaceId: ids.space!, description: "x", ...data } as never,
      select: { id: true },
    });

  beforeAll(async () => {
    const user = await db.user.create({
      data: { email: `tools-${tag}@test.invalid`, name: "Tess", timeZone: "Australia/Sydney" },
    });
    const other = await db.user.create({
      data: { email: `tools-stranger-${tag}@test.invalid`, name: "Stranger" },
    });
    ids.user = user.id;
    ids.other = other.id;

    const space = await db.space.create({
      data: {
        ownerId: user.id,
        name: "Bakery",
        categories: {
          create: [
            { name: "Sales", kind: "income" },
            { name: "Groceries", kind: "expense" },
            { name: "Flour", kind: "expense" },
            { name: "Old stuff", kind: "expense", deletedAt: new Date() },
          ],
        },
        contacts: { create: [{ name: "Café Rio", kind: "client" }] },
      },
      include: { categories: true, contacts: true },
    });
    const otherSpace = await db.space.create({ data: { ownerId: other.id, name: "Theirs" } });
    ids.space = space.id;
    ids.otherSpace = otherSpace.id;
    const cat = (name: string) => space.categories.find((c) => c.name === name)!.id;
    ids.sales = cat("Sales");
    ids.flour = cat("Flour");
    ids.rio = space.contacts[0]!.id;

    // November income: 450.00 + 1,200.50 + 99.99 - 50.00 (refund) = 1,700.49
    ids.nov1 = (
      await entry({
        type: "income",
        amountCents: 45000,
        occurredOn: new Date("2026-11-03"),
        categoryId: ids.sales,
        contactId: ids.rio,
        description: "Catering Café Rio",
      })
    ).id;
    ids.nov2 = (
      await entry({
        type: "income",
        amountCents: 120050,
        occurredOn: new Date("2026-11-24"),
        categoryId: ids.sales,
      })
    ).id;
    ids.nov3 = (
      await entry({ type: "income", amountCents: 9999, occurredOn: new Date("2026-11-30") })
    ).id;
    ids.refund = (
      await entry({
        type: "income",
        amountCents: -5000,
        occurredOn: new Date("2026-11-25"),
        categoryId: ids.sales,
      })
    ).id;
    // Not counted: deleted, wrong month, wrong type, another user's Space.
    await entry({
      type: "income",
      amountCents: 77700,
      occurredOn: new Date("2026-11-10"),
      deletedAt: new Date(),
    });
    await entry({ type: "income", amountCents: 31000, occurredOn: new Date("2026-10-31") });
    ids.flourBuy = (
      await entry({
        type: "expense",
        amountCents: 2200,
        gstCents: 200,
        occurredOn: new Date("2026-11-05"),
        categoryId: ids.flour,
      })
    ).id;
    ids.transfer = (
      await entry({ type: "transfer", amountCents: -10000, occurredOn: new Date("2026-11-06") })
    ).id;
    ids.theirs = (
      await db.entry.create({
        data: {
          spaceId: otherSpace.id,
          type: "income",
          amountCents: 100,
          occurredOn: new Date("2026-11-03"),
          description: "theirs",
        },
      })
    ).id;

    owner = { db, userId: user.id, spaceId: space.id, agentRunId: null };
    stranger = { db, userId: other.id, spaceId: space.id, agentRunId: null };
  }, 60_000);

  afterAll(async () => {
    await db.user.deleteMany({ where: { id: { in: [ids.user!, ids.other!] } } });
    await db.$disconnect();
  });

  describe("query_entries", () => {
    const november = { type: "income", from: "2026-11-01", to: "2026-11-30" };

    it("gives an exact total, with the ids of every entry behind it", async () => {
      const result = await ok("query_entries", november);
      expect(result.data).toMatchObject({ total: "$1,700.49", count: 4, type: "income" });
      // Without group_by, the AI is told not to add up the examples itself.
      expect(result.data.note).toContain("Never add up or compare the examples yourself");
      expect(new Set(result.refs)).toEqual(new Set([ids.nov1, ids.nov2, ids.nov3, ids.refund]));
      // Newest first, ready-formatted for the AI to quote.
      expect(result.data.examples[0]).toEqual({
        id: ids.nov3,
        date: "2026-11-30",
        type: "income",
        description: "x",
        amount: "$99.99",
        category: null,
        contact: null,
      });
    });

    it("filters by category, contact and description", async () => {
      const bySales = await ok("query_entries", { ...november, categories: ["sales"] });
      expect(bySales.data).toMatchObject({ total: "$1,600.50", count: 3 });
      const byRio = await ok("query_entries", { ...november, contact: "café rio" });
      expect(byRio.data).toMatchObject({ total: "$450.00", count: 1 });
      const bySearch = await ok("query_entries", { ...november, search: "CATERING" });
      expect(bySearch.refs).toEqual([ids.nov1]);
    });

    it("groups by category and by week", async () => {
      const byCategory = await ok("query_entries", { ...november, group_by: "category" });
      expect(byCategory.data).not.toHaveProperty("note");
      expect(byCategory.label).toBe("Pulling income for November 2026, by category");
      expect(byCategory.data.groups).toEqual([
        { name: "Sales", total: "$1,600.50", count: 3 },
        { name: "Uncategorised", total: "$99.99", count: 1 },
      ]);
      const byWeek = await ok("query_entries", { ...november, group_by: "week" });
      expect(byWeek.data.groups.map((g: { name: string }) => g.name)).toEqual([
        "Week of 2 Nov 2026",
        "Week of 23 Nov 2026",
        "Week of 30 Nov 2026",
      ]);
    });

    it("compares with an earlier period: our code works out the change, and both periods' entries are behind it", async () => {
      const result = await ok("query_entries", {
        ...november,
        compare_from: "2026-10-01",
        compare_to: "2026-10-31",
      });
      // November $1,700.49 against October's $310.00: +$1,390.49, which is +448.5% rounded to +449%.
      expect(result.data).toMatchObject({
        total: "$1,700.49",
        comparison: {
          from: "2026-10-01",
          to: "2026-10-31",
          total: "$310.00",
          count: 1,
          change: "+$1,390.49",
          change_percent: "+449%",
        },
      });
      expect(result.refs).toHaveLength(5);
      expect(result.summary).toBe("$1,700.49 vs $310.00 (+449%)");
      expect(result.label).toBe("Pulling income for November 2026 vs October 2026");

      // A drop is signed too, and a change from nothing has no percentage.
      const drop = await ok("query_entries", {
        ...november,
        from: "2026-10-01",
        to: "2026-10-31",
        compare_from: "2026-11-01",
        compare_to: "2026-11-30",
      });
      expect(drop.data.comparison).toMatchObject({ change: "-$1,390.49", change_percent: "-82%" });
      const fromNothing = await ok("query_entries", {
        ...november,
        compare_from: "2020-01-01",
        compare_to: "2020-01-31",
      });
      expect(fromNothing.data.comparison).toMatchObject({
        total: "$0.00",
        change: "+$1,700.49",
        change_percent: null,
      });
    });

    it("needs both ends of a comparison period", async () => {
      expect(await fails("query_entries", { ...november, compare_from: "2026-10-01" })).toContain(
        "compare_to",
      );
    });

    it("says which categories exist when given an unknown one", async () => {
      const error = await fails("query_entries", { ...november, categories: ["Food"] });
      expect(error).toBe('Unknown category "Food". Available: Flour, Groceries, Sales.');
    });

    it("gives an empty result, not an error, when nothing matches", async () => {
      const result = await ok("query_entries", {
        ...november,
        from: "2020-01-01",
        to: "2020-01-31",
      });
      expect(result.data).toMatchObject({ total: "$0.00", count: 0, examples: [] });
      expect(result.refs).toEqual([]);
    });
  });

  describe("permissions", () => {
    it("won't run any tool on someone else's Space, and changes nothing", async () => {
      for (const [name, args] of [
        ["query_entries", { type: "income", from: "2026-11-01", to: "2026-11-30" }],
        ["list_categories", {}],
        [
          "add_entries",
          {
            entries: [
              { type: "income", amount: "1.00", date: "2026-11-01", description: "sneaky" },
            ],
          },
        ],
        ["delete_entry", { entry_id: ids.nov1 }],
      ] as const) {
        expect(await fails(name, args, stranger)).toBe("This Space can't be found.");
      }
      expect(await db.entry.count({ where: { description: "sneaky" } })).toBe(0);
      expect(await db.entry.findUnique({ where: { id: ids.nov1 } })).toMatchObject({
        deletedAt: null,
      });
    });

    it("can't reach an entry in another Space by its id", async () => {
      const error = await fails("delete_entry", { entry_id: ids.theirs });
      expect(error).toContain("No entry with id");
      expect(await db.entry.findUnique({ where: { id: ids.theirs } })).toMatchObject({
        deletedAt: null,
      });
    });
  });

  describe("add_entries", () => {
    it('saves "I spent $45 on groceries" as a $45.00 expense, and audits it', async () => {
      const result = await ok("add_entries", {
        entries: [
          {
            type: "expense",
            amount: "45",
            date: "2026-11-29",
            description: "Groceries",
            category: "groceries",
          },
        ],
      });
      expect(result.data.saved).toBe(1);
      expect(result.data.entries[0]).toMatchObject({
        amount: "$45.00",
        category: "Groceries",
        date: "2026-11-29",
      });

      const saved = await db.entry.findUniqueOrThrow({ where: { id: result.refs[0]! } });
      expect(saved).toMatchObject({
        amountCents: 4500,
        gstCents: 0,
        source: "ai",
        currency: "AUD",
        spaceId: ids.space,
      });
      const audit = await db.auditLog.findFirstOrThrow({ where: { rowId: saved.id } });
      expect(audit).toMatchObject({
        action: "create",
        actorType: "ai",
        actorUserId: ids.user,
        before: null,
      });
      expect(audit.after).toMatchObject({ amount_cents: 4500, occurred_on: "2026-11-29" });
    });

    it("works out the GST itself: one-eleventh of a GST-inclusive amount", async () => {
      const result = await ok("add_entries", {
        entries: [
          {
            type: "income",
            amount: "$1,100.00",
            date: "2026-11-28",
            description: "Catering",
            includes_gst: true,
            contact: "Café Rio",
          },
        ],
      });
      const saved = await db.entry.findUniqueOrThrow({ where: { id: result.refs[0]! } });
      expect(saved).toMatchObject({ amountCents: 110000, gstCents: 10000, contactId: ids.rio });
      expect(result.data.entries[0]).toMatchObject({
        gst_included: "$100.00",
        contact: "Café Rio",
      });
    });

    it("saves nothing if any entry is wrong, and says which one", async () => {
      const before = await db.entry.count({ where: { spaceId: ids.space } });
      const error = await fails("add_entries", {
        entries: [
          { type: "expense", amount: "10.00", date: "2026-11-29", description: "fine" },
          {
            type: "expense",
            amount: "12.00",
            date: "2026-11-29",
            description: "bad",
            category: "Sales",
          },
        ],
      });
      expect(error).toBe(
        'Entry 2: Unknown expense category "Sales". Available: Flour, Groceries. Use one of these, or create_category if the user wants a new one. Nothing was saved.',
      );
      expect(await db.entry.count({ where: { spaceId: ids.space } })).toBe(before);
    });

    it("says which contacts exist when given an unknown one", async () => {
      const error = await fails("add_entries", {
        entries: [
          { type: "income", amount: "5", date: "2026-11-29", description: "x", contact: "Bob" },
        ],
      });
      expect(error).toContain('Unknown contact "Bob". Known contacts: Café Rio.');
    });
  });

  describe("update_entry", () => {
    it("changes only the fields given, keeps GST in step with the amount, and audits before and after", async () => {
      const result = await ok("update_entry", { entry_id: ids.flourBuy, amount: "33.00" });
      expect(result.data.updated).toMatchObject({
        amount: "$33.00",
        gst_included: "$3.00",
        category: "Flour",
      });
      expect(result.refs).toEqual([ids.flourBuy]);

      const audit = await db.auditLog.findFirstOrThrow({
        where: { rowId: ids.flourBuy, action: "update" },
      });
      expect(audit.before).toMatchObject({ amount_cents: 2200, gst_cents: 200 });
      expect(audit.after).toMatchObject({ amount_cents: 3300, gst_cents: 300, description: "x" });
    });

    it("clears a category with null, and refuses a category of the wrong kind", async () => {
      await ok("update_entry", { entry_id: ids.flourBuy, category: null });
      expect(await db.entry.findUniqueOrThrow({ where: { id: ids.flourBuy } })).toMatchObject({
        categoryId: null,
      });
      expect(await fails("update_entry", { entry_id: ids.flourBuy, category: "Sales" })).toContain(
        'Unknown expense category "Sales"',
      );
    });

    it("asks for a new category when the type changes", async () => {
      const error = await fails("update_entry", { entry_id: ids.nov2, type: "expense" });
      expect(error).toContain('"Sales" is an income category');
    });

    it("won't touch half of a transfer", async () => {
      expect(await fails("update_entry", { entry_id: ids.transfer, amount: "1.00" })).toContain(
        "Transfers",
      );
    });
  });

  describe("delete_entry", () => {
    it("needs approval: with a run it's held as a pending action, and nothing is deleted", async () => {
      const run = await db.agentRun.create({
        data: { spaceId: ids.space!, userId: ids.user!, trigger: "prompt", prompt: "delete it" },
      });
      const result = await call(
        "delete_entry",
        { entry_id: ids.nov2 },
        { ...owner, agentRunId: run.id },
      );
      expect(result).toMatchObject({
        ok: true,
        label: "Asking you to approve: Delete Sales, x, $1,200.50 on 24 Nov 2026",
        pendingAction: {
          toolName: "delete_entry",
          title: "Delete Sales, x, $1,200.50 on 24 Nov 2026",
        },
      });
      expect(JSON.parse(result.content)).toMatchObject({ status: "waiting_for_approval" });
      expect(await db.entry.findUniqueOrThrow({ where: { id: ids.nov2 } })).toMatchObject({
        deletedAt: null,
      });
      const action = await db.pendingAction.findFirstOrThrow({ where: { agentRunId: run.id } });
      expect(action).toMatchObject({
        status: "pending",
        toolName: "delete_entry",
        input: { entry_id: ids.nov2 },
      });
    });

    it("never asks the user to approve a mistake: an unknown entry goes back to the AI", async () => {
      const error = await fails("delete_entry", {
        entry_id: "01a2275a-5f5a-732b-945b-78cddcbd0002",
      });
      expect(error).toContain("No entry with id");
      expect(await db.pendingAction.count({ where: { spaceId: ids.space } })).toBe(1);
    });

    it("once approved, soft-deletes, so totals drop but the row and its history stay", async () => {
      const approved = { ...owner, approved: true };
      // Only the 30th: earlier tests add other November entries.
      const lastDay = { type: "income", from: "2026-11-30", to: "2026-11-30" };
      expect((await ok("query_entries", lastDay)).data.total).toBe("$99.99");
      const result = await ok("delete_entry", { entry_id: ids.nov3 }, approved);
      expect(result.data.deleted).toMatchObject({ amount: "$99.99" });

      const row = await db.entry.findUniqueOrThrow({ where: { id: ids.nov3 } });
      expect(row.deletedAt).not.toBeNull();
      expect((await ok("query_entries", lastDay)).data).toMatchObject({ total: "$0.00", count: 0 });
      const audit = await db.auditLog.findFirstOrThrow({
        where: { rowId: ids.nov3, action: "delete" },
      });
      expect(audit).toMatchObject({ after: null });

      expect(await fails("delete_entry", { entry_id: ids.nov3 }, approved)).toContain(
        "No entry with id",
      );
    });
  });

  describe("categories", () => {
    it("lists active categories with their entry counts", async () => {
      const result = await ok("list_categories", { kind: "income" });
      expect(result.data.categories).toEqual([{ name: "Sales", kind: "income", entries: 3 }]);
      const all = await ok("list_categories", {});
      expect(all.data.categories.map((c: { name: string }) => c.name)).not.toContain("Old stuff");
    });

    it("creates a new category, and does nothing for one that exists", async () => {
      const created = await ok("create_category", { name: "Packaging", kind: "expense" });
      expect(created.data).toMatchObject({ created: true, category: { name: "Packaging" } });
      const again = await ok("create_category", { name: "  packaging ", kind: "expense" });
      expect(again.data).toMatchObject({ created: false, category: { name: "Packaging" } });
      expect(
        await db.category.count({
          where: { spaceId: ids.space, name: { equals: "packaging", mode: "insensitive" } },
        }),
      ).toBe(1);
    });

    it("brings back a deleted category instead of making a second one", async () => {
      const result = await ok("create_category", { name: "Old stuff", kind: "expense" });
      expect(result.data).toMatchObject({ created: true, note: "Restored." });
      expect(await db.category.count({ where: { spaceId: ids.space, name: "Old stuff" } })).toBe(1);
      const audit = await db.auditLog.findFirstOrThrow({
        where: { spaceId: ids.space, tableName: "categories", action: "restore" },
      });
      expect(audit.actorType).toBe("ai");
    });
  });
});
