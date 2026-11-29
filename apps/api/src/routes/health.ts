import { type HealthResponse } from "@fincanvas/shared";
import { Router } from "express";

/** GET /api/health: answers when the API is up. Used by the web app, Caddy and hosting checks. */
export function healthRouter() {
  const router = Router();

  router.get("/health", (_req, res) => {
    const body: HealthResponse = { status: "ok", service: "api", time: new Date().toISOString() };
    res.json(body);
  });

  return router;
}
