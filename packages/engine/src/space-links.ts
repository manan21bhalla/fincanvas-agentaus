import type { Db, Prisma } from "@fincanvas/db";
import { SpaceNotFoundError } from "./space-context";

/** One of the user's other Spaces, and whether this Space reads it. */
export interface LinkChoice {
  id: string;
  name: string;
  linked: boolean;
}

/** A Space id the user may not link to: not theirs, deleted, missing, or the Space itself. */
export class LinkNotAllowedError extends Error {
  constructor(public readonly spaceIds: string[]) {
    super(`Can't link to: ${spaceIds.join(", ")}`);
    this.name = "LinkNotAllowedError";
  }
}

/**
 * Which Spaces this one can read (step 4.7b): every other Space the user has, ticked when it's
 * linked. Throws SpaceNotFoundError when the Space isn't the user's (or is deleted).
 */
export async function listSpaceLinks(
  db: Db,
  { userId, spaceId }: { userId: string; spaceId: string },
): Promise<{ space: { id: string; name: string }; choices: LinkChoice[] }> {
  const space = await db.space.findFirst({
    where: { id: spaceId, ownerId: userId, deletedAt: null },
    select: { id: true, name: true, linksOut: { select: { toSpaceId: true } } },
  });
  if (!space) throw new SpaceNotFoundError(spaceId);

  const others = await db.space.findMany({
    where: { ownerId: userId, deletedAt: null, id: { not: spaceId } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, name: true },
  });
  const linked = new Set(space.linksOut.map((link) => link.toSpaceId));
  return {
    space: { id: space.id, name: space.name },
    choices: others.map((other) => ({ ...other, linked: linked.has(other.id) })),
  };
}

/**
 * Set exactly which Spaces this one reads (step 4.7b), replacing what was there. Every id must be
 * another of the user's own, non-deleted Spaces: anything else is refused and nothing changes.
 *
 * In one transaction: the links, this Space's charts that read linked Spaces (so they follow),
 * and an audit row with the before and after.
 */
export async function setSpaceLinks(
  db: Db,
  { userId, spaceId, readsSpaceIds }: { userId: string; spaceId: string; readsSpaceIds: string[] },
): Promise<{ space: { id: string; name: string }; choices: LinkChoice[] }> {
  const wanted = [...new Set(readsSpaceIds)];

  await db.$transaction(async (tx) => {
    const space = await tx.space.findFirst({
      where: { id: spaceId, ownerId: userId, deletedAt: null },
      select: { id: true, linksOut: { select: { toSpaceId: true } } },
    });
    if (!space) throw new SpaceNotFoundError(spaceId);

    const allowed = await tx.space.findMany({
      where: { id: { in: wanted }, ownerId: userId, deletedAt: null, NOT: { id: spaceId } },
      select: { id: true },
    });
    const allowedIds = new Set(allowed.map((s) => s.id));
    const refused = wanted.filter((id) => !allowedIds.has(id));
    // One error for every reason (someone else's, deleted, missing, itself), so nothing leaks.
    if (refused.length) throw new LinkNotAllowedError(refused);

    const before = space.linksOut.map((link) => link.toSpaceId).sort();
    const after = [...wanted].sort();
    if (before.join() === after.join()) return;

    await tx.spaceLink.deleteMany({
      where: { fromSpaceId: spaceId, toSpaceId: { notIn: wanted } },
    });
    await tx.spaceLink.createMany({
      data: wanted.map((toSpaceId) => ({ fromSpaceId: spaceId, toSpaceId })),
      skipDuplicates: true,
    });

    // Charts that read linked Spaces follow the new links (reads are re-checked every time a
    // chart runs, 4.7; this keeps the stored list in step).
    const recipes = await tx.chartRecipe.findMany({
      where: { spaceId, deletedAt: null },
      select: { id: true, spec: true },
    });
    for (const recipe of recipes) {
      const read = (recipe.spec as { read?: string }).read ?? "this_space";
      if (read === "this_space") continue;
      await tx.chartRecipeSpace.deleteMany({ where: { chartRecipeId: recipe.id } });
      await tx.chartRecipeSpace.createMany({
        data: [...(read === "this_and_linked" ? [spaceId] : []), ...wanted].map((readId) => ({
          chartRecipeId: recipe.id,
          spaceId: readId,
        })),
      });
    }

    await tx.auditLog.create({
      data: {
        spaceId,
        tableName: "space_links",
        rowId: spaceId,
        action: "update",
        actorType: "user",
        actorUserId: userId,
        before: { reads: before } as Prisma.InputJsonValue,
        after: { reads: after } as Prisma.InputJsonValue,
      },
    });
  });

  return listSpaceLinks(db, { userId, spaceId });
}
