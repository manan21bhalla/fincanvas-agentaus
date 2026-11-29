/**
 * GET /api/dev/hello — Phase 0 test route.
 *
 * Proves the whole streaming path works before we build on it:
 * browser → Caddy → API → Agentaus (streaming) → API → browser, as Server-Sent Events.
 *
 * TEMPORARY: this calls Agentaus directly with fetch. In Phase 2 every Agentaus call moves
 * into packages/agent (chat, chatStream, extract with retries), and this route will use
 * chatStream from there instead.
 */
import {
  formatSseEvent,
  readSseEvents,
  type DevHelloEventData,
  type DevHelloEventName,
} from "@fincanvas/shared";
import { Router, type Response } from "express";
import type { Env } from "../env";

const TIMEOUT_MS = 60_000;

const PROMPT = "Say hello to FinCanvas in one short, friendly sentence.";

/** Plain-English messages for Agentaus error codes (from the Agentaus docs). */
const STATUS_MESSAGES: Record<number, string> = {
  401: "Agentaus rejected the API key. Check AGENTAUS_API_KEY in apps/api/.env.",
  402: "The Agentaus account is out of credits.",
  406: "Agentaus rejected the request's Accept header.",
  429: "Agentaus rate limit reached. Wait a moment and try again.",
  503: "Agentaus is busy. Try again in a minute.",
};

/** The parts of an OpenAI-style streaming chunk we read. */
interface CompletionChunk {
  choices?: { delta?: { content?: string | null }; message?: { content?: string | null } }[];
  usage?: { prompt_tokens: number; completion_tokens: number } | null;
}

function send<E extends DevHelloEventName>(res: Response, event: E, data: DevHelloEventData<E>) {
  res.write(formatSseEvent(event, JSON.stringify(data)));
}

export function devHelloRouter(env: Env) {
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

    const apiKey = env.AGENTAUS_API_KEY;
    if (!apiKey) {
      send(res, "error", { message: "AGENTAUS_API_KEY is not set in apps/api/.env." });
      res.end();
      return;
    }

    // If the browser closes the page, stop the Agentaus call too, so we don't pay for it.
    const clientGone = new AbortController();
    res.on("close", () => clientGone.abort());

    const started = Date.now();
    let usage: DevHelloEventData<"done">["usage"] = null;

    try {
      const upstream = await fetch(`${env.AGENTAUS_BASE_URL}/api/v1/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          // Agentaus returns 406 for "Accept: text/event-stream" (found by scripts/agentaus-check).
          Accept: "*/*",
        },
        body: JSON.stringify({
          model: "agentaus",
          stream: true,
          reasoning_effort: "low",
          messages: [{ role: "user", content: PROMPT }],
        }),
        signal: AbortSignal.any([clientGone.signal, AbortSignal.timeout(TIMEOUT_MS)]),
      });

      if (!upstream.ok || !upstream.body) {
        // Log the detail for us; send only a safe message to the browser.
        const detail = (await upstream.text()).slice(0, 300);
        console.error(`Agentaus HTTP ${upstream.status}: ${detail}`);
        send(res, "error", {
          message: STATUS_MESSAGES[upstream.status] ?? `Agentaus returned HTTP ${upstream.status}.`,
        });
        return;
      }

      const contentType = upstream.headers.get("content-type") ?? "";
      if (contentType.includes("application/json")) {
        // Agentaus answered with one JSON body instead of a stream: send it as one piece.
        const body = (await upstream.json()) as CompletionChunk;
        const text = body.choices?.[0]?.message?.content;
        if (text) send(res, "delta", { text });
        if (body.usage) usage = pickUsage(body.usage);
      } else {
        for await (const event of readSseEvents(upstream.body)) {
          if (event.data === "[DONE]") break;
          let chunk: CompletionChunk;
          try {
            chunk = JSON.parse(event.data) as CompletionChunk;
          } catch {
            continue; // skip anything that isn't JSON
          }
          const text = chunk.choices?.[0]?.delta?.content;
          if (text) send(res, "delta", { text });
          if (chunk.usage) usage = pickUsage(chunk.usage);
        }
      }

      send(res, "done", { ms: Date.now() - started, usage });
    } catch (err) {
      if (clientGone.signal.aborted) return; // the browser left; nobody to tell
      console.error(err);
      const timedOut = err instanceof Error && err.name === "TimeoutError";
      send(res, "error", {
        message: timedOut
          ? `Agentaus did not answer within ${TIMEOUT_MS / 1000} seconds.`
          : "Could not reach Agentaus. Check AGENTAUS_BASE_URL and your connection.",
      });
    } finally {
      res.end();
    }
  });

  return router;
}

function pickUsage(usage: NonNullable<CompletionChunk["usage"]>) {
  return { prompt_tokens: usage.prompt_tokens, completion_tokens: usage.completion_tokens };
}
