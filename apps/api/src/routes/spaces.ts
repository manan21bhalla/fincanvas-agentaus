import type { AgentausClient } from "@fincanvas/agent";
import type { Db } from "@fincanvas/db";
import {
  applyBlueprint,
  BlueprintError,
  draftBlueprint,
  LinkNotAllowedError,
  listSpaceLinks,
  setSpaceLinks,
  SpaceNameTakenError,
  SpaceNotFoundError,
} from "@fincanvas/engine";
import {
  createSpaceRequestSchema,
  draftSpaceRequestSchema,
  findTemplate,
  TEMPLATES,
  updateSpaceLinksRequestSchema,
  type BlueprintProblems,
  type CreateSpaceResponse,
  type DraftSpaceResponse,
  type SpaceLinksResponse,
  type TemplatesResponse,
} from "@fincanvas/shared";
import { Router } from "express";
import { z } from "zod";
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
export function spacesRouter(
  auth: Auth | undefined,
  db: Db | undefined,
  agentaus?: Pick<AgentausClient, "extract">,
) {
  const router = Router();

  /**
   * POST /api/spaces/draft { sentence }: the AI proposes a blueprint from a sentence (4.5).
   * Nothing is created; the picker shows it to customise. Always 200 with a blueprint: when the
   * AI can't shape it, a blank one with the description and a note.
   */
  router.post("/spaces/draft", requireUser(auth), async (req, res) => {
    const body = draftSpaceRequestSchema.safeParse(req.body);
    if (!body.success) {
      res
        .status(400)
        .json({ error: body.error.issues[0]?.message ?? 'Send { "sentence": "..." }' });
      return;
    }
    if (!agentaus) {
      res.status(503).json({ error: "AGENTAUS_API_KEY is not set in apps/api/.env." });
      return;
    }
    // Stop paying for the call if the browser leaves.
    const gone = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) gone.abort();
    });
    const draft = await draftBlueprint({
      agentaus,
      sentence: body.data.sentence,
      signal: gone.signal,
    });
    const response: DraftSpaceResponse = {
      blueprint: draft.blueprint as Record<string, unknown>,
      template: draft.template,
      fallback: draft.fallback,
      ...(draft.note ? { note: draft.note } : {}),
      costMicroAud: draft.usage.costMicroAud,
    };
    res.json(response);
  });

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

  /**
   * GET /api/spaces/:spaceId/links: which of the user's other Spaces this one reads (4.7b).
   * PUT the same with { readsSpaceIds } to set them. 404 for a Space that isn't the user's;
   * 400 if any id isn't another of the user's own Spaces (nothing changes).
   */
  router.get("/spaces/:spaceId/links", requireUser(auth), async (req, res) => {
    const spaceId = z.uuid().safeParse(req.params.spaceId);
    if (!spaceId.success) {
      res.status(404).json({ error: "That Space can't be found." });
      return;
    }
    if (!db) throw new Error("GET /api/spaces/:spaceId/links needs the database");
    try {
      const body: SpaceLinksResponse = await listSpaceLinks(db, {
        userId: signedInUser(res).id,
        spaceId: spaceId.data,
      });
      res.json(body);
    } catch (err) {
      if (err instanceof SpaceNotFoundError) {
        res.status(404).json({ error: "That Space can't be found." });
        return;
      }
      throw err;
    }
  });

  router.put("/spaces/:spaceId/links", requireUser(auth), async (req, res) => {
    const spaceId = z.uuid().safeParse(req.params.spaceId);
    if (!spaceId.success) {
      res.status(404).json({ error: "That Space can't be found." });
      return;
    }
    const body = updateSpaceLinksRequestSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'Send { "readsSpaceIds": ["…"] }' });
      return;
    }
    if (!db) throw new Error("PUT /api/spaces/:spaceId/links needs the database");
    try {
      const result: SpaceLinksResponse = await setSpaceLinks(db, {
        userId: signedInUser(res).id,
        spaceId: spaceId.data,
        readsSpaceIds: body.data.readsSpaceIds,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof SpaceNotFoundError) {
        res.status(404).json({ error: "That Space can't be found." });
        return;
      }
      if (err instanceof LinkNotAllowedError) {
        res.status(400).json({ error: "You can only link to your own other Spaces." });
        return;
      }
      throw err;
    }
  });

  return router;
}
