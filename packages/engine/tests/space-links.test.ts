import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyBlueprint } from "../src/apply-blueprint";
import { SpaceNotFoundError } from "../src/space-context";
import { LinkNotAllowedError, listSpaceLinks, setSpaceLinks } from "../src/space-links";
import { createTestDb } from "./helpers/test-db";

// Step 4.7b: choosing which Spaces a Space reads. Real Postgres; skipped without DATABASE_URL.
const url = process.env.DATABASE_URL;

describe.skipIf(!url)("listSpaceLinks and setSpaceLinks (4.7b)", () => {
  const db = createTestDb();
  const tag = randomUUID().slice(0, 8);
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const user = await db.user.create({
      data: { email: `links-${tag}@test.invalid`, name: "Lee", timeZone: "Australia/Sydney" },
    });
    const stranger = await db.user.create({
      data: { email: `links-stranger-${tag}@test.invalid`, name: "Stranger" },
    });
    ids.user = user.id;
    ids.stranger = stranger.id;
    const make = async (userId: string, name: string, blueprint: object = {}) =>
      (await applyBlueprint({ db, userId, blueprint: { space: { name }, ...blueprint } })).spaceId;
    ids.job = await make(user.id, "Job");
    ids.side = await make(user.id, "Side hustle");
    ids.old = await make(user.id, "Old");
    await db.space.update({ where: { id: ids.old }, data: { deletedAt: new Date() } });
    // An Overview with a chart that reads its linked Spaces.
    ids.overview = await make(user.id, "Overview", {
      space: { name: "Overview", template: "overview" },
      links: "all_my_spaces",
      boards: [
        {
          name: "All",
          cards: [
            {
              type: "chart",
              x: 0,
              y: 0,
              w: 6,
              h: 4,
              recipe: {
                title: "By Space",
                measure: "income",
                range: "this_month",
                group_by: "space",
                chart: "donut",
                read: "linked_spaces",
              },
            },
          ],
        },
      ],
    });
    ids.theirs = await make(stranger.id, "Theirs");
  });

  afterAll(async () => {
    await db.space.deleteMany({ where: { ownerId: { in: [ids.user!, ids.stranger!] } } });
    await db.user.deleteMany({ where: { id: { in: [ids.user!, ids.stranger!] } } });
    await db.$disconnect();
  });

  const as = { userId: "", spaceId: "" };
  const user = () => ({ ...as, userId: ids.user! });

  it("lists the user's other Spaces, ticked when linked, never deleted or others'", async () => {
    const links = await listSpaceLinks(db, { ...user(), spaceId: ids.overview! });
    expect(links.space.name).toBe("Overview");
    expect(links.choices).toEqual([
      { id: ids.job, name: "Job", linked: true },
      { id: ids.side, name: "Side hustle", linked: true },
    ]);
  });

  it("sets exactly the ticked Spaces, updates linked charts, and records the change", async () => {
    const after = await setSpaceLinks(db, {
      ...user(),
      spaceId: ids.overview!,
      readsSpaceIds: [ids.job!],
    });
    expect(after.choices.map((c) => [c.name, c.linked])).toEqual([
      ["Job", true],
      ["Side hustle", false],
    ]);
    const recipe = await db.chartRecipe.findFirstOrThrow({
      where: { spaceId: ids.overview! },
      include: { reads: true },
    });
    expect(recipe.reads.map((r) => r.spaceId)).toEqual([ids.job]);
    const audit = await db.auditLog.findFirstOrThrow({
      where: { spaceId: ids.overview!, tableName: "space_links" },
    });
    expect(audit).toMatchObject({
      action: "update",
      actorType: "user",
      after: { reads: [ids.job] },
    });
  });

  it("can link any Space, not just Overviews, and unlink everything", async () => {
    const linked = await setSpaceLinks(db, {
      ...user(),
      spaceId: ids.side!,
      readsSpaceIds: [ids.job!, ids.job!],
    });
    expect(linked.choices.find((c) => c.name === "Job")?.linked).toBe(true);
    const none = await setSpaceLinks(db, { ...user(), spaceId: ids.side!, readsSpaceIds: [] });
    expect(none.choices.every((c) => !c.linked)).toBe(true);
  });

  it("refuses another user's Space, a deleted one, a missing one, or itself, changing nothing", async () => {
    for (const bad of [ids.theirs!, ids.old!, randomUUID(), ids.overview!]) {
      await expect(
        setSpaceLinks(db, { ...user(), spaceId: ids.overview!, readsSpaceIds: [ids.side!, bad] }),
      ).rejects.toBeInstanceOf(LinkNotAllowedError);
    }
    const links = await listSpaceLinks(db, { ...user(), spaceId: ids.overview! });
    expect(links.choices.filter((c) => c.linked).map((c) => c.name)).toEqual(["Job"]);
  });

  it("only the owner can see or change a Space's links", async () => {
    const stranger = { userId: ids.stranger!, spaceId: ids.overview! };
    await expect(listSpaceLinks(db, stranger)).rejects.toBeInstanceOf(SpaceNotFoundError);
    await expect(setSpaceLinks(db, { ...stranger, readsSpaceIds: [] })).rejects.toBeInstanceOf(
      SpaceNotFoundError,
    );
  });
});
