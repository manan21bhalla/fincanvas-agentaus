/** Shapes of the Space endpoints (Phase 4). */
import { z } from "zod";

/**
 * POST /api/spaces. The blueprint is checked by the server with spaceBlueprintSchema; it's typed
 * loosely here so a bad one gets the full list of problems back, not a generic 400.
 */
export const createSpaceRequestSchema = z.strictObject({
  blueprint: z.record(z.string(), z.unknown()),
});
export type CreateSpaceRequest = z.infer<typeof createSpaceRequestSchema>;

export const createSpaceResponseSchema = z.object({
  space: z.object({ id: z.uuid(), name: z.string() }),
  created: z.object({
    categories: z.int(),
    boards: z.int(),
    cards: z.int(),
    charts: z.int(),
    folders: z.int(),
    goals: z.int(),
    tasks: z.int(),
    memories: z.int(),
    linksOut: z.int(),
    addedToOverviews: z.int(),
  }),
});
export type CreateSpaceResponse = z.infer<typeof createSpaceResponseSchema>;

/** 400 from POST /api/spaces when the blueprint fails its checks: one line per problem. */
export const blueprintProblemsSchema = z.object({
  error: z.string(),
  problems: z.array(z.string()),
});
export type BlueprintProblems = z.infer<typeof blueprintProblemsSchema>;
