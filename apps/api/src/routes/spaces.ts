import type { Db } from "@fincanvas/db";
import { applyBlueprint, BlueprintError, SpaceNameTakenError } from "@fincanvas/engine";
import {
  createSpaceRequestSchema,
  findTemplate,
  TEMPLATES,
  type BlueprintProblems,
  type CreateSpaceResponse,
  type TemplatesResponse,
} from "@fincanvas/shared";
import { Router } from "express";
import type { Auth } from "../auth";
import { requireUser, signedInUser } from "../require-user";

/**
 * GET /api/templates: the 10 templates, for the picker (4.3). No login needed: it's the same for
 * everyone and holds no data.
 *
 * POST /api/spaces { blueprint } or { template, name, target?, gst_registered? }: create a Space
 * for the signed-in user (4.2, 4.3).
 *
 * 201 with the new Space and what was created; 400 with every problem when the blueprint is
 * wrong; 409 when the user already has a Space with that name. The template picker (4.4) and
 * "from a sentence" (4.5) both end here.
 */
export function spacesRouter(auth: Auth | undefined, db: Db | undefined) {
  const router = Router();

  router.get("/templates", (_req, res) => {
    const body: TemplatesResponse = {
      templates: TEMPLATES.map(({ slug, title, description, defaultName, target, asksGst }) => ({
        slug,
        title,
        description,
        defaultName,
        ...(target ? { target } : {}),
        asksGst,
      })),
    };
    res.json(body);
  });

  router.post("/spaces", requireUser(auth), async (req, res) => {
    const body = createSpaceRequestSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({
        error: 'Send { "blueprint": { ... } } or { "template": "freelancer", "name": "..." }',
      });
      return;
    }
    if (!db) throw new Error("POST /api/spaces needs the database");

    try {
      const result = await applyBlueprint({
        db,
        userId: signedInUser(res).id,
        // A template is built here, from our own code, then checked like any other blueprint.
        blueprint:
          "blueprint" in body.data
            ? body.data.blueprint
            : findTemplate(body.data.template)!.build({
                name: body.data.name,
                ...(body.data.target ? { target: body.data.target } : {}),
                ...(body.data.gst_registered === undefined
                  ? {}
                  : { gstRegistered: body.data.gst_registered }),
              }),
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
