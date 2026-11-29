import { z } from "zod";

/**
 * Events streamed by GET /api/dev/hello, the Phase 0 test route that proves
 * browser → API → Agentaus → API → browser streaming works end to end.
 */
export const devHelloEventSchemas = {
  /** A piece of the reply text, in order. */
  delta: z.object({ text: z.string() }),
  /** The reply finished. */
  done: z.object({
    ms: z.number().int().nonnegative(),
    /** Token counts and cost, as packages/agent reports them. Null if Agentaus didn't say. */
    usage: z
      .object({
        inputTokens: z.number().int().nonnegative(),
        cachedInputTokens: z.number().int().nonnegative(),
        outputTokens: z.number().int().nonnegative(),
        /** Whole micro-AUD: 1,000,000 = $1. */
        costMicroAud: z.number().int().nonnegative(),
      })
      .nullable(),
  }),
  /** Something went wrong. The message is safe to show in the browser. */
  error: z.object({ message: z.string() }),
} as const;

export type DevHelloEventName = keyof typeof devHelloEventSchemas;
export type DevHelloEventData<E extends DevHelloEventName> = z.infer<
  (typeof devHelloEventSchemas)[E]
>;
