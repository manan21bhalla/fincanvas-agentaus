import { z } from "zod";

/**
 * What we accept back from Agentaus. Agentaus is outside our code, so every reply is checked.
 * Loose objects keep unknown fields, so an assistant message (and its tool calls) can be
 * echoed back to the API exactly as received.
 */

export const usageSchema = z.object({
  prompt_tokens: z.number().int().nonnegative(),
  completion_tokens: z.number().int().nonnegative(),
  /** How many input tokens came from Agentaus's cache (charged at the cached price). */
  prompt_tokens_details: z
    .object({ cached_tokens: z.number().int().nonnegative().nullish() })
    .nullish(),
});

const toolCallSchema = z.looseObject({
  id: z.string(),
  type: z.literal("function"),
  function: z.looseObject({ name: z.string(), arguments: z.string() }),
});

/** A non-streaming chat completion. */
export const chatResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.looseObject({
          role: z.literal("assistant"),
          content: z
            .string()
            .nullish()
            .transform((content) => content ?? null),
          tool_calls: z.array(toolCallSchema).optional(),
        }),
        finish_reason: z.string(),
      }),
    )
    .min(1),
  usage: usageSchema.nullish(),
});

/**
 * One streamed chunk (OpenAI format). Everything is optional: a chunk may carry text,
 * pieces of tool calls, the finish reason, or only usage (the last chunk).
 */
export const streamChunkSchema = z.object({
  choices: z
    .array(
      z.object({
        delta: z
          .object({
            content: z.string().nullish(),
            tool_calls: z
              .array(
                z.object({
                  /** Which tool call this piece belongs to, when one reply has several. */
                  index: z.number().int().nonnegative().nullish(),
                  id: z.string().nullish(),
                  function: z
                    .object({ name: z.string().nullish(), arguments: z.string().nullish() })
                    .nullish(),
                }),
              )
              .nullish(),
          })
          .nullish(),
        finish_reason: z.string().nullish(),
      }),
    )
    .nullish(),
  usage: usageSchema.nullish(),
  /** Some servers report a failure in the middle of a stream like this. */
  error: z.unknown().optional(),
});
