"use client";

import {
  actionResultSchema,
  applyLiveFeedEvent,
  feedEnded,
  feedFromRun,
  meResponseSchema,
  parseLiveFeedEvent,
  pendingActionListSchema,
  readSseEvents,
  runDetailSchema,
  runListSchema,
  startFeed,
  type FeedState,
  type LiveFeedAction,
  type MeSpace,
  type RunSummary,
} from "@fincanvas/shared";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { StepList, StepPanel } from "./feed-steps";

/** One click away: the Phase 2 and Phase 3 gate prompts. */
const EXAMPLES = [
  "What did I spend on food this month vs last?",
  "How much did I earn in November?",
  "I spent $45 on groceries today",
];

const cents = (microAud: number) => `${(microAud / 10_000).toFixed(2)} cents`;

/** The error message from a JSON reply, or a plain one from the status. */
async function apiError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? `The API answered HTTP ${res.status}.`;
}

type Load =
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "missing" }
  | { kind: "ready"; space: MeSpace }
  | { kind: "error"; message: string };

/** A card's state: waiting for a click, being decided, or decided with the API's message. */
type Card = LiveFeedAction & { outcome?: string; busy?: boolean };

/** One run's feed: its steps, cards, answer and cost. Used live and for old runs. */
function RunFeed({
  feed,
  cards,
  onOpenStep,
  onDecide,
  onRetry,
}: {
  feed: FeedState;
  cards: Card[];
  onOpenStep: (sequence: number) => void;
  onDecide?: (card: Card, decision: "approve" | "reject") => void;
  onRetry?: () => void;
}) {
  return (
    <div className="run-feed">
      {/* Shown the moment Run is pressed: the first reply can take seconds (guide, Phase 3). */}
      {feed.phase === "thinking" && (
        <p className="thinking" aria-live="polite">
          <span className="mark mark-running">…</span> Thinking about your request
        </p>
      )}
      <StepList steps={feed.steps} onOpen={onOpenStep} />

      {cards.map((card) => (
        <div key={card.id} className="card">
          <p>
            <strong>{card.title}?</strong>
          </p>
          {card.outcome ? (
            <p className="muted">{card.outcome}</p>
          ) : onDecide ? (
            <div className="row">
              <button type="button" onClick={() => onDecide(card, "approve")} disabled={card.busy}>
                Approve
              </button>
              <button type="button" onClick={() => onDecide(card, "reject")} disabled={card.busy}>
                Cancel
              </button>
            </div>
          ) : null}
        </div>
      ))}

      {feed.answer && (
        <p className="reply" aria-live="polite">
          {feed.answer}
        </p>
      )}

      {(feed.phase === "failed" || feed.phase === "cancelled") && (
        <div className="failure">
          <p className="status-error">{feed.message}</p>
          {onRetry && (
            <button type="button" onClick={onRetry}>
              Try again
            </button>
          )}
        </div>
      )}

      {feed.usage && feedEnded(feed) && (
        <p className="muted run-cost">
          {feed.usage.inputTokens.toLocaleString("en-AU")} tokens in (
          {feed.usage.cachedInputTokens.toLocaleString("en-AU")} cached),{" "}
          {feed.usage.outputTokens.toLocaleString("en-AU")} out · {cents(feed.usage.costMicroAud)}
        </p>
      )}
    </div>
  );
}

