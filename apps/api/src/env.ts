import { z } from "zod";

/** A "true"/"false" environment variable. Anything else is an error, so typos don't pass silently. */
const booleanFlag = z.enum(["true", "false"]).transform((value) => value === "true");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),

  // Optional so the server (and CI) can start without a key.
  // Routes that need Agentaus return a clear error when it is missing.
  AGENTAUS_API_KEY: z.string().min(1).optional(),
  AGENTAUS_BASE_URL: z
    .url()
    .default("https://agentaus.com.au")
    .transform((url) => url.replace(/\/+$/, "")),

  ENABLE_DEV_ROUTES: booleanFlag.optional(),

  // Not used until Phase 1 (database).
  DATABASE_URL: z.url().optional(),
});

export type Env = Omit<z.infer<typeof envSchema>, "ENABLE_DEV_ROUTES"> & {
  ENABLE_DEV_ROUTES: boolean;
};

/**
 * Read and check environment variables once, at startup.
 * A bad value stops the server straight away with a clear message,
 * instead of failing later in the middle of a request.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  // Treat empty strings ("KEY=") as missing.
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== ""),
  );
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    throw new Error(`Invalid environment variables:\n${z.prettifyError(result.error)}`);
  }
  const env = result.data;
  return {
    ...env,
    ENABLE_DEV_ROUTES: env.ENABLE_DEV_ROUTES ?? env.NODE_ENV !== "production",
  };
}
