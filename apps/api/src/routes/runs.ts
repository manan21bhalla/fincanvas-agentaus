/**
 * The run endpoints (Phase 3, step 3.2): the live feed's server side.
 *
 *   POST /api/spaces/:spaceId/runs              { prompt }: start a run, stream its live feed (SSE)
 *   GET  /api/spaces/:spaceId/runs              the Space's run history, newest first
 *   GET  /api/runs/:runId                       one run with its steps ("See how I did this")
 *   GET  /api/runs/:runId/steps/:sequence       one step with the entries behind it (side panel)
 *   GET  /api/spaces/:spaceId/actions           approval cards still waiting
 *   POST /api/actions/:actionId                 { decision }: approve or reject one
 *
 * All need a signed-in user and only ever touch that user's own Spaces: anyone else's, or a
 * missing one, is the same 404, so nobody can probe for other people's data.
 */
import type { AgentausClient } from "@fincanvas/agent";
import type { Db } from "@fincanvas/db";
import {
  ActionAlreadyDecidedError,
  ActionNotFoundError,
  decideAction,
  getRun,
  getStepDetail,
  listPendingActions,
  listRuns,
  runAgent,
  RunInputError,
  SpaceNotFoundError,
} from "@fincanvas/engine";
import {
  actionDecisionSchema,
  formatSseEvent,
  startRunRequestSchema,
  type ActionResult,
  type LiveFeedEvent,
} from "@fincanvas/shared";
import { Router, type Response } from "express";
import { z } from "zod";
import type { Auth } from "../auth";
import { requireUser, signedInUser } from "../require-user";

const NOT_FOUND = { space: "That Space can't be found.", run: "That run can't be found." };

/** Opens the SSE response the first time it's written to, so earlier errors can still be JSON. */
function liveFeedStream(res: Response) {
  let open = false;
  return {
    get open() {
      return open;
    },
    send(event: LiveFeedEvent) {
      if (!open) {
        res.status(200).set({
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          // Tells proxies (Nginx and friends) not to buffer the stream. Caddy is set to flush.
          "X-Accel-Buffering": "no",
        });
        res.flushHeaders();
        open = true;
      }
      // The event name is SSE's `event:`, the data is JSON: what parseLiveFeedEvent reads.
      res.write(formatSseEvent(event.type, JSON.stringify(event.data)));
    },
  };
}

/** A route parameter that must be a UUID, or a 404 (a malformed id can't be anyone's). */
function idParam(value: unknown): string | null {
  const parsed = z.uuid().safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function runsRouter(
  auth: Auth | undefined,
  db: Db | undefined,
  agentaus: Pick<AgentausClient, "chatStream"> | undefined,
) {
  const router = Router();
  const database = () => {
    // requireUser answers 503 when login (and so the database) isn't set up, so db is here.
    if (!db) throw new Error("The run endpoints need the database");
    return db;
  };

  router.post("/spaces/:spaceId/runs", requireUser(auth), async (req, res) => {
    const spaceId = idParam(req.params.spaceId);
    if (!spaceId) {
      res.status(404).json({ error: NOT_FOUND.space });
      return;
    }
    const body = startRunRequestSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: z.prettifyError(body.error) });
      return;
    }
    if (!agentaus) {
      res.status(503).json({ error: "AGENTAUS_API_KEY is not set in apps/api/.env." });
      return;
    }

    // If the browser leaves, cancel the run, so we stop paying for it.
    const clientGone = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) clientGone.abort();
    });
    const stream = liveFeedStream(res);

    try {
      await runAgent({
        db: database(),
        agentaus,
        userId: signedInUser(res).id,
        spaceId,
        prompt: body.data.prompt,
        signal: clientGone.signal,
        onEvent: (event) => {
          if (!clientGone.signal.aborted) stream.send(event);
        },
      });
    } catch (err) {
      // Thrown before the run is recorded, so nothing has been streamed yet.
      if (err instanceof SpaceNotFoundError) {
        res.status(404).json({ error: NOT_FOUND.space });
        return;
      }
      if (err instanceof RunInputError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (!stream.open) throw err;
      // runAgent ends every recorded run itself; this is only a database failure mid-stream.
      console.error(err);
    } finally {
      if (stream.open) res.end();
    }
  });

  router.get("/spaces/:spaceId/runs", requireUser(auth), async (req, res) => {
    const spaceId = idParam(req.params.spaceId);
    const limit = z.coerce.number().int().min(1).max(50).catch(20).parse(req.query.limit);
    const runs = spaceId
      ? await listRuns(database(), { userId: signedInUser(res).id, spaceId, limit })
      : null;
    if (!runs) {
      res.status(404).json({ error: NOT_FOUND.space });
      return;
    }
    res.json({ runs });
  });

  router.get("/runs/:runId", requireUser(auth), async (req, res) => {
    const runId = idParam(req.params.runId);
    const run = runId ? await getRun(database(), { userId: signedInUser(res).id, runId }) : null;
    if (!run) {
      res.status(404).json({ error: NOT_FOUND.run });
      return;
    }
    res.json(run);
  });

  router.get("/runs/:runId/steps/:sequence", requireUser(auth), async (req, res) => {
    const runId = idParam(req.params.runId);
    const sequence = z.coerce.number().int().nonnegative().safeParse(req.params.sequence);
    const step =
      runId && sequence.success
        ? await getStepDetail(database(), {
            userId: signedInUser(res).id,
            runId,
            sequence: sequence.data,
          })
        : null;
    if (!step) {
      res.status(404).json({ error: "That step can't be found." });
      return;
    }
    res.json(step);
  });

  router.get("/spaces/:spaceId/actions", requireUser(auth), async (req, res) => {
    const spaceId = idParam(req.params.spaceId);
    const actions = spaceId
      ? await listPendingActions(database(), { userId: signedInUser(res).id, spaceId })
      : [];
    res.json({ actions: actions.map(({ id, toolName, title }) => ({ id, toolName, title })) });
  });

  router.post("/actions/:actionId", requireUser(auth), async (req, res) => {
    const actionId = idParam(req.params.actionId);
    const body = actionDecisionSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'Send { "decision": "approve" } or { "decision": "reject" }' });
      return;
    }
    if (!actionId) {
      res.status(404).json({ error: "That action can't be found." });
      return;
    }
    try {
      const result: ActionResult = await decideAction({
        db: database(),
        userId: signedInUser(res).id,
        actionId,
        decision: body.data.decision,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof ActionNotFoundError) {
        res.status(404).json({ error: "That action can't be found." });
        return;
      }
      if (err instanceof ActionAlreadyDecidedError) {
        res.status(409).json({ error: `That action is already ${err.status}.` });
        return;
      }
      throw err;
    }
  });

  return router;
}
