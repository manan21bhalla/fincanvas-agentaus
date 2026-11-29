import type { Db } from "@fincanvas/db";
import type { MeResponse } from "@fincanvas/shared";
import { Router } from "express";
import type { Auth } from "../auth";
import { requireUser, signedInUser } from "../require-user";

/**
 * GET /api/me: who is signed in, and their Spaces.
 *
 * Only Spaces the user owns, never deleted ones, oldest first. This is the first place the rule
 * "a user only ever sees their own Spaces" is enforced in code; every later route does the same.
 */
export function meRouter(auth: Auth | undefined, db: Db | undefined) {
  const router = Router();

  router.get("/me", requireUser(auth), async (_req, res) => {
    // requireUser answers 503 when login (and so the database) isn't set up, so db is here.
    if (!db) throw new Error("GET /api/me needs the database");
    const { id } = signedInUser(res);

    const user = await db.user.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        name: true,
        email: true,
        timeZone: true,
        plan: true,
        spaces: {
          where: { deletedAt: null },
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            name: true,
            description: true,
            template: true,
            currency: true,
            linksOut: { where: { to: { deletedAt: null } }, select: { toSpaceId: true } },
          },
        },
      },
    });

    const body: MeResponse = {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        timeZone: user.timeZone,
        plan: user.plan,
      },
      spaces: user.spaces.map(({ linksOut, ...space }) => ({
        ...space,
        readsSpaceIds: linksOut.map((link) => link.toSpaceId),
      })),
    };
    res.json(body);
  });

  return router;
}