/** One past run, closed by default: "See how I did this" reopens its steps (step 3.6). */
function HistoryItem({
  run,
  onOpenStep,
}: {
  run: RunSummary;
  onOpenStep: (runId: string, sequence: number) => void;
}) {
  const [feed, setFeed] = useState<FeedState | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    if (open) return setOpen(false);
    setOpen(true);
    if (feed) return;
    const res = await fetch(`/api/runs/${run.id}`, { cache: "no-store" });
    if (!res.ok) return setError(await apiError(res));
    setFeed(feedFromRun(runDetailSchema.parse(await res.json())));
  }

  const failed = run.status === "failed" || run.status === "cancelled";
  return (
    <li className="history-item">
      <p className="history-prompt">
        <strong>{run.prompt}</strong>{" "}
        <span className="muted">
          ·{" "}
          {new Date(run.startedAt).toLocaleString("en-AU", {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </span>
      </p>
      {run.answer && (
        <p className={failed ? "status-error" : "history-answer"}>
          {run.answer.length > 240 ? `${run.answer.slice(0, 239)}…` : run.answer}
        </p>
      )}
      <button type="button" className="link-button" onClick={toggle} aria-expanded={open}>
        {open ? "Hide the steps" : "See how I did this"}
      </button>
      {open && error && <p className="status-error">{error}</p>}
      {open && !feed && !error && <p className="muted">Loading…</p>}
      {open && feed && (
        <RunFeed
          feed={{ ...feed, answer: "" }}
          cards={[]}
          onOpenStep={(sequence) => onOpenStep(run.id, sequence)}
        />
      )}
    </li>
  );
}

/**
 * A Space's prompt bar and live feed (Phase 3, steps 3.4 to 3.6): press Run and the steps appear
 * one by one; tap a step to see the entries behind it; a failed run offers "Try again"; past runs
 * keep "See how I did this".
 */
export function SpaceFeed({ spaceId }: { spaceId: string }) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [prompt, setPrompt] = useState(EXAMPLES[0]!);
  const [feed, setFeed] = useState<FeedState | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [history, setHistory] = useState<RunSummary[]>([]);
  const [panel, setPanel] = useState<{ runId: string; sequence: number } | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const refreshHistory = useCallback(async () => {
    const res = await fetch(`/api/spaces/${spaceId}/runs`, { cache: "no-store" });
    if (res.ok) setHistory(runListSchema.parse(await res.json()).runs);
  }, [spaceId]);

  // Who's signed in, and this Space; then its waiting cards and its history.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fetch("/api/me", { signal, cache: "no-store" })
      .then(async (res) => {
        if (res.status === 401) return setLoad({ kind: "signed-out" });
        if (!res.ok) return setLoad({ kind: "error", message: await apiError(res) });
        const space = meResponseSchema.parse(await res.json()).spaces.find((s) => s.id === spaceId);
        if (!space) return setLoad({ kind: "missing" });
        setLoad({ kind: "ready", space });
        const [actions, runs] = await Promise.all([
          fetch(`/api/spaces/${spaceId}/actions`, { signal, cache: "no-store" }),
          fetch(`/api/spaces/${spaceId}/runs`, { signal, cache: "no-store" }),
        ]);
        if (actions.ok) setCards(pendingActionListSchema.parse(await actions.json()).actions);
        if (runs.ok) setHistory(runListSchema.parse(await runs.json()).runs);
      })
      .catch(() => {
        if (!signal.aborted) setLoad({ kind: "error", message: "Couldn't reach the API." });
      });
    return () => controller.abort();
  }, [spaceId]);

  // Stop a run if the user leaves the page.
  useEffect(() => () => controllerRef.current?.abort(), []);

  async function run(text: string) {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setPanel(null);
    // At once: "Thinking about your request", before anything comes back.
    let state = startFeed(text);
    setFeed(state);
    const update = (next: FeedState) => {
      state = next;
      setFeed(next);
    };

    try {
      // fetch + a stream reader, not EventSource: it can POST, and it never reconnects by itself
      // (a reconnect would start, and pay for, a second run).
      const res = await fetch(`/api/spaces/${spaceId}/runs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: text }),
        signal: controller.signal,
        cache: "no-store",
      });
      if (!res.ok || !res.body || !res.headers.get("content-type")?.includes("text/event-stream")) {
        update({ ...state, phase: "failed", message: await apiError(res) });
        return;
      }
      for await (const sse of readSseEvents(res.body)) {
        const event = parseLiveFeedEvent(sse);
        update(applyLiveFeedEvent(state, event));
        if (event.type === "approval_needed") {
          const { id, toolName, title } = event.data;
          setCards((previous) => [...previous.filter((c) => c.id !== id), { id, toolName, title }]);
        }
      }
      if (!feedEnded(state)) {
        update({
          ...state,
          phase: "failed",
          message: "The connection closed before the run finished.",
        });
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      update({
        ...state,
        phase: "failed",
        message: err instanceof Error ? err.message : "Something went wrong.",
      });
    } finally {
      if (!controller.signal.aborted) void refreshHistory();
    }
  }

  async function decide(card: Card, decision: "approve" | "reject") {
    setCards((previous) => previous.map((c) => (c.id === card.id ? { ...c, busy: true } : c)));
    const res = await fetch(`/api/actions/${card.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    const outcome = res.ok
      ? actionResultSchema.parse(await res.json()).message
      : await apiError(res);
    setCards((previous) =>
      previous.map((c) => (c.id === card.id ? { ...c, busy: false, outcome } : c)),
    );
    void refreshHistory();
  }

  if (load.kind === "loading") return <p className="muted">Loading…</p>;
  if (load.kind === "error") return <p className="status-error">{load.message}</p>;
  if (load.kind === "signed-out") {
    return (
      <p>
        <Link href="/sign-in">Sign in</Link> to see this Space.
      </p>
    );
  }
  if (load.kind === "missing") {
    return (
      <p>
        That Space can’t be found. <Link href="/">Back to your Spaces</Link>
      </p>
    );
  }

  const running = feed !== null && !feedEnded(feed);
  const pastRuns = history.filter((r) => r.id !== feed?.runId);
  return (
    <div className={panel ? "feed-layout with-panel" : "feed-layout"}>
      <section className="feed-main">
        <p className="muted">
          <Link href="/">FinCanvas</Link> / Spaces
        </p>
        <h1>{load.space.name}</h1>
        <p className="muted">
          <Link href={`/spaces/${spaceId}/settings`}>Settings</Link>
        </p>
        {load.space.description && <p className="muted">{load.space.description}</p>}

        <form
          className="prompt-bar"
          onSubmit={(event) => {
            event.preventDefault();
            if (prompt.trim()) void run(prompt.trim());
          }}
        >
          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            disabled={running}
            aria-label="What would you like to know or do?"
            placeholder="What would you like to know or do?"
          />
          <button type="submit" disabled={running || !prompt.trim()}>
            {running ? "Working…" : "Run"}
          </button>
        </form>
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

        {feed && (
          <RunFeed
            feed={feed}
            cards={cards}
            onOpenStep={(sequence) => feed.runId && setPanel({ runId: feed.runId, sequence })}
            onDecide={decide}
            onRetry={() => void run(feed.prompt)}
          />
        )}
        {!feed && cards.length > 0 && (
          <RunFeed
            feed={{ ...startFeed(""), phase: "succeeded" }}
            cards={cards}
            onOpenStep={() => {}}
            onDecide={decide}
          />
        )}

        <h2>Earlier</h2>
        {pastRuns.length === 0 ? (
          <p className="muted">Nothing asked here yet.</p>
        ) : (
          <ul className="history">
            {pastRuns.map((r) => (
              <HistoryItem
                key={r.id}
                run={r}
                onOpenStep={(runId, sequence) => setPanel({ runId, sequence })}
              />
            ))}
          </ul>
        )}
      </section>

      {panel && (
        <StepPanel
          key={`${panel.runId}:${panel.sequence}`}
          runId={panel.runId}
          sequence={panel.sequence}
          onClose={() => setPanel(null)}
        />
      )}
    </div>
  );
}
