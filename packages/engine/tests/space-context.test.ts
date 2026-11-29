import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadSpaceContext, MAX_MEMORY_FACTS, SpaceNotFoundError } from "../src/space-context";
import { createTestDb } from "./helpers/test-db";

// Needs a real Postgres with the migrations applied; skipped when DATABASE_URL isn't set (CI).
// Makes its own users with random emails and deletes them afterwards (Spaces cascade).
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("loadSpaceContext in Postgres", () => {
  const db = createTestDb();
  const tag = randomUUID().slice(0, 8);
  let ownerId = "";
  let strangerId = "";
  let spaceId = "";
  let deletedSpaceId = "";
  let linkedSpaceId = "";

  beforeAll(async () => {
    const owner = await db.user.create({
      data: { email: `owner-${tag}@test.invalid`, name: "Owner", timeZone: "Australia/Perth" },
    });
    const stranger = await db.user.create({
      data: { email: `stranger-${tag}@test.invalid`, name: "Stranger" },
    });
    ownerId = owner.id;
    strangerId = stranger.id;

    const linked = await db.space.create({ data: { ownerId, name: "Day job" } });
    const linkedDeleted = await db.space.create({
      data: { ownerId, name: "Old job", deletedAt: new Date() },
    });
    linkedSpaceId = linked.id;

    const space = await db.space.create({
      data: {
        ownerId,
        name: "Overview",
        description: "Everything together",
        gstRegistered: false,
        categories: {
          create: [
            { name: "Salary", kind: "income" },
            { name: "Rent", kind: "expense" },
            { name: "Gone", kind: "expense", deletedAt: new Date() },
          ],
        },
        linksOut: { create: [{ toSpaceId: linked.id }, { toSpaceId: linkedDeleted.id }] },
        memories: {
          create: [
            { fact: "Paid fortnightly", kind: "fact", createdBy: "user" },
            { fact: "Retired fact", kind: "fact", createdBy: "user", active: false },
          ],
        },
      },
    });
    spaceId = space.id;

    const deleted = await db.space.create({
      data: { ownerId, name: "Deleted", deletedAt: new Date() },
    });
    deletedSpaceId = deleted.id;
  });

  afterAll(async () => {
    await db.user.deleteMany({ where: { id: { in: [ownerId, strangerId].filter(Boolean) } } });
    await db.$disconnect();
  });

  it("gives the owner the Space, its live categories, links and active memories", async () => {
    const context = await loadSpaceContext(db, { userId: ownerId, spaceId });
    expect(context.user).toEqual({ id: ownerId, name: "Owner", timeZone: "Australia/Perth" });
    expect(context.space).toMatchObject({
      id: spaceId,
      name: "Overview",
      description: "Everything together",
      currency: "AUD",
      gstRegistered: false,
      businessName: null,
    });
    expect(context.categories).toEqual([
      { name: "Salary", kind: "income" },
      { name: "Rent", kind: "expense" },
    ]);
    expect(context.linkedSpaces).toEqual([{ id: linkedSpaceId, name: "Day job" }]);
    expect(context.memories).toEqual([{ fact: "Paid fortnightly", kind: "fact" }]);
  });

  it("refuses another user's Space", async () => {
    await expect(loadSpaceContext(db, { userId: strangerId, spaceId })).rejects.toBeInstanceOf(
      SpaceNotFoundError,
    );
  });

  it("refuses a deleted Space", async () => {
    await expect(
      loadSpaceContext(db, { userId: ownerId, spaceId: deletedSpaceId }),
    ).rejects.toBeInstanceOf(SpaceNotFoundError);
  });

  it("refuses a Space that doesn't exist", async () => {
    await expect(
      loadSpaceContext(db, { userId: ownerId, spaceId: randomUUID() }),
    ).rejects.toBeInstanceOf(SpaceNotFoundError);
  });

  it(`gives at most ${MAX_MEMORY_FACTS} memories, newest first`, async () => {
    const space = await db.space.create({ data: { ownerId, name: "Busy" } });
    for (let i = 0; i < MAX_MEMORY_FACTS + 5; i++) {
      await db.memory.create({
        data: { spaceId: space.id, fact: `Fact ${i}`, kind: "fact", createdBy: "user" },
      });
    }
    const context = await loadSpaceContext(db, { userId: ownerId, spaceId: space.id });
    expect(context.memories).toHaveLength(MAX_MEMORY_FACTS);
    expect(context.memories[0]?.fact).toBe(`Fact ${MAX_MEMORY_FACTS + 4}`);
  });
});
