import type { Db } from "@fincanvas/db";

/** Most memory facts given to the AI on each run (the guide: "under about 40"). */
export const MAX_MEMORY_FACTS = 40;

/**
 * Everything the AI is told about the Space it's working in. No figures: amounts always come
 * from tools at the moment they're asked for, so the AI can never quote a stale number.
 */
export interface SpaceContext {
  user: { id: string; name: string; timeZone: string };
  space: {
    id: string;
    name: string;
    description: string | null;
    currency: string;
    gstRegistered: boolean;
    businessName: string | null;
    /** The template it was made from; "overview" marks an Overview, which reads its links. */
    template: string | null;
  };
  categories: { name: string; kind: "income" | "expense" }[];
  /** Spaces this one may read with tools (an Overview reads the Spaces it combines). */
  linkedSpaces: { id: string; name: string }[];
  /** Active memory facts, newest first, at most MAX_MEMORY_FACTS. */
  memories: { fact: string; kind: "fact" | "preference" | "rule" }[];
}

/**
 * Thrown when the Space doesn't exist, is deleted, or belongs to someone else. One error for all
 * three, so a caller can't learn whether another user's Space exists.
 */
export class SpaceNotFoundError extends Error {
  constructor(public readonly spaceId: string) {
    super(`Space ${spaceId} not found`);
    this.name = "SpaceNotFoundError";
  }
}

/**
 * Load the context for one Space, for the signed-in user. The ownership check comes first and
 * lives here, in code: the AI is only ever told about a Space after it passes.
 */
export async function loadSpaceContext(
  db: Db,
  { userId, spaceId }: { userId: string; spaceId: string },
): Promise<SpaceContext> {
  const space = await db.space.findFirst({
    where: { id: spaceId, ownerId: userId, deletedAt: null },
    select: {
      id: true,
      name: true,
      description: true,
      currency: true,
      gstRegistered: true,
      businessName: true,
      template: true,
      owner: { select: { id: true, name: true, timeZone: true } },
      categories: {
        where: { deletedAt: null },
        orderBy: [{ kind: "asc" }, { name: "asc" }],
        select: { name: true, kind: true },
      },
      linksOut: {
        // Only the user's own Spaces, never deleted ones: a link can't reach anyone else's.
        where: { to: { ownerId: userId, deletedAt: null } },
        orderBy: { to: { name: "asc" } },
        select: { to: { select: { id: true, name: true } } },
      },
      memories: {
        where: { active: true },
        // Ties broken by id: ids are UUIDv7, so time-ordered, and two facts saved in the same
        // millisecond still come back newest first, every time.
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: MAX_MEMORY_FACTS,
        select: { fact: true, kind: true },
      },
    },
  });
  if (!space) throw new SpaceNotFoundError(spaceId);

  const { owner, categories, linksOut, memories, ...details } = space;
  return {
    user: owner,
    space: details,
    categories,
    linkedSpaces: linksOut.map((link) => link.to),
    memories,
  };
}
