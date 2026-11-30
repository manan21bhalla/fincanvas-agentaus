import type { AgentausClient } from "@fincanvas/agent";
import type { Db } from "@fincanvas/db";
import { toNodeHandler } from "better-auth/node";
import express, { type ErrorRequestHandler } from "express";
import { createApiAgentausClient } from "./agentaus";
import type { Auth } from "./auth";
import { devHelloRouter } from "./dev/hello";
import type { Env } from "./env";
import { healthRouter } from "./routes/health";
import { meRouter } from "./routes/me";
import { runsRouter } from "./routes/runs";
import { spacesRouter } from "./routes/spaces";

/** Things the app uses that are built outside it, so tests can swap them. */
export interface AppServices {
  /** Login. Undefined when DATABASE_URL or BETTER_AUTH_SECRET isn't set. */
  auth?: Auth;
  /** The database. Undefined when DATABASE_URL isn't set. */
  db?: Db;
  /** The Agentaus client. Built from the env when not given; tests pass a fake. */
  agentaus?: AgentausClient;
}

/**
 * Build the Express app without starting it, so tests can run it on a random port.
 * Every route lives under /api, because Caddy sends /api/* here and everything else to Next.js.
 */
export function createApp(env: Env, services: AppServices = {}) {
  const app = express();

  // Don't advertise the framework in response headers.
  app.disable("x-powered-by");

  // Login routes come first: Better Auth reads the request body itself, and express.json()
  // running before it makes sign-in requests hang.
  if (services.auth) {
    app.all("/api/auth/*splat", toNodeHandler(services.auth));
  } else {
    app.all("/api/auth/*splat", (_req, res) => {
      res.status(503).json({
        error: "Login isn't set up on this server: set DATABASE_URL and BETTER_AUTH_SECRET.",
      });
    });
  }

  app.use(express.json({ limit: "1mb" }));

  app.use("/api", healthRouter());
  app.use("/api", meRouter(services.auth, services.db));
  const agentaus = services.agentaus ?? createApiAgentausClient(env);
  app.use("/api", spacesRouter(services.auth, services.db, agentaus));
  app.use("/api", runsRouter(services.auth, services.db, agentaus));

  if (env.ENABLE_DEV_ROUTES) {
    app.use("/api/dev", devHelloRouter(agentaus));
  }

  // Unknown /api routes get JSON, not Express's HTML page.
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  // Last-resort error handler. Express 5 also catches errors thrown in async routes.
  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    console.error(err);
    if (res.headersSent) {
      res.end();
      return;
    }
    res.status(500).json({ error: "Something went wrong" });
  };
  app.use(onError);

  return app;
}
