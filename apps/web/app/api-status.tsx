"use client";

import { healthResponseSchema } from "@fincanvas/shared";
import { useEffect, useState } from "react";

type Status = "checking" | "ok" | "down";

/** Shows whether the browser can reach the API through the same domain (/api/*). */
export function ApiStatus() {
  const [status, setStatus] = useState<Status>("checking");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/health", { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        healthResponseSchema.parse(await res.json());
        setStatus("ok");
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("down");
      });
    return () => controller.abort();
  }, []);

  if (status === "checking") return <p className="muted">Checking the API…</p>;
  if (status === "ok") return <p className="status-ok">API: connected</p>;
  return (
    <p className="status-error">
      API: not reachable. Is <code>pnpm dev</code> running, and did you open the site through Caddy
      (http://localhost:8080)?
    </p>
  );
}
