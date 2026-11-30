import { z } from "zod";

/**
 * The live feed's events (Phase 3, step 3.1): what the server streams while a run works, so the
 * user watches each step appear ("Pulling October sales… Calculating the change… Done.") and can
 * tap one to see the data behind it.
 *
 * The engine emits exactly these (runAgent's onEvent), the API streams them as SSE with the
 * event name as the SSE `event:` field and the data as JSON (step 3.2), and the web app parses
 * them with these same schemas, so all three always agree.
 *
 * Every label and summary is written by our code, never by the AI: short, consistent, honest.
 */

const uuid = z.uuid();
const count = z.number().int().nonnegative();

/** Token counts and cost so far, as packages/agent reports them. */
export const liveFeedUsageSchema = z.object({
  inputTokens: count,
  /** The part of inputTokens Agentaus served from its cache (priced lower, $0 today). */
  cachedInputTokens: count,
  outputTokens: count,
  /** Whole micro-AUD: 1,000,000 = $1.00. */
  costMicroAud: count,
});

/** A risky action waiting for the user's yes or no (step 2.5). */
export const liveFeedActionSchema = z.object({
  id: uuid,
  toolName: z.string(),
  /** What the approval card asks, written by our code: "Delete Groceries, $45.00 on 30 Nov 2026". */
  title: z.string(),
});

export const liveFeedEventSchemas = {
  /**
   * The run was recorded. Always first. Not in the guide's list: the feed needs the run's id to
   * reopen its steps later ("See how I did this").
   */
  run_started: z.object({ runId: uuid }),

  /** A step began. Step 0 is "Reading your request", from the moment the run starts. */
  step_started: z.object({
    sequence: count,
    /** Plain English, from the tool's label template: "Pulling income for November 2026". */
    label: z.string(),
    /** The tool it runs, or null for steps that aren't tool calls (step 0). */
    toolName: z.string().nullable(),
  }),

  /** A step ended, with a short result summary. */
  step_finished: z.object({
    sequence: count,
    /** Usually the label it started with; can be more exact now the step is done. */
    label: z.string(),
    toolName: z.string().nullable(),
    status: z.enum(["succeeded", "failed"]),
    /** One short line, written by our code: "$13,039.50 from 11 entries", "Saved 1 entry". */
    summary: z.string(),
    /** Ids of the entries behind the step's figures: what tapping the step lists. */
    entryIds: z.array(uuid),
    durationMs: count,
  }),

  /** A piece of the AI's answer, in order, as it streams. */
  text_delta: z.object({ text: z.string() }),

  /** A risky call is waiting: show its approval card. */
  approval_needed: liveFeedActionSchema.extend({
    /** The step that asked for it. */
    sequence: count,
  }),

  /** A chart, document or other card appeared on a board (from Phase 6). */
  card_created: z.object({
    cardId: uuid,
    boardId: uuid,
    cardType: z.enum(["chart", "number", "note", "document", "task_list", "goal"]),
    /** What the card is called on the board: "Sales this year". */
    title: z.string(),
  }),

  /** The run answered. Always last when it worked. */
  run_finished: z.object({
    runId: uuid,
    /** "awaiting_approval": answered, but an action still waits for the user. */
    status: z.enum(["succeeded", "awaiting_approval"]),
    /** The whole answer, trimmed (the text_delta pieces joined, as saved). */
    answer: z.string(),
    /** Model calls made. */
    rounds: count,
    usage: liveFeedUsageSchema,
    pendingActions: z.array(liveFeedActionSchema),
  }),

  /** The run stopped without an answer. Always last when it didn't work. */
  run_failed: z.object({
    runId: uuid,
    status: z.enum(["failed", "cancelled"]),
    /** What the user is told, in plain English: "Sorry, I couldn't finish that. …" */
    message: z.string(),
    /** The step that failed, if one did, so the feed can mark it red. */
    failedSequence: count.nullable(),
    rounds: count,
    usage: liveFeedUsageSchema,
    pendingActions: z.array(liveFeedActionSchema),
  }),
} as const;

export type LiveFeedEventName = keyof typeof liveFeedEventSchemas;
export type LiveFeedEventData<E extends LiveFeedEventName> = z.infer<
  (typeof liveFeedEventSchemas)[E]
>;

/** One event, as the engine emits it and the web app handles it. */
export type LiveFeedEvent = {
  [E in LiveFeedEventName]: { type: E; data: LiveFeedEventData<E> };
}[LiveFeedEventName];

export const LIVE_FEED_EVENT_NAMES = Object.keys(liveFeedEventSchemas) as LiveFeedEventName[];

export type LiveFeedUsage = z.infer<typeof liveFeedUsageSchema>;
export type LiveFeedAction = z.infer<typeof liveFeedActionSchema>;

function isEventName(name: string): name is LiveFeedEventName {
  return Object.hasOwn(liveFeedEventSchemas, name);
}

/**
 * Read one SSE event (from readSseEvents) as a live feed event. Throws if the name is unknown
 * or the data doesn't match, so a client never acts on something it doesn't understand.
 */
export function parseLiveFeedEvent(event: { event: string; data: string }): LiveFeedEvent {
  if (!isEventName(event.event)) throw new Error(`Unknown live feed event "${event.event}"`);
  const data: unknown = JSON.parse(event.data);
  return {
    type: event.event,
    data: liveFeedEventSchemas[event.event].parse(data),
  } as LiveFeedEvent;
}
