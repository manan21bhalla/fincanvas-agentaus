import { z } from "zod";

/**
 * The agent test page (Phase 2, step 2.6): POST /api/dev/agent runs the full agent loop for one
 * prompt and streams what happens as SSE. Phase 3 replaces this with the real run endpoints and
 * live feed; until then these shapes are what the page and the API agree on.
 */

/** Longest prompt the API accepts (the same limit as the engine's). */
export const DEV_AGENT_MAX_PROMPT = 4000;

/** What the page sends to start a run. */
export const devAgentRequestSchema = z.object({
  spaceId: z.uuid(),
  prompt: z.string().trim().min(1, "Type a prompt").max(DEV_AGENT_MAX_PROMPT),
});

/** One step of a run, as the page shows it. */
export const devAgentStepSchema = z.object({
  sequence: z.number().int().nonnegative(),
  /** Plain English, written by our code: "Pulling income for November 2026". */
  label: z.string(),
  toolName: z.string().nullable(),
  status: z.enum(["succeeded", "failed"]),
  /** Ids of the entries behind the step's figures. */
  entryIds: z.array(z.uuid()),
  durationMs: z.number().int().nonnegative(),
});

/** A risky action waiting for the user's yes or no. */
export const devAgentActionSchema = z.object({
  id: z.uuid(),
  toolName: z.string(),
  /** What the card asks: "Delete Groceries, $45.00 on 30 Nov 2026". */
  title: z.string(),
});

const usageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  /** Whole micro-AUD: 1,000,000 = $1. */
  costMicroAud: z.number().int().nonnegative(),
});

/** The SSE events of POST /api/dev/agent, by event name. */
export const devAgentEventSchemas = {
  /** The run was recorded. Sent first. */
  run_started: z.object({ runId: z.uuid() }),
  /** A step finished (step 0 is "Reading your request"). */
  step: devAgentStepSchema,
  /** A piece of the answer, in order. */
  text: z.object({ text: z.string() }),
  /** A risky call is waiting: show its card. */
  approval_needed: devAgentActionSchema,
  /** The run ended. Sent last. */
  done: z.object({
    runId: z.uuid(),
    status: z.enum(["succeeded", "awaiting_approval", "failed", "cancelled"]),
    /** The final answer (already streamed as text), or a plain explanation on failure. */
    answer: z.string(),
    rounds: z.number().int().nonnegative(),
    usage: usageSchema,
    pendingActions: z.array(devAgentActionSchema),
    /** What went wrong, when status isn't succeeded. */
    error: z.string().optional(),
  }),
  /** Something went wrong before or outside the run. Safe to show. */
  error: z.object({ message: z.string() }),
} as const;

export type DevAgentEventName = keyof typeof devAgentEventSchemas;
export type DevAgentEventData<E extends DevAgentEventName> = z.infer<
  (typeof devAgentEventSchemas)[E]
>;
export type DevAgentStep = z.infer<typeof devAgentStepSchema>;
export type DevAgentAction = z.infer<typeof devAgentActionSchema>;

/** POST /api/dev/actions/:id: the user's answer to an approval card. */
export const devActionDecisionSchema = z.object({ decision: z.enum(["approve", "reject"]) });

/** What POST /api/dev/actions/:id returns. */
export const devActionResultSchema = z.object({
  id: z.uuid(),
  status: z.enum(["approved", "rejected", "failed"]),
  title: z.string(),
  /** "Done: Delete Groceries, $45.00 on 30 Nov 2026." */
  message: z.string(),
  entryIds: z.array(z.uuid()),
});

/** GET /api/dev/actions?spaceId=…: the cards still waiting in a Space. */
export const devPendingActionsSchema = z.object({ actions: z.array(devAgentActionSchema) });

export type DevActionResult = z.infer<typeof devActionResultSchema>;
