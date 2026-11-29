import express, { type ErrorRequestHandler } from "express";
import { createApiAgentausClient } from "./agentaus";
import { devHelloRouter } from "./dev/hello";
import type { Env } from "./env";
import { healthRouter } from "./routes/health";

/**
 * Build the Express app without starting it, so tests can run it on a random port.
 * Every route lives under /api, because Caddy sends /api/* here and everything else to Next.js.
 */
export function createApp(env: Env) {
  const app = express();

  // Don't advertise the framework in response headers.
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  app.use("/api", healthRouter());

  if (env.ENABLE_DEV_ROUTES) {
    app.use("/api/dev", devHelloRouter(createApiAgentausClient(env)));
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
