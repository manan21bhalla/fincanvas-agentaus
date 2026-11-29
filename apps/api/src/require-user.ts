import { fromNodeHeaders } from "better-auth/node";
import type { RequestHandler, Response } from "express";
import type { Auth } from "./auth";

/** The signed-in person, as every protected route sees them. */
export interface SignedInUser {
  id: string;
  name: string;
  email: string;
}

/**
 * Only lets signed-in people through. Reads the session cookie through Better Auth, which checks
 * it against the sessions table, then hands the user to the route (read it with signedInUser).
 *
 *   router.get("/me", requireUser(auth), handler)
 *
 * Not signed in: 401. Login not set up on this server: 503.
 */
export function requireUser(auth: Auth | undefined): RequestHandler {
  return async (req, res, next) => {
    if (!auth) {
      res.status(503).json({
        error: "Login isn't set up on this server: set DATABASE_URL and BETTER_AUTH_SECRET.",
      });
      return;
    }
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) {
      res.status(401).json({ error: "Please sign in to continue." });
      return;
    }
    const user: SignedInUser = {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
    };
    res.locals.user = user;
    next();
  };
}

/** The user requireUser let through. Throws if a route forgot requireUser, so that's caught early. */
export function signedInUser(res: Response): SignedInUser {
  const user = res.locals.user as SignedInUser | undefined;
  if (!user) throw new Error("signedInUser() called on a route without requireUser()");
  return user;
}
