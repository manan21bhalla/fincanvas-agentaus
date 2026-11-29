"use client";

import { devHelloEventSchemas, readSseEvents } from "@fincanvas/shared";
import { useEffect, useRef, useState } from "react";

type State =
  | { kind: "idle" }
  | { kind: "streaming" }
  | { kind: "done"; ms: number; tokens: string }
  | { kind: "error"; message: string };

export function HelloStream() {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [reply, setReply] = useState("");
  const controllerRef = useRef<AbortController | null>(null);

  // Stop the stream if the user leaves the page.
  useEffect(() => () => controllerRef.current?.abort(), []);

  async function run() {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setReply("");
    setState({ kind: "streaming" });

    try {
      // fetch + a stream reader, not EventSource: EventSource reconnects on its own,
      // which would silently start (and pay for) a second Agentaus call.
      const res = await fetch("/api/dev/hello", { signal: controller.signal, cache: "no-store" });
      if (!res.ok || !res.body) {
        setState({
          kind: "error",
          message:
            res.status === 404
              ? "The API has dev routes turned off (ENABLE_DEV_ROUTES)."
              : `The API returned HTTP ${res.status}.`,
        });
        return;
      }

      for await (const event of readSseEvents(res.body)) {
        const data: unknown = JSON.parse(event.data);
        if (event.event === "delta") {
          const { text } = devHelloEventSchemas.delta.parse(data);
          setReply((previous) => previous + text);
        } else if (event.event === "done") {
          const { ms, usage } = devHelloEventSchemas.done.parse(data);
          const tokens = usage
            ? `${usage.inputTokens} tokens in (${usage.cachedInputTokens} cached), ` +
              `${usage.outputTokens} out · ${(usage.costMicroAud / 10_000).toFixed(2)} cents`
            : "no token count reported";
          setState({ kind: "done", ms, tokens });
        } else if (event.event === "error") {
          setState({ kind: "error", message: devHelloEventSchemas.error.parse(data).message });
        }
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setState({ kind: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }

  return (
    <section>
      <button type="button" onClick={run} disabled={state.kind === "streaming"}>
        {state.kind === "streaming" ? "Waiting for Agentaus…" : "Say hello to Agentaus"}
      </button>
      <p className="reply" aria-live="polite">
        {reply || <span className="muted">The reply appears here.</span>}
      </p>
      {state.kind === "done" && (
        <p className="status-ok">
          Done in {(state.ms / 1000).toFixed(1)} s · {state.tokens}
        </p>
      )}
      {state.kind === "error" && <p className="status-error">{state.message}</p>}
    </section>
  );
}
