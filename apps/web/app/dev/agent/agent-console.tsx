"use client";

import {
  devActionResultSchema,
  devAgentEventSchemas,
  devPendingActionsSchema,
  meResponseSchema,
  readSseEvents,
  type DevAgentAction,
  type DevAgentEventData,
  type DevAgentStep,
  type MeSpace,
} from "@fincanvas/shared";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

/** The Phase 2 gate prompts, one click away. */
const EXAMPLES = [
  "How much did I earn in November?",
  "I spent $45 on groceries today",
  "Delete the $45 groceries entry I just added",
];

type Load =
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "ready"; spaces: MeSpace[] }
  | { kind: "error"; message: string };

type RunState =
  | { kind: "idle" }
  | { kind: "running"; runId?: string }
  | { kind: "done"; summary: DevAgentEventData<"done"> }
  | { kind: "error"; message: string };

/** A card's state: waiting for a click, being decided, or decided with the API's message. */
type Card = DevAgentAction & { outcome?: string; busy?: boolean };

const cents = (microAud: number) => `${(microAud / 10_000).toFixed(2)} cents`;

/** The error message from a JSON reply, or a plain one from the status. */
async function apiError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  // A bare "Not found" means the route itself is missing: dev routes are off.
  if (res.status === 404 && (!body?.error || body.error === "Not found")) {
    return "The API has dev routes turned off (ENABLE_DEV_ROUTES).";
  }
  return body?.error ?? `The API answered HTTP ${res.status}.`;
}

