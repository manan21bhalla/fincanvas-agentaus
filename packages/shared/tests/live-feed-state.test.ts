import { describe, expect, it } from "vitest";
import type { LiveFeedEvent } from "../src/live-feed";
import { applyLiveFeedEvent, feedEnded, feedFromRun, startFeed } from "../src/live-feed-state";

const runId = "01a2275a-5f5a-732b-945b-78cddcbd0002";
const ids = ["01a2275a-603f-77bd-9892-802066b4ad23", "01a2275a-603f-77bd-9892-802066b4ad24"];
const usage = {
  inputTokens: 13000,
  cachedInputTokens: 11776,
  outputTokens: 200,
  costMicroAud: 3800,
};

const play = (events: LiveFeedEvent[]) =>
  events.reduce(applyLiveFeedEvent, startFeed("Food this month vs last?"));

const reading: LiveFeedEvent[] = [
  { type: "run_started", data: { runId } },
  { type: "step_started", data: { sequence: 0, label: "Reading your request", toolName: null } },
];

describe("the live feed's state", () => {
  it("shows 'thinking' straight away, before anything comes back (step 3.4)", () => {
    const state = startFeed("Food this month vs last?");
    expect(state).toMatchObject({ phase: "thinking", steps: [], runId: null });
    expect(feedEnded(state)).toBe(false);
  });

  it("adds each step as it starts, running, then finishes it with its summary", () => {
    const state = play([
      ...reading,
      {
        type: "step_finished",
        data: {
          sequence: 0,
          label: "Reading your request",
          toolName: null,
          status: "succeeded",
          summary: "Chose a tool",
          entryIds: [],
          durationMs: 1900,
        },
      },
      {
        type: "step_started",
        data: {
          sequence: 1,
          label: "Pulling spending on Groceries for November 2026 vs October 2026",
          toolName: "query_entries",
        },
      },
    ]);
    expect(state.phase).toBe("running");
    expect(state.steps.map((s) => [s.sequence, s.status, s.summary])).toEqual([
      [0, "succeeded", "Chose a tool"],
      [1, "running", null],
    ]);

    const done = applyLiveFeedEvent(state, {
      type: "step_finished",
      data: {
        sequence: 1,
        label: "Pulling spending on Groceries for November 2026 vs October 2026",
        toolName: "query_entries",
        status: "succeeded",
        summary: "$522.30 vs $480.10 (+9%)",
        entryIds: ids,
        durationMs: 20,
      },
    });
    expect(done.steps[1]).toMatchObject({
      status: "succeeded",
      summary: "$522.30 vs $480.10 (+9%)",
      entryCount: 2,
    });
    // The original isn't changed: every event gives a new state.
    expect(state.steps[1]!.status).toBe("running");
  });

  it("streams the answer, then keeps the saved one at the end", () => {
    const state = play([
      ...reading,
      { type: "text_delta", data: { text: "You spent " } },
      { type: "text_delta", data: { text: "$522.30.\n\n" } },
    ]);
    expect(state.answer).toBe("You spent $522.30.\n\n");
    const finished = applyLiveFeedEvent(state, {
      type: "run_finished",
      data: {
        runId,
        status: "succeeded",
        answer: "You spent $522.30.",
        rounds: 2,
        usage,
        pendingActions: [],
      },
    });
    expect(finished).toMatchObject({
      phase: "succeeded",
      answer: "You spent $522.30.",
      usage,
      rounds: 2,
    });
    expect(feedEnded(finished)).toBe(true);
  });

  it("collects approval cards, once each", () => {
    const card = {
      id: runId,
      toolName: "delete_entry",
      title: "Delete Groceries, $45.00",
      sequence: 1,
    };
    const state = play([
      ...reading,
      { type: "approval_needed", data: card },
      { type: "approval_needed", data: card },
    ]);
    expect(state.cards).toEqual([
      { id: runId, toolName: "delete_entry", title: "Delete Groceries, $45.00" },
    ]);
  });

  it("marks the failed step red, keeps the finished ones, and says why (step 3.6)", () => {
    const state = play([
      ...reading,
      {
        type: "step_finished",
        data: {
          sequence: 0,
          label: "Reading your request",
          toolName: null,
          status: "succeeded",
          summary: "Chose a tool",
          entryIds: [],
          durationMs: 1900,
        },
      },
      { type: "step_started", data: { sequence: 1, label: "Thinking it through", toolName: null } },
      {
        type: "run_failed",
        data: {
          runId,
          status: "failed",
          message: "Sorry, I couldn't finish that. Agentaus is busy.",
          failedSequence: 1,
          rounds: 2,
          usage,
          pendingActions: [],
        },
      },
    ]);
    expect(state).toMatchObject({
      phase: "failed",
      message: "Sorry, I couldn't finish that. Agentaus is busy.",
    });
    expect(state.steps.map((s) => s.status)).toEqual(["succeeded", "failed"]);
    // "Try again" asks the same thing again.
    expect(state.prompt).toBe("Food this month vs last?");
  });

  it("stops a step that was still running when the run was cancelled", () => {
    const state = play([
      ...reading,
      {
        type: "run_failed",
        data: {
          runId,
          status: "cancelled",
          message: "Cancelled.",
          failedSequence: null,
          rounds: 1,
          usage,
          pendingActions: [],
        },
      },
    ]);
    expect(state.steps).toMatchObject([{ sequence: 0, status: "failed" }]);
    expect(state.phase).toBe("cancelled");
  });

  it("shows a saved run again, as it was (See how I did this)", () => {
    const base = {
      id: runId,
      prompt: "How much did I earn?",
      startedAt: "2026-11-30T01:00:00.000Z",
      finishedAt: "2026-11-30T01:00:04.000Z",
      usage,
      stepCount: 2,
      error: null,
      steps: [
        {
          sequence: 0,
          label: "Reading your request",
          summary: "Chose a tool",
          toolName: null,
          status: "succeeded" as const,
          entryCount: 0,
          durationMs: 1900,
        },
        {
          sequence: 1,
          label: "Pulling income for November 2026",
          summary: "$13,039.50 from 11 entries",
          toolName: "query_entries",
          status: "succeeded" as const,
          entryCount: 11,
          durationMs: 18,
        },
      ],
      pendingActions: [],
    };
    expect(
      feedFromRun({ ...base, status: "succeeded", answer: "You earned $13,039.50." }),
    ).toMatchObject({
      phase: "succeeded",
      answer: "You earned $13,039.50.",
      message: null,
      steps: [{ status: "succeeded" }, { entryCount: 11, summary: "$13,039.50 from 11 entries" }],
    });
    expect(
      feedFromRun({
        ...base,
        status: "failed",
        answer: "Sorry, I couldn't finish that.",
        error: "busy",
      }),
    ).toMatchObject({ phase: "failed", answer: "", message: "Sorry, I couldn't finish that." });
  });
});
