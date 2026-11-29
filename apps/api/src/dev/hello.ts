/**
 * GET /api/dev/hello — Phase 0 test route.
 *
 * Proves the whole streaming path works:
 * browser → Caddy → API → packages/agent chatStream → Agentaus → API → browser, as SSE.
 * Goes through the shared Agentaus client, so it gets the same retries, timeout, 402 alert
 * and cost as every other call.
 */
import { AgentausError, type AgentausClient } from "@fincanvas/agent";
import { formatSseEvent, type DevHelloEventData, type DevHelloEventName } from "@fincanvas/shared";
import { Router, type Response } from "express";

const PROMPT = "Say hello to FinCanvas in one short, friendly sentence.";

function send<E extends DevHelloEventName>(res: Response, event: E, data: DevHelloEventData<E>) {
  res.write(formatSseEvent(event, JSON.stringify(data)));
}

/** A message that is safe to show in the browser, with a setup hint where one helps. */
function browserMessage(err: unknown): string {
  if (!(err instanceof AgentausError)) return "Something went wrong talking to Agentaus.";
  if (err.code === "unauthorized") return `${err.message} Check AGENTAUS_API_KEY in apps/api/.env.`;
  if (err.code === "unreachable")
    return `${err.message} Check AGENTAUS_BASE_URL and your connection.`;
  return err.message;
}

export function devHelloRouter(agentaus: AgentausClient | undefined) {
  const router = Router();

  router.get("/hello", async (_req, res) => {
    res.status(200).set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Tells proxies (Nginx and friends) not to buffer the stream.
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();

    if (!agentaus) {
      send(res, "error", { message: "AGENTAUS_API_KEY is not set in apps/api/.env." });
      res.end();
      return;
    }

    // If the browser closes the page, stop the Agentaus call too, so we don't pay for it.
    const clientGone = new AbortController();
    res.on("close", () => clientGone.abort());
    const started = Date.now();

    try {
      for await (const event of agentaus.chatStream(
        { messages: [{ role: "user", content: PROMPT }], reasoning_effort: "low" },
        { signal: clientGone.signal },
      )) {
        if (event.type === "text") send(res, "delta", { text: event.text });
        if (event.type === "done") {
          send(res, "done", { ms: Date.now() - started, usage: event.response.usage });
        }
      }
    } catch (err) {
      if (clientGone.signal.aborted) return; // the browser left; nobody to tell
      // Log the detail for us; send only a safe message to the browser.
      console.error(
        err instanceof AgentausError ? `${err.code}: ${err.detail ?? err.message}` : err,
      );
      send(res, "error", { message: browserMessage(err) });
    } finally {
      res.end();
    }
  });

  return router;
}
