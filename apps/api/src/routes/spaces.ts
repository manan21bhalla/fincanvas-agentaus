import type { Db } from "@fincanvas/db";
import { applyBlueprint, BlueprintError, SpaceNameTakenError } from "@fincanvas/engine";
import {
  createSpaceRequestSchema,
  type BlueprintProblems,
  type CreateSpaceResponse,
} from "@fincanvas/shared";
import { Router } from "express";
import type { Auth } from "../auth";
import { requireUser, signedInUser } from "../require-user";

/**
 * POST /api/spaces { blueprint }: create a Space for the signed-in user from a blueprint (4.2).
 *
 * 201 with the new Space and what was created; 400 with every problem when the blueprint is
 * wrong; 409 when the user already has a Space with that name. The template picker (4.4) and
 * "from a sentence" (4.5) both end here.
 */
export function spacesRouter(auth: Auth | undefined, db: Db | undefined) {
  const router = Router();

  router.post("/spaces", requireUser(auth), async (req, res) => {
    const body = createSpaceRequestSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'Send { "blueprint": { ... } }' });
      return;
    }
    if (!db) throw new Error("POST /api/spaces needs the database");

    try {
      const result = await applyBlueprint({
        db,
        userId: signedInUser(res).id,
        blueprint: body.data.blueprint,
      });
      const response: CreateSpaceResponse = {
        space: { id: result.spaceId, name: result.name },
        created: result.created,
      };
      res.status(201).json(response);
    } catch (err) {
      if (err instanceof BlueprintError) {
        const response: BlueprintProblems = {
          error: "The blueprint has problems.",
          problems: err.problems,
        };
        res.status(400).json(response);
        return;
      }
      if (err instanceof SpaceNameTakenError) {
        res.status(409).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  return router;
}
