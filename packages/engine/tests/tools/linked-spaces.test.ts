import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getStepDetail } from "../../src/runs";
import { executeToolCall, PHASE_2_TOOLS, type ToolContext } from "../../src/tools/index";
import { createTestDb } from "../helpers/test-db";

// Step 4.7: reading linked Spaces, against real Postgres. Skipped without DATABASE_URL (CI).
// Maya-like data: a business, a personal Space, an Overview that links both, plus two links
// that must never be followed: one to a deleted Space, one to another user's Space.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("reading linked Spaces (4.7)", () => {
  const db = createTestDb();
  const tag = randomUUID().slice(0, 8);
  const ids: Record<string, string> = {};
  let overview: ToolContext;
  let kitchen: ToolContext;

  const call = (as: ToolContext, args: unknown) =>
    executeToolCall(PHASE_2_TOOLS, as, { name: "query_entries", arguments: JSON.stringify(args) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ok = async (as: ToolContext, args: unknown): Promise<any> => {
    const result = await call(as, args);
    if (!result.ok) throw new Error(result.error);
    return result;
  };
  const fails = async (as: ToolContext, args: unknown) => {
    const result = await call(as, args);
    if (result.ok) throw new Error("should have failed");
    return result.error;
  };
  const NOV = { from: "2026-11-01", to: "2026-11-30" };

  beforeAll(async () => {
    const user = await db.user.create({
      data: { email: `linked-${tag}@test.invalid`, name: "Maya", timeZone: "Australia/Sydney" },
    });
    const stranger = await db.user.create({
      data: { email: `linked-stranger-${tag}@test.invalid`, name: "Stranger" },
    });
    ids.user = user.id;
    ids.stranger = stranger.id;

    const space = (ownerId: string, name: string, extra: Record<string, unknown> = {}) =>
      db.space.create({ data: { ownerId, name, ...extra }, select: { id: true } });
    const k = await space(user.id, "Maya's Kitchen", {
      categories: {
        create: [
          { name: "Catering", kind: "income" },
          { name: "Ingredients", kind: "expense" },
          { name: "Fees", kind: "expense" },
        ],
      },
      contacts: { create: [{ name: "Café Rio", kind: "client" }] },
    });
    const p = await space(user.id, "Personal", {
      categories: {
        create: [
          { name: "Groceries", kind: "expense" },
          { name: "Fees", kind: "expense" },
        ],
      },
    });
    const o = await space(user.id, "Overview", { template: "overview" });
    const old = await space(user.id, "Old", { deletedAt: new Date() });
    const theirs = await space(stranger.id, "Theirs");
    Object.assign(ids, { k: k.id, p: p.id, o: o.id, old: old.id, theirs: theirs.id });

    await db.spaceLink.createMany({
      data: [
        { fromSpaceId: o.id, toSpaceId: k.id },
        { fromSpaceId: o.id, toSpaceId: p.id },
        { fromSpaceId: o.id, toSpaceId: old.id },
        // A link that should never exist; even if it did, it must never be followed.
        { fromSpaceId: o.id, toSpaceId: theirs.id },
      ],
    });

    const cat = async (spaceId: string, name: string) =>
      (await db.category.findFirstOrThrow({ where: { spaceId, name } })).id;
    const rio = (await db.contact.findFirstOrThrow({ where: { spaceId: k.id } })).id;
    const day = new Date("2026-11-10T00:00:00Z");
    const entry = (spaceId: string, type: string, cents: number, extra = {}) => ({
      spaceId,
      type,
      amountCents: cents,
      occurredOn: day,
      description: "x",
      ...extra,
    });
    await db.entry.createMany({
      data: [
        entry(k.id, "income", 100_000, { categoryId: await cat(k.id, "Catering"), contactId: rio }),
        entry(k.id, "income", 50_000, { categoryId: await cat(k.id, "Catering") }),
        entry(k.id, "expense", 20_000, { categoryId: await cat(k.id, "Ingredients") }),
        entry(k.id, "expense", 1_000, { categoryId: await cat(k.id, "Fees") }),
        entry(p.id, "expense", 30_000, { categoryId: await cat(p.id, "Groceries") }),
        entry(p.id, "expense", 500, { categoryId: await cat(p.id, "Fees") }),
        // The monthly pay from the business: out of one Space, into the other.
        entry(k.id, "transfer", -40_000),
        entry(p.id, "transfer", 40_000),
        // Never counted: a deleted Space's and another user's.
        entry(old.id, "income", 99_900),
        entry(theirs.id, "income", 77_700),
      ] as never,
    });

    const names = { [o.id]: "Overview", [k.id]: "Maya's Kitchen", [p.id]: "Personal" };
    overview = {
      db,
      userId: user.id,
      spaceId: o.id,
      agentRunId: null,
      spaceNames: names,
      readsLinkedByDefault: true,
    };
    kitchen = {
      db,
      userId: user.id,
      spaceId: k.id,
      agentRunId: null,
      spaceNames: { [k.id]: "Maya's Kitchen" },
    };
  });

  afterAll(async () => {
    await db.space.deleteMany({ where: { ownerId: { in: [ids.user!, ids.stranger!] } } });
    await db.user.deleteMany({ where: { id: { in: [ids.user!, ids.stranger!] } } });
    await db.$disconnect();
  });

  it("in an Overview, reads every linked Space when none is named", async () => {
    const result = await ok(overview, { type: "income", ...NOV });
    expect(result.data).toMatchObject({
      total: "$1,500.00",
      count: 2,
      spaces: ["Maya's Kitchen", "Personal"],
    });
    expect(result.label).toBe("Pulling income from Maya's Kitchen and Personal for November 2026");
    // Example rows say which Space each came from.
    expect(result.data.examples[0].space).toBe("Maya's Kitchen");
  });

  it("never reads a deleted Space or another user's, even through a link", async () => {
    const all = await ok(overview, { type: "income", ...NOV });
    expect(all.data.total).toBe("$1,500.00");
    for (const name of ["Old", "Theirs"]) {
      expect(await fails(overview, { type: "income", ...NOV, spaces: [name] })).toBe(
        `Can't read a Space called "${name}". This Space can read: Overview, Maya's Kitchen, Personal.`,
      );
    }
  });

  it("totals per Space, biggest first", async () => {
    const result = await ok(overview, { type: "expense", ...NOV, group_by: "space" });
    expect(result.data.total).toBe("$515.00");
    expect(result.data.groups).toEqual([
      { name: "Personal", total: "$305.00", count: 2 },
      { name: "Maya's Kitchen", total: "$210.00", count: 2 },
    ]);
  });

  it("reads only the Spaces named, matching names without caring about capitals", async () => {
    const result = await ok(overview, { type: "expense", ...NOV, spaces: ["personal"] });
    expect(result.data.total).toBe("$305.00");
    expect(result.label).toBe("Pulling spending from Personal for November 2026");
  });

  it("finds a category in every Space read", async () => {
    const result = await ok(overview, { type: "expense", ...NOV, categories: ["fees"] });
    expect(result.data.total).toBe("$15.00");
    expect(await fails(overview, { type: "expense", ...NOV, categories: ["Rent"] })).toBe(
      'Unknown category "Rent". Available: Catering, Fees, Groceries, Ingredients.',
    );
  });

  it("finds a contact across the Spaces read", async () => {
    const result = await ok(overview, { type: "income", ...NOV, contact: "CAFÉ RIO" });
    expect(result.data.total).toBe("$1,000.00");
  });

  it("won't combine transfers, which cancel out across Spaces", async () => {
    expect(await fails(overview, { type: "transfer", ...NOV })).toBe(
      "Transfers move money between your Spaces, so read together they cancel out. Ask about transfers in one Space.",
    );
    const one = await ok(overview, { type: "transfer", ...NOV, spaces: ["Personal"] });
    expect(one.data.total).toBe("$400.00");
  });

  it("a Space that isn't an Overview reads only itself, and only what it links to", async () => {
    const own = await ok(kitchen, { type: "expense", ...NOV });
    expect(own.data.total).toBe("$210.00");
    expect(own.data.spaces).toBeUndefined();
    expect(own.label).toBe("Pulling spending for November 2026");
    expect(await fails(kitchen, { type: "expense", ...NOV, spaces: ["Personal"] })).toBe(
      `Can't read a Space called "Personal". This Space can read: Maya's Kitchen.`,
    );
  });

  it("a removed link stops reads at once", async () => {
    await db.spaceLink.delete({
      where: { fromSpaceId_toSpaceId: { fromSpaceId: ids.o!, toSpaceId: ids.p! } },
    });
    try {
      const result = await ok(overview, { type: "expense", ...NOV });
      expect(result.data.total).toBe("$210.00");
    } finally {
      await db.spaceLink.create({ data: { fromSpaceId: ids.o!, toSpaceId: ids.p! } });
    }
  });

  it("tapping the step lists the linked Spaces' entries", async () => {
    const result = await ok(overview, { type: "income", ...NOV });
    const run = await db.agentRun.create({
      data: { spaceId: ids.o!, userId: ids.user!, trigger: "prompt", prompt: "income?" },
    });
    await db.runStep.create({
      data: {
        agentRunId: run.id,
        sequence: 1,
        label: result.label,
        toolName: "query_entries",
        dataRefs: [{ table: "entries", ids: result.refs }],
        status: "succeeded",
        startedAt: new Date(),
      },
    });
    const detail = await getStepDetail(db, { userId: ids.user!, runId: run.id, sequence: 1 });
    expect(detail?.entries.map((e) => e.amount).sort()).toEqual(["$1,000.00", "$500.00"]);
    // Someone else can't open it.
    expect(
      await getStepDetail(db, { userId: ids.stranger!, runId: run.id, sequence: 1 }),
    ).toBeNull();
  });
});
