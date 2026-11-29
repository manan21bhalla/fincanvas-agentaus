import { z } from "zod";

/** What GET /api/health returns. The API builds it, the web app reads it. */
export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("api"),
  time: z.iso.datetime(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
