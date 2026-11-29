import type { Db, Prisma } from "@fincanvas/db";
import { PHASE_2_TOOLS } from "./tools/index";
import { executeToolCall, type PendingActionView, type Tool } from "./tools/tool";

/** No such action for this user: missing, or in someone else's Space (one error for both). */
export class ActionNotFoundError extends Error {
  constructor(public readonly actionId: string) {
    super(`Action ${actionId} not found`);
    this.name = "ActionNotFoundError";
  }
}

/** The action was already approved or rejected (for example a double click, or two tabs). */
export class ActionAlreadyDecidedError extends Error {
  constructor(
    public readonly actionId: string,
    public readonly status: string,
  ) {
    super(`Action ${actionId} is already ${status}`);
    this.name = "ActionAlreadyDecidedError";
  }
}

export interface DecideResult {
  id: string;
  status: "approved" | "rejected" | "failed";
  title: string;
  /** What the user is told, also saved to the Space's chat so the AI knows next time. */
  message: string;
  /** Ids of the entries the tool touched. */
  entryIds: string[];
}

export interface DecideActionOptions {
  db: Db;
  userId: string;
  actionId: string;
  decision: "approve" | "reject";
  /** The tools the action may use. Defaults to the Phase 2 tools. */
  tools?: readonly Tool[];
}

/** The approval cards waiting in a Space, oldest first. Only the Space's owner sees them. */
export async function listPendingActions(
  db: Db,
  { userId, spaceId }: { userId: string; spaceId: string },
): Promise<(PendingActionView & { agentRunId: string; createdAt: Date })[]> {
  return db.pendingAction.findMany({
    where: { spaceId, status: "pending", space: { ownerId: userId, deletedAt: null } },
    orderBy: { createdAt: "asc" },
    select: { id: true, toolName: true, title: true, agentRunId: true, createdAt: true },
  });
}

/**
 * The user's answer to an approval card (step 2.5). Approve runs the held tool call with the
 * same arguments, checked again (the entry may have changed since); reject runs nothing. Either
 * way the outcome is recorded on the action, as a step of the run that asked, and in the chat.
 */
export async function decideAction(options: DecideActionOptions): Promise<DecideResult> {
  const { db, userId, actionId, decision } = options;
  const tools = options.tools ?? PHASE_2_TOOLS;

  const action = await db.pendingAction.findFirst({
    where: { id: actionId, space: { ownerId: userId, deletedAt: null } },
    select: {
      id: true,
      spaceId: true,
      agentRunId: true,
      toolName: true,
      input: true,
      title: true,
      status: true,
    },
  });
  if (!action) throw new ActionNotFoundError(actionId);

  // Claim it in one statement, so only one decision ever wins.
  const claimed = await db.pendingAction.updateMany({
    where: { id: action.id, status: "pending" },
    data: {
      status: decision === "approve" ? "approved" : "rejected",
      decidedAt: new Date(),
      decidedById: userId,
    },
  });
  if (claimed.count === 0) {
    const now = await db.pendingAction.findUniqueOrThrow({
      where: { id: action.id },
      select: { status: true },
    });
    throw new ActionAlreadyDecidedError(action.id, now.status);
  }

  let outcome: Omit<DecideResult, "id" | "title">;
  const startedAt = new Date();

  if (decision === "reject") {
    outcome = { status: "rejected", message: `Cancelled: ${action.title}.`, entryIds: [] };
    await saveStep(db, action.agentRunId, {
      label: `You cancelled: ${action.title}`,
      toolName: action.toolName,
      status: "succeeded",
      input: action.input,
      output: { status: "rejected" },
      entryIds: [],
      startedAt,
    });
  } else {
    const result = await executeToolCall(
      tools,
      {
        db,
        userId,
        spaceId: action.spaceId,
        agentRunId: action.agentRunId,
        approved: true,
      },
      { name: action.toolName, arguments: JSON.stringify(action.input) },
    );
    const entryIds = result.ok ? result.refs : [];
    outcome = result.ok
      ? { status: "approved", message: `Done: ${action.title}.`, entryIds }
      : {
          status: "failed",
          message: `Couldn't do it: ${action.title}. ${result.error}`,
          entryIds,
        };
    await db.pendingAction.update({
      where: { id: action.id },
      data: {
        status: outcome.status,
        result: (result.ok ? result.data : { error: result.error }) as Prisma.InputJsonValue,
      },
    });
    await saveStep(db, action.agentRunId, {
      label: `${result.ok ? "Approved" : "Approved, but it failed"}: ${action.title}`,
      toolName: action.toolName,
      status: result.ok ? "succeeded" : "failed",
      input: action.input,
      output: result.ok ? result.data : { error: result.error },
      entryIds,
      startedAt,
    });
  }

  // The chat records what happened, so the AI knows next time.
  await db.message.create({
    data: {
      spaceId: action.spaceId,
      role: "assistant",
      content: outcome.message,
      agentRunId: action.agentRunId,
    },
  });

  // The run that asked is finished once nothing of it is waiting any more.
  const stillWaiting = await db.pendingAction.count({
    where: { agentRunId: action.agentRunId, status: "pending" },
  });
  if (stillWaiting === 0) {
    await db.agentRun.updateMany({
      where: { id: action.agentRunId, status: "awaiting_approval" },
      data: { status: "succeeded" },
    });
  }

  return { id: action.id, title: action.title, ...outcome };
}

/** Add a step to the end of a run. */
async function saveStep(
  db: Db,
  agentRunId: string,
  step: {
    label: string;
    toolName: string;
    status: "succeeded" | "failed";
    input: unknown;
    output: unknown;
    entryIds: string[];
    startedAt: Date;
  },
) {
  const last = await db.runStep.aggregate({ where: { agentRunId }, _max: { sequence: true } });
  await db.runStep.create({
    data: {
      agentRunId,
      sequence: (last._max.sequence ?? -1) + 1,
      label: step.label,
      toolName: step.toolName,
      input: step.input as Prisma.InputJsonValue,
      output: step.output as Prisma.InputJsonValue,
      dataRefs: step.entryIds.length ? [{ table: "entries", ids: step.entryIds }] : [],
      status: step.status,
      startedAt: step.startedAt,
      durationMs: Date.now() - step.startedAt.getTime(),
    },
  });
}
