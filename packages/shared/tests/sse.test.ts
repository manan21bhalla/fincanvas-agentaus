import { describe, expect, it } from "vitest";
import { formatSseEvent, readSseEvents, type SseEvent } from "../src/sse";

/** Build a stream that delivers the given text in the given chunks. */
function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<SseEvent[]> {
  const events: SseEvent[] = [];
  for await (const event of readSseEvents(stream)) events.push(event);
  return events;
}

describe("readSseEvents", () => {
  it("reads named and unnamed events", async () => {
    const events = await collect(streamOf("event: delta\ndata: hi\n\ndata: plain\n\n"));
    expect(events).toEqual([
      { event: "delta", data: "hi" },
      { event: "message", data: "plain" },
    ]);
  });

  it("joins events split across chunks, even mid-line", async () => {
    const events = await collect(streamOf("event: del", "ta\nda", 'ta: {"a":1}\n', "\n"));
    expect(events).toEqual([{ event: "delta", data: '{"a":1}' }]);
  });

  it("joins multi-line data and keeps the id", async () => {
    const events = await collect(streamOf("id: 7\ndata: one\ndata: two\n\n"));
    expect(events).toEqual([{ event: "message", data: "one\ntwo", id: "7" }]);
  });

  it("handles CRLF line endings and skips comments", async () => {
    const events = await collect(streamOf(": keep-alive\r\n\r\ndata: x\r", "\n\r\n"));
    expect(events).toEqual([{ event: "message", data: "x" }]);
  });

  it("reads OpenAI-style [DONE] as normal data", async () => {
    const events = await collect(streamOf('data: {"x":1}\n\ndata: [DONE]\n\n'));
    expect(events.map((e) => e.data)).toEqual(['{"x":1}', "[DONE]"]);
  });

  it("keeps a multi-byte character split across chunks intact", async () => {
    const bytes = new TextEncoder().encode("data: Café\n\n");
    const splitAt = bytes.indexOf(0xc3) + 1; // between the two bytes of "é"
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, splitAt));
        controller.enqueue(bytes.slice(splitAt));
        controller.close();
      },
    });
    expect(await collect(stream)).toEqual([{ event: "message", data: "Café" }]);
  });

  it("drops an unfinished event at the end of the stream", async () => {
    const events = await collect(streamOf("data: complete\n\ndata: cut off"));
    expect(events).toEqual([{ event: "message", data: "complete" }]);
  });
});

describe("formatSseEvent", () => {
  it("round-trips through readSseEvents, including multi-line data", async () => {
    const wire = formatSseEvent("delta", "line one\nline two") + formatSseEvent("done", "{}");
    expect(await collect(streamOf(wire))).toEqual([
      { event: "delta", data: "line one\nline two" },
      { event: "done", data: "{}" },
    ]);
  });
});
