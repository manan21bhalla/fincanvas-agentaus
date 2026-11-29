/**
 * Login, with Better Auth. Sessions live in our own Postgres (the sessions table), never with a
 * hosted auth service, so personal data stays in Australia.
 *
 * Routes (all under /api/auth, mounted in app.ts):
 *   POST /api/auth/sign-up/email   { name, email, password }  → creates the user, signs them in
 *   POST /api/auth/sign-in/email   { email, password }        → sets the session cookie
 *   POST /api/auth/sign-out                                   → ends the session
 *   GET  /api/auth/get-session                                → the signed-in user, or null
 */
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import type { Db } from "@fincanvas/db";
import type { Env } from "./env";

/** Shortest password we accept. Long beats complicated, so no other rules. */
export const MIN_PASSWORD_LENGTH = 10;

export interface AuthSettings {
  /** Signs session cookies. At least 32 random characters. */
  secret: string;
  /** Where people open the app (Caddy's address), e.g. http://localhost:8080. */
  baseURL: string;
  production: boolean;
}

export function authSettings(env: Env): AuthSettings | undefined {
  if (!env.DATABASE_URL || !env.BETTER_AUTH_SECRET) return undefined;
  return {
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    production: env.NODE_ENV === "production",
  };
}

/**
 * Build the auth instance. `database` is the Prisma adapter in the app; tests can pass Better
 * Auth's in-memory adapter to check the whole sign-up and sign-in flow without Postgres.
 */
export function createAuth(settings: AuthSettings, database: BetterAuthOptions["database"]) {
  return betterAuth({
    appName: "FinCanvas",
    baseURL: settings.baseURL,
    basePath: "/api/auth",
    secret: settings.secret,
    database,
    // Only the app's own address may send sign-in requests with cookies (stops CSRF).
    trustedOrigins: [settings.baseURL],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: 128,
      // Signing up signs you in. Email verification arrives with email sending (Phase 7).
      autoSignIn: true,
      requireEmailVerification: false,
    },
    session: {
      // A session lasts 30 days and is extended once a day while it's being used.
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
    },
    advanced: {
      // Always check that sign-in requests come from our own address (CSRF protection).
      // Better Auth turns this off by itself when it detects a test run; setting it here
      // means the tests check exactly what production does.
      disableOriginCheck: false,
      // Leave ids to Prisma, which makes UUIDv7 like every other table.
      database: { generateId: "uuid" },
      // HTTPS-only cookies in production; plain http://localhost works in development.
      useSecureCookies: settings.production,
      cookiePrefix: "fincanvas",
    },
    // Repeated failed sign-ins are slowed down. Better Auth only enforces this in production.
    rateLimit: { enabled: settings.production, window: 60, max: 30 },
    // Better Auth's anonymous usage reporting is opt-in; keep it off so nothing leaves Australia.
    telemetry: { enabled: false },
  });
}

/** The auth instance used by the app, on our Postgres through Prisma. */
export function createDbAuth(settings: AuthSettings, db: Db) {
  return createAuth(settings, prismaAdapter(db, { provider: "postgresql" }));
}

export type Auth = ReturnType<typeof createAuth>;
