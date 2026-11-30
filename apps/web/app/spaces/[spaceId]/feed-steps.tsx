"use client";

import { stepDetailSchema, type FeedStep, type StepDetail } from "@fincanvas/shared";
import { useEffect, useState } from "react";

/**
 * The steps of one run (Phase 3, step 3.4), each tappable when there's data behind it (3.5).
 * Used for the live run and for old runs reopened from the history (3.6).
 */
export function StepList({
  steps,
  onOpen,
}: {
  steps: FeedStep[];
  onOpen: (sequence: number) => void;
}) {
  return (
    <ol className="feed-steps">
      {steps.map((step) => {
        const tappable = step.toolName !== null && step.status !== "running";
        const body = (
          <>
            <span className={`mark mark-${step.status}`} aria-hidden="true">
              {step.status === "running" ? "…" : step.status === "succeeded" ? "✓" : "✗"}
            </span>
            <span className="step-text">
              <span className="step-label">{step.label}</span>
              {step.summary && <span className="step-summary">{step.summary}</span>}
            </span>
            {step.durationMs !== null && (
              <span className="muted step-time">{(step.durationMs / 1000).toFixed(1)} s</span>
            )}
          </>
        );
        return (
          <li key={step.sequence} className={`feed-step step-${step.status}`}>
            {tappable ? (
              <button
                type="button"
                className="step-button"
                onClick={() => onOpen(step.sequence)}
                title="See the data behind this step"
              >
                {body}
              </button>
            ) : (
              <div className="step-button">{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

const FIELD_NAMES: Record<string, string> = {
  type: "Type",
  from: "From",
  to: "To",
  categories: "Categories",
  contact: "Contact",
  search: "Description contains",
  group_by: "Grouped by",
  compare_from: "Compared with, from",
  compare_to: "Compared with, to",
  entry_id: "Entry",
  name: "Name",
  kind: "Kind",
};

/** The filter the AI asked for, as plain rows. */
function FilterUsed({ input }: { input: unknown }) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const rows = Object.entries(input as Record<string, unknown>).filter(
    ([key, value]) => key !== "entries" && value !== undefined && value !== null,
  );
  if (rows.length === 0) return null;
  return (
    <>
      <h3>Filter used</h3>
      <dl className="facts">
        {rows.map(([key, value]) => (
          <div key={key}>
            <dt>{FIELD_NAMES[key] ?? key}</dt>
            <dd>{Array.isArray(value) ? value.join(", ") : String(value)}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/** What our code worked out: the totals, the comparison and any subtotals. */
function Result({ output }: { output: unknown }) {
  if (!output || typeof output !== "object") return null;
  const o = output as {
    total?: string;
    count?: number;
    error?: string;
    comparison?: {
      from: string;
      to: string;
      total: string;
      change: string;
      change_percent: string | null;
    };
    groups?: { name: string; total: string; count: number }[];
  };
  if (o.error) return <p className="status-error">{o.error}</p>;
  if (o.total === undefined) return null;
  return (
    <>
      <h3>Result</h3>
      <dl className="facts">
        <div>
          <dt>Total</dt>
          <dd>
            <strong>{o.total}</strong> from {o.count} {o.count === 1 ? "entry" : "entries"}
          </dd>
        </div>
        {o.comparison && (
          <div>
            <dt>
              Compared with {o.comparison.from} to {o.comparison.to}
            </dt>
            <dd>
              {o.comparison.total}: {o.comparison.change}
              {o.comparison.change_percent ? ` (${o.comparison.change_percent})` : ""}
            </dd>
          </div>
        )}
        {o.groups?.map((g) => (
          <div key={g.name}>
            <dt>{g.name}</dt>
            <dd>
              {g.total} ({g.count})
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

type PanelState =
  { kind: "loading" } | { kind: "ready"; step: StepDetail } | { kind: "error"; message: string };

/**
 * The side panel for one step (Phase 3, step 3.5): the filter used, the total, and the entries
 * behind it, each with the receipt or invoice it came from. Loaded from the saved step, so it
 * shows exactly the rows the figure came from.
 */
export function StepPanel({
  runId,
  sequence,
  onClose,
}: {
  runId: string;
  sequence: number;
  onClose: () => void;
}) {
  const [state, setState] = useState<PanelState>({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/runs/${runId}/steps/${sequence}`, { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          setState({ kind: "error", message: body?.error ?? `The API answered ${res.status}.` });
          return;
        }
        setState({ kind: "ready", step: stepDetailSchema.parse(await res.json()) });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setState({ kind: "error", message: "Couldn't load this step." });
      });
    return () => controller.abort();
  }, [runId, sequence]);

  // Escape closes the panel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside className="step-panel" aria-label="The data behind this step">
      <button type="button" className="panel-close" onClick={onClose} aria-label="Close">
        ×
      </button>
      {state.kind === "loading" && <p className="muted">Loading…</p>}
      {state.kind === "error" && <p className="status-error">{state.message}</p>}
      {state.kind === "ready" && (
        <>
          <h2>{state.step.label}</h2>
          {state.step.summary && <p className="muted">{state.step.summary}</p>}
          <FilterUsed input={state.step.input} />
          <Result output={state.step.output} />
          <h3>
            {state.step.entries.length} {state.step.entries.length === 1 ? "entry" : "entries"}{" "}
            behind it
          </h3>
          {state.step.entries.length === 0 ? (
            <p className="muted">No entries.</p>
          ) : (
            <table className="entries">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Description</th>
                  <th>Category</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {state.step.entries.map((e) => (
                  <tr key={e.id} className={e.deleted ? "deleted" : ""}>
                    <td>{e.date}</td>
                    <td>
                      {e.description}
                      {e.contact && <span className="muted"> · {e.contact}</span>}
                      {/* Document pages come with Phases 7 and 8; until then, name the source. */}
                      {e.document && <span className="doc-tag">{e.document.label}</span>}
                      {e.deleted && <span className="muted"> (deleted since)</span>}
                    </td>
                    <td>{e.category ?? <span className="muted">None</span>}</td>
                    <td className="num">{e.amount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </aside>
  );
}