export function AgentConsole() {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [spaceId, setSpaceId] = useState("");
  const [prompt, setPrompt] = useState(EXAMPLES[0]!);
  const [run, setRun] = useState<RunState>({ kind: "idle" });
  const [steps, setSteps] = useState<DevAgentStep[]>([]);
  const [answer, setAnswer] = useState("");
  const [cards, setCards] = useState<Card[]>([]);
  const controllerRef = useRef<AbortController | null>(null);

  // Who's signed in, and their Spaces.
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/me", { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        if (res.status === 401) return setLoad({ kind: "signed-out" });
        if (!res.ok) return setLoad({ kind: "error", message: await apiError(res) });
        const { spaces } = meResponseSchema.parse(await res.json());
        setLoad({ kind: "ready", spaces });
        setSpaceId((current) => current || spaces[0]?.id || "");
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setLoad({ kind: "error", message: "Couldn't reach the API." });
      });
    return () => controller.abort();
  }, []);

  // Cards still waiting in the chosen Space (for example after a page reload).
  useEffect(() => {
    if (!spaceId) return;
    const controller = new AbortController();
    fetch(`/api/dev/actions?spaceId=${spaceId}`, { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        if (res.ok) setCards(devPendingActionsSchema.parse(await res.json()).actions);
      })
      .catch(() => {
        // Not fatal: the cards from this page's own runs still appear.
      });
    return () => controller.abort();
  }, [spaceId]);

  // Stop a run if the user leaves the page.
  useEffect(() => () => controllerRef.current?.abort(), []);

  async function start() {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setSteps([]);
    setAnswer("");
    setRun({ kind: "running" });

    try {
      // fetch + a stream reader, not EventSource: it can POST, and it never reconnects by itself
      // (a reconnect would start, and pay for, a second run).
      const res = await fetch("/api/dev/agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ spaceId, prompt }),
        signal: controller.signal,
        cache: "no-store",
      });
      if (!res.ok || !res.body || !res.headers.get("content-type")?.includes("text/event-stream")) {
        setRun({ kind: "error", message: await apiError(res) });
        return;
      }

      for await (const event of readSseEvents(res.body)) {
        const data: unknown = JSON.parse(event.data);
        switch (event.event) {
          case "run_started":
            setRun({ kind: "running", runId: devAgentEventSchemas.run_started.parse(data).runId });
            break;
          case "step": {
            const step = devAgentEventSchemas.step.parse(data);
            setSteps((previous) => [...previous, step]);
            break;
          }
          case "text":
            setAnswer((previous) => previous + devAgentEventSchemas.text.parse(data).text);
            break;
          case "approval_needed": {
            const card = devAgentEventSchemas.approval_needed.parse(data);
            setCards((previous) => [...previous.filter((c) => c.id !== card.id), card]);
            break;
          }
          case "done": {
            const summary = devAgentEventSchemas.done.parse(data);
            // The streamed text may carry trailing blank lines; the saved answer is trimmed.
            setAnswer(summary.answer);
            setRun({ kind: "done", summary });
            break;
          }
          case "error":
            setRun({ kind: "error", message: devAgentEventSchemas.error.parse(data).message });
            break;
        }
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setRun({ kind: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }

  async function decide(card: Card, decision: "approve" | "reject") {
    setCards((previous) => previous.map((c) => (c.id === card.id ? { ...c, busy: true } : c)));
    const res = await fetch(`/api/dev/actions/${card.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    const outcome = res.ok
      ? devActionResultSchema.parse(await res.json()).message
      : await apiError(res);
    setCards((previous) =>
      previous.map((c) => (c.id === card.id ? { ...c, busy: false, outcome } : c)),
    );
  }

  if (load.kind === "loading") return <p className="muted">Checking who’s signed in…</p>;
  if (load.kind === "error") return <p className="status-error">{load.message}</p>;
  if (load.kind === "signed-out") {
    return (
      <p>
        <Link href="/sign-in">Sign in</Link> first (for example as Maya, from the demo data).
      </p>
    );
  }
  if (load.spaces.length === 0) return <p className="muted">You don’t have any Spaces yet.</p>;

  const running = run.kind === "running";
  return (
    <section className="agent">
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
      >
        <label>
          Space
          <select value={spaceId} onChange={(e) => setSpaceId(e.target.value)} disabled={running}>
            {load.spaces.map((space) => (
              <option key={space.id} value={space.id}>
                {space.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Prompt
          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            disabled={running}
          />
        </label>
        <div className="row">
          {EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              className="chip"
              onClick={() => setPrompt(example)}
              disabled={running}
            >
              {example}
            </button>
          ))}
        </div>
        <button type="submit" disabled={running || !prompt.trim()}>
          {running ? "Running…" : "Run"}
        </button>
      </form>

      <h2>Steps</h2>
      {steps.length === 0 ? (
        <p className="muted">{running ? "Thinking about your request…" : "Steps appear here."}</p>
      ) : (
        <ol className="steps">
          {steps.map((step) => (
            <li key={step.sequence} className={step.status === "failed" ? "status-error" : ""}>
              {step.label}{" "}
              <span className="muted">
                · {step.status === "failed" ? "failed" : "done"} in {step.durationMs} ms
                {step.toolName ? ` · ${step.toolName}` : ""}
                {step.entryIds.length
                  ? ` · ${step.entryIds.length} ${step.entryIds.length === 1 ? "entry" : "entries"}`
                  : ""}
              </span>
            </li>
          ))}
        </ol>
      )}

      {cards.length > 0 && (
        <>
          <h2>Waiting for you</h2>
          {cards.map((card) => (
            <div key={card.id} className="card">
              <p>
                <strong>{card.title}?</strong>
              </p>
              {card.outcome ? (
                <p className="muted">{card.outcome}</p>
              ) : (
                <div className="row">
                  <button
                    type="button"
                    onClick={() => decide(card, "approve")}
                    disabled={card.busy}
                  >
                    Approve
                  </button>
                  <button type="button" onClick={() => decide(card, "reject")} disabled={card.busy}>
                    Cancel
                  </button>
                </div>
              )}
            </div>
          ))}
        </>
      )}

      <h2>Answer</h2>
      <p className="reply" aria-live="polite">
        {answer || <span className="muted">The answer appears here.</span>}
      </p>

      {run.kind === "done" && (
        <p className={run.summary.status === "failed" ? "status-error" : "status-ok"}>
          {run.summary.status.replace("_", " ")} · {run.summary.rounds} rounds ·{" "}
          {run.summary.usage.inputTokens} tokens in ({run.summary.usage.cachedInputTokens} cached),{" "}
          {run.summary.usage.outputTokens} out · {cents(run.summary.usage.costMicroAud)}
          <br />
          <span className="muted">Run {run.summary.runId}</span>
        </p>
      )}
      {run.kind === "error" && <p className="status-error">{run.message}</p>}
    </section>
  );
}
