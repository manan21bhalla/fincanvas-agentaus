/** Shapes of the Space endpoints (Phase 4). */
import { z } from "zod";
import { TEMPLATE_SLUGS } from "./templates";

/**
 * POST /api/spaces, two ways:
 *
 * - `{ blueprint }`: any blueprint, e.g. a template the user customised in the picker (4.4), or
 *   one the AI wrote (4.5). Checked by the server with spaceBlueprintSchema; typed loosely here so
 *   a bad one gets the full list of problems back, not a generic 400.
 * - `{ template, name, target?, gst_registered? }`: a template as it is (4.3).
 */
export const createSpaceRequestSchema = z.union([
  z.strictObject({ blueprint: z.record(z.string(), z.unknown()) }),
  z.strictObject({
    template: z.enum(TEMPLATE_SLUGS),
    name: z.string().trim().min(1).max(60),
    /** The goal's amount, for templates that have one ("2500"). */
    target: z.string().trim().min(1).max(20).optional(),
    gst_registered: z.boolean().optional(),
  }),
]);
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

/** GET /api/templates: what the picker (4.4) shows for each template. */
export const templateSummarySchema = z.object({
  slug: z.enum(TEMPLATE_SLUGS),
  title: z.string(),
  description: z.string(),
  defaultName: z.string(),
  /** Present when the template has a goal: the question the picker asks for its amount. */
  target: z.object({ question: z.string(), example: z.string() }).optional(),
  asksGst: z.boolean(),
});
export type TemplateSummary = z.infer<typeof templateSummarySchema>;

export const templatesResponseSchema = z.object({ templates: z.array(templateSummarySchema) });
export type TemplatesResponse = z.infer<typeof templatesResponseSchema>;

/** POST /api/spaces/draft (4.5): a sentence describing the Space. */
export const draftSpaceRequestSchema = z.strictObject({
  sentence: z.string().trim().min(1, "Describe the Space in a sentence").max(500),
});
export type DraftSpaceRequest = z.infer<typeof draftSpaceRequestSchema>;

/**
 * The proposed blueprint. Nothing is created yet: the picker shows it in the customise step, and
 * the user creates it with POST /api/spaces.
 */
export const draftSpaceResponseSchema = z.object({
  blueprint: z.record(z.string(), z.unknown()),
  template: z.enum(TEMPLATE_SLUGS).nullable(),
  /** True when the AI couldn't shape it and a blank Space is offered instead. */
  fallback: z.boolean(),
  note: z.string().optional(),
  /** What drafting cost, in micro-dollars (1,000,000 = AUD $1.00). */
  costMicroAud: z.int(),
});
export type DraftSpaceResponse = z.infer<typeof draftSpaceResponseSchema>;

/** GET and PUT /api/spaces/:spaceId/links (4.7b): which of the user's Spaces this one reads. */
export const spaceLinksResponseSchema = z.object({
  space: z.object({ id: z.uuid(), name: z.string() }),
  /** Every other Space the user has, ticked when this Space reads it. */
  choices: z.array(z.object({ id: z.uuid(), name: z.string(), linked: z.boolean() })),
});
export type SpaceLinksResponse = z.infer<typeof spaceLinksResponseSchema>;

/** PUT /api/spaces/:spaceId/links: the full set of Spaces to read (replaces what was there). */
export const updateSpaceLinksRequestSchema = z.strictObject({
  readsSpaceIds: z.array(z.uuid()).max(50),
});
export type UpdateSpaceLinksRequest = z.infer<typeof updateSpaceLinksRequestSchema>;
