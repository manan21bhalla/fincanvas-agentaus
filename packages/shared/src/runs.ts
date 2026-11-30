import { z } from "zod";
import { liveFeedActionSchema, liveFeedUsageSchema } from "./live-feed";

/**
 * The run endpoints (Phase 3, step 3.2) and what they return. Starting a run streams its live
 * feed events (see live-feed.ts); these are the other shapes: the run history, one run with its
 * steps, one step with the entries behind it, and the approval cards.
 */

/** Longest prompt the API accepts (the same limit as the engine's). */
export const MAX_PROMPT_LENGTH = 4000;

/** POST /api/spaces/:spaceId/runs */
export const startRunRequestSchema = z.object({
  prompt: z.string().trim().min(1, "Type a prompt").max(MAX_PROMPT_LENGTH),
});

export const runStatusSchema = z.enum([
  "running",
  "awaiting_approval",
  "succeeded",
  "failed",
  "cancelled",
]);

/** One step of a saved run, as the feed shows it again later. */
export const runStepSchema = z.object({
  sequence: z.number().int().nonnegative(),
  label: z.string(),
  /** Null for steps saved before summaries were recorded. */
  summary: z.string().nullable(),
  toolName: z.string().nullable(),
  status: z.enum(["running", "succeeded", "failed"]),
  /** How many entries are behind the step: what tapping it lists. */
  entryCount: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative().nullable(),
});

/** One run in a Space's history (GET /api/spaces/:spaceId/runs). */
export const runSummarySchema = z.object({
  id: z.uuid(),
  prompt: z.string(),
  status: runStatusSchema,
  /** The AI's answer, or the plain explanation when the run failed. Null if there's none. */
  answer: z.string().nullable(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  usage: liveFeedUsageSchema,
  stepCount: z.number().int().nonnegative(),
});

export const runListSchema = z.object({ runs: z.array(runSummarySchema) });

/** One run with its steps (GET /api/runs/:runId): "See how I did this". */
export const runDetailSchema = runSummarySchema.extend({
  /** What went wrong, in plain English, when the run failed. */
  error: z.string().nullable(),
  steps: z.array(runStepSchema),
  /** Approval cards from this run still waiting for the user. */
  pendingActions: z.array(liveFeedActionSchema),
});

/** An entry behind a step, as the side panel lists it. */
export const stepEntrySchema = z.object({
  id: z.uuid(),
  /** "2026-11-24" */
  date: z.iso.date(),
  type: z.enum(["income", "expense", "transfer"]),
  description: z.string(),
  /** Formatted by our code: "$45.20". */
  amount: z.string(),
  category: z.string().nullable(),
  contact: z.string().nullable(),
  /** Where it came from: typed, receipt, payslip, invoice, AI, import. */
  source: z.enum(["manual", "receipt", "payslip", "invoice", "ai", "import"]),
  /** The receipt, payslip or invoice it came from, if any. */
  document: z
    .object({
      id: z.uuid(),
      type: z.string(),
      /** "INV-0042", or null for documents without a number (receipts). */
      number: z.string().nullable(),
      /** What the link says: "Invoice INV-0042", "Receipt". */
      label: z.string(),
    })
    .nullable(),
  /** True if it has been deleted since the step ran. */
  deleted: z.boolean(),
});

/** One step with everything behind it (GET /api/runs/:runId/steps/:sequence): the side panel. */
export const stepDetailSchema = runStepSchema.extend({
  runId: z.uuid(),
  /** The filter the AI asked for, exactly as sent (checked by our code). Null for step 0. */
  input: z.unknown(),
  /** What our code returned: the totals, or { error }. */
  output: z.unknown(),
  entries: z.array(stepEntrySchema),
});

/** GET /api/spaces/:spaceId/actions: the approval cards still waiting in a Space. */
export const pendingActionListSchema = z.object({ actions: z.array(liveFeedActionSchema) });

/** POST /api/actions/:actionId: the user's answer to an approval card. */
export const actionDecisionSchema = z.object({ decision: z.enum(["approve", "reject"]) });

/** What POST /api/actions/:actionId returns. */
export const actionResultSchema = z.object({
  id: z.uuid(),
  status: z.enum(["approved", "rejected", "failed"]),
  title: z.string(),
  /** "Done: Delete Groceries, $45.00 on 30 Nov 2026." */
  message: z.string(),
  entryIds: z.array(z.uuid()),
});

export type RunStatus = z.infer<typeof runStatusSchema>;
export type RunStep = z.infer<typeof runStepSchema>;
export type RunSummary = z.infer<typeof runSummarySchema>;
export type RunDetail = z.infer<typeof runDetailSchema>;
export type StepEntry = z.infer<typeof stepEntrySchema>;
export type StepDetail = z.infer<typeof stepDetailSchema>;
export type ActionResult = z.infer<typeof actionResultSchema>;
