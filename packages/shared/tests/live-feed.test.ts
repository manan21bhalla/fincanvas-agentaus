import { describe, expect, it } from "vitest";
import {
  LIVE_FEED_EVENT_NAMES,
  liveFeedEventSchemas,
  parseLiveFeedEvent,
  type LiveFeedEvent,
} from "../src/live-feed";
import { formatSseEvent, readSseEvents } from "../src/sse";

const runId = "01a2275a-5f5a-732b-945b-78cddcbd0002";
const entryId = "01a2275a-603f-77bd-9892-802066b4ad23";
const usage = {
  inputTokens: 13151,
  cachedInputTokens: 11776,
  outputTokens: 211,
  costMicroAud: 3827,
};

/** One of every event, as a whole run would send them. */
const sample: LiveFeedEvent[] = [
  { type: "run_started", data: { runId } },
  { type: "step_started", data: { sequence: 0, label: "Reading your request", toolName: null } },
  {
    type: "step_finished",
    data: {
      sequence: 1,
      label: "Pulling income for November 2026",
      toolName: "query_entries",
      status: "succeeded",
      summary: "$13,039.50 from 11 entries",
      entryIds: [entryId],
      durationMs: 18,
    },
  },
  { type: "text_delta", data: { text: "You earned $13,039.50" } },
  {
    type: "approval_needed",
    data: { id: runId, toolName: "delete_entry", title: "Delete Groceries, $45.00", sequence: 2 },
  },
  {
    type: "card_created",
    data: { cardId: runId, boardId: runId, cardType: "chart", title: "Sales this year" },
  },
  {
    type: "run_finished",
    data: {
      runId,
      status: "succeeded",
      answer: "You earned $13,039.50.",
      rounds: 2,
      usage,
      pendingActions: [],
    },
  },
  {
    type: "run_failed",
    data: {
      runId,
      status: "failed",
      message: "Sorry, I couldn't finish that.",
      failedSequence: 0,
      rounds: 1,
      usage,
      pendingActions: [],
    },
  },
];

describe("live feed events", () => {
  it("has the guide's seven events, plus run_started", () => {
    expect(LIVE_FEED_EVENT_NAMES.sort()).toEqual(
      [
        "approval_needed",
        "card_created",
        "run_failed",
        "run_finished",
        "run_started",
        "step_finished",
        "step_started",
        "text_delta",
      ].sort(),
    );
  });

  it("survives the trip through SSE: written by the API, read back by the browser", async () => {
    const wire = sample.map((e) => formatSseEvent(e.type, JSON.stringify(e.data))).join("");
    const encoder = new TextEncoder();
    // Split into small chunks, as a network would.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < wire.length; i += 7)
          controller.enqueue(encoder.encode(wire.slice(i, i + 7)));
        controller.close();
      },
    });
    const read: LiveFeedEvent[] = [];
    for await (const event of readSseEvents(stream)) read.push(parseLiveFeedEvent(event));
    expect(read).toEqual(sample);
  });

  it("refuses an event it doesn't know", () => {
    expect(() => parseLiveFeedEvent({ event: "step", data: "{}" })).toThrow(
      'Unknown live feed event "step"',
    );
    expect(() => parseLiveFeedEvent({ event: "toString", data: "{}" })).toThrow("Unknown");
  });

  it("refuses data that doesn't match, so a client never acts on a bad event", () => {
    const bad = [
      { event: "step_finished", data: JSON.stringify({ sequence: 1, label: "x" }) },
      { event: "run_finished", data: JSON.stringify({ runId: "not-an-id" }) },
      { event: "text_delta", data: "not json" },
      { event: "step_finished", data: JSON.stringify({ ...sample[2]!.data, status: "running" }) },
    ];
    for (const event of bad) expect(() => parseLiveFeedEvent(event)).toThrow();
  });

  it("only lets runs finish as succeeded or awaiting approval, and fail as failed or cancelled", () => {
    expect(liveFeedEventSchemas.run_finished.shape.status.options).toEqual([
      "succeeded",
      "awaiting_approval",
    ]);
    expect(liveFeedEventSchemas.run_failed.shape.status.options).toEqual(["failed", "cancelled"]);
  });
});
