import { z } from "zod";

/** One of the signed-in user's Spaces, as GET /api/me lists it. */
export const meSpaceSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  /** Template it was made from ("small-business", "overview"...), or null if made from blank. */
  template: z.string().nullable(),
  currency: z.string().length(3),
  /** Ids of the Spaces this one may read (an Overview links to the Spaces it combines). */
  readsSpaceIds: z.array(z.uuid()),
});

/** What GET /api/me returns: who is signed in, and their Spaces (never anyone else's). */
export const meResponseSchema = z.object({
  user: z.object({
    id: z.uuid(),
    name: z.string(),
    email: z.email(),
    /** IANA time zone, e.g. "Australia/Sydney". */
    timeZone: z.string(),
    plan: z.enum(["free", "pro"]),
  }),
  spaces: z.array(meSpaceSchema),
});

export type MeSpace = z.infer<typeof meSpaceSchema>;
export type MeResponse = z.infer<typeof meResponseSchema>;
