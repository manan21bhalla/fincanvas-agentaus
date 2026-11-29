import { createAuthClient } from "better-auth/react";

/**
 * Better Auth's browser client. It calls our API's /api/auth routes on the same address the page
 * was opened at (Caddy's, http://localhost:8080), so the session cookie just works: no CORS, and
 * the API's origin check sees our own address.
 */
export const authClient = createAuthClient({ basePath: "/api/auth" });

/** Better Auth's error codes, in plain English. Anything else shows Better Auth's own message. */
const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "That email and password don't match. Check them and try again.",
  INVALID_EMAIL: "That doesn't look like an email address.",
  USER_ALREADY_EXISTS: "There's already an account with that email. Try signing in instead.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:
    "There's already an account with that email. Try signing in instead.",
  PASSWORD_TOO_SHORT: "That password is too short.",
  PASSWORD_TOO_LONG: "That password is too long.",
};

export function friendlyAuthError(error: {
  code?: string;
  message?: string;
  status?: number;
}): string {
  if (error.code && MESSAGES[error.code]) return MESSAGES[error.code] as string;
  if (error.status === 429) return "Too many attempts. Wait a minute and try again.";
  if (error.status === 503) return "Login isn't set up on the server yet.";
  return error.message || "Something went wrong. Please try again.";
}
