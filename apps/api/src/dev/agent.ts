/**
 * The agent test routes (Phase 2, step 2.6). Dev only: mounted when ENABLE_DEV_ROUTES is on.
 *
 *   POST /api/dev/agent            { spaceId, prompt }  runs the full agent loop, streams SSE
 *   GET  /api/dev/actions?spaceId  the approval cards still waiting in a Space
 *   POST /api/dev/actions/:id      { decision: "approve" | "reject" }
 *
 * All need a signed-in user, and only ever touch that user's own Spaces: the engine checks
 * ownership before anything runs. Phase 3 replaces these with the real run endpoints.
 */
import type { AgentausClient } from "@fincanvas/agent";
import type { Db } from "@fincanvas/db";
import {
  ActionAlreadyDecidedError,
  ActionNotFoundError,
  decideAction,
  listPendingActions,
  runAgent,
  RunInputError,
  SpaceNotFoundError,
} from "@fincanvas/engine";
import {
  devActionDecisionSchema,
  devAgentRequestSchema,
  formatSseEvent,
  type DevActionResult,
  type DevAgentEventData,
  type DevAgentEventName,
} from "@fincanvas/shared";
import { Router, type Response } from "express";
import { z } from "zod";
import type { Auth } from "../auth";
import { requireUser, signedInUser } from "../require-user";

/** Opens the SSE response the first time it's written to, so earlier errors can still be JSON. */
function sseWriter(res: Response) {
  let open = false;
  return {
    get open() {
      return open;
    },
    send<E extends DevAgentEventName>(event: E, data: DevAgentEventData<E>) {
      if (!open) {
        res.status(200).set({
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        res.flushHeaders();
        open = true;
      }
      res.write(formatSseEvent(event, JSON.stringify(data)));
    },
  };
}

export function devAgentRouter(
  auth: Auth | undefined,
  db: Db | undefined,
  agentaus: Pick<AgentausClient, "chatStream"> | undefined,
) {
  const router = Router();

  router.post("/agent", requireUser(auth), async (req, res) => {
    const body = devAgentRequestSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: z.prettifyError(body.error) });
      return;
    }
    if (!db) throw new Error("POST /api/dev/agent needs the database");
    if (!agentaus) {
      res.status(503).json({ error: "AGENTAUS_API_KEY is not set in apps/api/.env." });
      return;
    }

    // If the browser leaves, cancel the run, so we stop paying for it.
    const clientGone = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) clientGone.abort();
    });
    const stream = sseWriter(res);

    try {
      const result = await runAgent({
        db,
        agentaus,
        userId: signedInUser(res).id,
        spaceId: body.data.spaceId,
        prompt: body.data.prompt,
        signal: clientGone.signal,
        onEvent(event) {
          if (event.type === "run_started") stream.send("run_started", { runId: event.runId });
          if (event.type === "step") stream.send("step", event.step);
          if (event.type === "text") stream.send("text", { text: event.text });
          if (event.type === "approval_needed") stream.send("approval_needed", event.action);
        },
      });
      if (clientGone.signal.aborted) return;
      stream.send("done", {
        runId: result.runId,
        status: result.status,
        answer: result.answer,
        rounds: result.rounds,
        usage: result.usage,
        pendingActions: result.pendingActions,
        ...(result.error ? { error: result.error } : {}),
      });
    } catch (err) {
      // Thrown before the run is recorded, so nothing has been streamed yet.
      if (err instanceof SpaceNotFoundError) {
        res.status(404).json({ error: "That Space can't be found." });
        return;
      }
      if (err instanceof RunInputError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (!stream.open) throw err;
      console.error(err);
      stream.send("error", { message: "Something went wrong running the agent." });
    } finally {
      if (stream.open) res.end();
    }
  });

  router.get("/actions", requireUser(auth), async (req, res) => {
    const spaceId = z.uuid().safeParse(req.query.spaceId);
    if (!spaceId.success) {
      res.status(400).json({ error: "spaceId must be a Space id" });
      return;
    }
    if (!db) throw new Error("GET /api/dev/actions needs the database");
    const actions = await listPendingActions(db, {
      userId: signedInUser(res).id,
      spaceId: spaceId.data,
    });
    res.json({ actions: actions.map(({ id, toolName, title }) => ({ id, toolName, title })) });
  });

  router.post("/actions/:id", requireUser(auth), async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    const body = devActionDecisionSchema.safeParse(req.body);
    if (!id.success || !body.success) {
      res
        .status(400)
        .json({ error: 'Send { "decision": "approve" } or "reject" for an action id' });
      return;
    }
    if (!db) throw new Error("POST /api/dev/actions/:id needs the database");
    try {
      const result: DevActionResult = await decideAction({
        db,
        userId: signedInUser(res).id,
        actionId: id.data,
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
