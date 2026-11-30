import type { LiveFeedAction, LiveFeedEvent, LiveFeedUsage } from "./live-feed";
import type { RunDetail } from "./runs";

/**
 * What the live feed shows, worked out from its events (Phase 3, steps 3.4 and 3.6). Kept apart
 * from the page so every rule can be tested without a browser: the page only draws this.
 */

/** One step in the feed. */
export interface FeedStep {
  sequence: number;
  label: string;
  toolName: string | null;
  /** "running" until its step_finished arrives. */
  status: "running" | "succeeded" | "failed";
  summary: string | null;
  /** How many entries are behind it: a step with any can be tapped to list them. */
  entryCount: number;
  durationMs: number | null;
}

export interface FeedState {
  /** What was asked, so "Try again" can ask it again. */
  prompt: string;
  runId: string | null;
  /**
   * "thinking": sent, nothing back yet (show "Thinking about your request" at once).
   * "running": steps are arriving. Then one of the ends.
   */
  phase: "thinking" | "running" | "succeeded" | "awaiting_approval" | "failed" | "cancelled";
  steps: FeedStep[];
  /** The answer so far, as it streams; the saved, trimmed answer once the run finishes. */
  answer: string;
  /** Approval cards from this run. */
  cards: LiveFeedAction[];
  usage: LiveFeedUsage | null;
  rounds: number | null;
  /** On failure: what the user is told. */
  message: string | null;
}

/** The moment the user presses Run: before anything comes back. */
export function startFeed(prompt: string): FeedState {
  return {
    prompt,
    runId: null,
    phase: "thinking",
    steps: [],
    answer: "",
    cards: [],
    usage: null,
    rounds: null,
    message: null,
  };
}

/** True once the run has ended, one way or another. */
export function feedEnded(state: FeedState): boolean {
  return !["thinking", "running"].includes(state.phase);
}

function withStep(steps: FeedStep[], step: FeedStep): FeedStep[] {
  const others = steps.filter((s) => s.sequence !== step.sequence);
  return [...others, step].sort((a, b) => a.sequence - b.sequence);
}

/** The feed after one more event. Never changes `state`; returns a new one. */
export function applyLiveFeedEvent(state: FeedState, event: LiveFeedEvent): FeedState {
  switch (event.type) {
    case "run_started":
      return { ...state, runId: event.data.runId, phase: "running" };

    case "step_started":
      return {
        ...state,
        phase: "running",
        steps: withStep(state.steps, {
          ...event.data,
          status: "running",
          summary: null,
          entryCount: 0,
          durationMs: null,
        }),
      };

    case "step_finished": {
      const { sequence, label, toolName, status, summary, entryIds, durationMs } = event.data;
      return {
        ...state,
        steps: withStep(state.steps, {
          sequence,
          label,
          toolName,
          status,
          summary,
          entryCount: entryIds.length,
          durationMs,
        }),
      };
    }

    case "text_delta":
      return { ...state, answer: state.answer + event.data.text };

    case "approval_needed": {
      const { id, toolName, title } = event.data;
      return {
        ...state,
        cards: [...state.cards.filter((c) => c.id !== id), { id, toolName, title }],
      };
    }

    case "card_created":
      // Boards arrive in Phase 6; the feed has nothing to show for a card yet.
      return state;

    case "run_finished":
      return {
        ...state,
        runId: event.data.runId,
        phase: event.data.status,
        answer: event.data.answer,
        usage: event.data.usage,
        rounds: event.data.rounds,
      };

    case "run_failed": {
      const { failedSequence } = event.data;
      return {
        ...state,
        runId: event.data.runId,
        phase: event.data.status,
        message: event.data.message,
        usage: event.data.usage,
        rounds: event.data.rounds,
        // The failed step goes red; any step still "running" stopped with the run.
        steps: state.steps.map((s) =>
          s.sequence === failedSequence || s.status === "running"
            ? { ...s, status: "failed" as const }
            : s,
        ),
      };
    }
  }
}

/** A saved run, as the feed shows it again: "See how I did this" (step 3.6). */
export function feedFromRun(run: RunDetail): FeedState {
  const failed = run.status === "failed" || run.status === "cancelled";
  return {
    prompt: run.prompt,
    runId: run.id,
    phase: run.status === "running" ? "running" : run.status,
    steps: run.steps.map((s) => ({ ...s })),
    answer: failed ? "" : (run.answer ?? ""),
    cards: run.pendingActions,
    usage: run.usage,
    rounds: null,
    message: failed ? (run.answer ?? run.error ?? "This run didn't finish.") : null,
  };
}
