import { z } from "zod";

/**
 * The secret in apps/api/.env.example, so a fresh clone can sign in locally without a step.
 * Everyone who reads the repo knows it, so the API refuses it in production.
 */
export const EXAMPLE_AUTH_SECRET = "local-development-only-not-a-real-secret-0000";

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

  // The pooled Postgres connection string (Neon's "-pooler" host). Optional so CI and the
  // Phase 0 routes can run without a database; login needs it.
  DATABASE_URL: z.url().optional(),

  // Login (Better Auth). Off unless both DATABASE_URL and BETTER_AUTH_SECRET are set.
  // The secret signs session cookies: at least 32 random characters, different per environment.
  BETTER_AUTH_SECRET: z.string().min(32, "must be at least 32 characters").optional(),
  // The address people open the app at: Caddy's, not the API's own port, so cookies and the
  // origin check match the browser.
  BETTER_AUTH_URL: z
    .url()
    .default("http://localhost:8080")
    .transform((url) => url.replace(/\/+$/, "")),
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
  if (env.NODE_ENV === "production" && (!env.DATABASE_URL || !env.BETTER_AUTH_SECRET)) {
    // Production without login would serve an app nobody can sign in to: refuse to start.
    throw new Error(
      "Invalid environment variables:\nDATABASE_URL and BETTER_AUTH_SECRET are required in production",
    );
  }
  if (env.NODE_ENV === "production" && env.BETTER_AUTH_SECRET === EXAMPLE_AUTH_SECRET) {
    throw new Error(
      "Invalid environment variables:\nBETTER_AUTH_SECRET is the example from .env.example: " +
        "make a real one for production",
    );
  }
  return {
    ...env,
    ENABLE_DEV_ROUTES: env.ENABLE_DEV_ROUTES ?? env.NODE_ENV !== "production",
  };
}
