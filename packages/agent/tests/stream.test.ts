import { afterEach, describe, expect, it, vi } from "vitest";
import { createAgentausClient } from "../src/client";
import { AgentausError } from "../src/errors";
import type { ChatRequest, StreamEvent } from "../src/types";

// Streams are built in memory and fetch is mocked, so no real calls are made.

const request: ChatRequest = {
  messages: [{ role: "user", content: "What time is it in Perth and Sydney?" }],
  reasoning_effort: "low",
};

/** One SSE `data:` event holding a JSON chunk. */
function sse(chunk: unknown): string {
  return `data: ${JSON.stringify(chunk)}\n\n`;
}

function textChunk(content: string) {
  return sse({ choices: [{ index: 0, delta: { content } }] });
}

function finishChunk(finish_reason: string) {
  return sse({ choices: [{ index: 0, delta: {}, finish_reason }] });
}

function usageChunk(prompt_tokens: number, completion_tokens: number) {
  return sse({ choices: [], usage: { prompt_tokens, completion_tokens } });
}

const DONE = "data: [DONE]\n\n";

/** A streamed Response that sends `parts` one by one (split exactly as given). */
function streamResponse(parts: string[], init: ResponseInit = {}) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
    ...init,
  });
}

function clientReturning(...responses: (() => Response)[]) {
  let call = 0;
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    responses[Math.min(call++, responses.length - 1)]!(),
  );
  const client = createAgentausClient({ baseUrl: "https://agentaus.test", apiKey: "k", fetch });
  return { client, fetch };
}

async function collect(stream: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const events: StreamEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("chatStream", () => {
  it("sends stream: true with Accept: */* (never text/event-stream)", async () => {
    const { client, fetch } = clientReturning(() =>
      streamResponse([textChunk("Hi"), finishChunk("stop"), DONE]),
    );
    await collect(client.chatStream(request));

    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://agentaus.test/api/v1/chat/completions");
    expect(new Headers(init?.headers).get("accept")).toBe("*/*");
    expect(JSON.parse(init?.body as string)).toEqual({
      ...request,
      model: "agentaus",
      stream: true,
    });
  });

  it("yields text pieces in order, then done with the whole message and usage", async () => {
    const { client } = clientReturning(() =>
      streamResponse([
        textChunk("Hello, "),
        textChunk("FinCanvas!"),
        finishChunk("stop"),
        usageChunk(4370, 66),
        DONE,
      ]),
    );
    const events = await collect(client.chatStream(request));

    expect(events).toEqual([
      { type: "text", text: "Hello, " },
      { type: "text", text: "FinCanvas!" },
      {
        type: "done",
        response: {
          message: { role: "assistant", content: "Hello, FinCanvas!" },
          finish_reason: "stop",
          usage: { inputTokens: 4370, cachedInputTokens: 0, outputTokens: 66, costMicroAud: 7871 }, // 7429 + 442.2
        },
      },
    ]);
  });

  it("handles events split across network chunks", async () => {
    const wire = textChunk("Split") + finishChunk("stop") + DONE;
    const { client } = clientReturning(() =>
      streamResponse([wire.slice(0, 7), wire.slice(7, 30), wire.slice(30)]),
    );
    const events = await collect(client.chatStream(request));
    expect(events.map((e) => e.type)).toEqual(["text", "done"]);
  });

  it("yields several tool calls from one chunk (how Agentaus sends them)", async () => {
    const { client } = clientReturning(() =>
      streamResponse([
        sse({
          choices: [
            {
              index: 0,
              delta: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    index: 0,
                    id: "call_perth",
                    type: "function",
                    function: { name: "get_time", arguments: '{"time_zone":"Australia/Perth"}' },
                  },
                  {
                    index: 1,
                    id: "call_sydney",
                    type: "function",
                    function: { name: "get_time", arguments: '{"time_zone":"Australia/Sydney"}' },
                  },
                ],
              },
            },
          ],
        }),
        finishChunk("tool_calls"),
        DONE,
      ]),
    );
    const events = await collect(client.chatStream(request));

    const perth = {
      id: "call_perth",
      type: "function",
      function: { name: "get_time", arguments: '{"time_zone":"Australia/Perth"}' },
    };
    const sydney = {
      id: "call_sydney",
      type: "function",
      function: { name: "get_time", arguments: '{"time_zone":"Australia/Sydney"}' },
    };
    expect(events).toEqual([
      { type: "tool_call", toolCall: perth },
      { type: "tool_call", toolCall: sydney },
      {
        type: "done",
        response: {
          message: { role: "assistant", content: null, tool_calls: [perth, sydney] },
          finish_reason: "tool_calls",
          usage: null,
        },
      },
    ]);
  });

  it("assembles tool calls whose arguments arrive in pieces (OpenAI style)", async () => {
    const piece = (index: number, extra: object) =>
      sse({ choices: [{ index: 0, delta: { tool_calls: [{ index, ...extra }] } }] });
    const { client } = clientReturning(() =>
      streamResponse([
        piece(0, { id: "a", type: "function", function: { name: "query_entries", arguments: "" } }),
        piece(0, { function: { arguments: '{"month":' } }),
        piece(1, { id: "b", type: "function", function: { name: "list_categories" } }),
        piece(0, { function: { arguments: '"2026-11"}' } }),
        piece(1, { function: { arguments: "{}" } }),
        finishChunk("tool_calls"),
        DONE,
      ]),
    );
    const events = await collect(client.chatStream(request));
    const calls = events.flatMap((e) => (e.type === "tool_call" ? [e.toolCall] : []));

    expect(calls).toEqual([
      {
        id: "a",
        type: "function",
        function: { name: "query_entries", arguments: '{"month":"2026-11"}' },
      },
      { id: "b", type: "function", function: { name: "list_categories", arguments: "{}" } },
    ]);
  });

  it("yields text and tool calls from the same reply", async () => {
    const { client } = clientReturning(() =>
      streamResponse([
        textChunk("Let me check."),
        sse({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "c1",
                    type: "function",
                    function: { name: "t", arguments: "{}" },
                  },
                ],
              },
            },
          ],
        }),
        finishChunk("tool_calls"),
        DONE,
      ]),
    );
    const events = await collect(client.chatStream(request));
    expect(events.map((e) => e.type)).toEqual(["text", "tool_call", "done"]);
    const done = events.at(-1) as Extract<StreamEvent, { type: "done" }>;
    expect(done.response.message.content).toBe("Let me check.");
    expect(done.response.message.tool_calls).toHaveLength(1);
  });

  it("skips data that is not JSON, such as keep-alives", async () => {
    const { client } = clientReturning(() =>
      streamResponse([": comment\n\n", "data: ping\n\n", textChunk("Hi"), finishChunk("stop")]),
    );
    const events = await collect(client.chatStream(request));
    expect(events.map((e) => e.type)).toEqual(["text", "done"]);
  });

  it("handles a plain JSON reply instead of a stream", async () => {
    const { client } = clientReturning(
      () =>
        new Response(
          JSON.stringify({
            choices: [
              { message: { role: "assistant", content: "Hi there." }, finish_reason: "stop" },
            ],
            usage: { prompt_tokens: 5, completion_tokens: 3 },
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
    );
    const events = await collect(client.chatStream(request));
    expect(events).toEqual([
      { type: "text", text: "Hi there." },
      {
        type: "done",
        response: {
          message: { role: "assistant", content: "Hi there." },
          finish_reason: "stop",
          usage: { inputTokens: 5, cachedInputTokens: 0, outputTokens: 3, costMicroAud: 29 }, // 8.5 + 20.1 = 28.6
        },
      },
    ]);
  });

  it("retries a 503 before the stream starts", async () => {
    vi.useFakeTimers();
    const { client, fetch } = clientReturning(
      () => new Response("busy", { status: 503 }),
      () => streamResponse([textChunk("Hi"), finishChunk("stop"), DONE]),
    );
    const events = collect(client.chatStream(request));
    await vi.advanceTimersByTimeAsync(1_000);

    expect((await events).map((e) => e.type)).toEqual(["text", "done"]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("stops at once on 402", async () => {
    const { client, fetch } = clientReturning(() => new Response("no credit", { status: 402 }));
    await expect(collect(client.chatStream(request))).rejects.toMatchObject({
      code: "out_of_credits",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("rejects a stream that ends before Agentaus says it finished", async () => {
    const { client } = clientReturning(() => streamResponse([textChunk("Half a sen")]));
    const stream = client.chatStream(request);
    const first = await stream.next();
    expect(first.value).toEqual({ type: "text", text: "Half a sen" });
    await expect(stream.next()).rejects.toMatchObject({
      code: "bad_response",
      detail: "The stream ended before Agentaus said it had finished.",
    });
  });

  it("reports an error sent in the middle of the stream", async () => {
    const { client } = clientReturning(() =>
      streamResponse([textChunk("Hi"), sse({ error: { message: "model overloaded" } })]),
    );
    await expect(collect(client.chatStream(request))).rejects.toMatchObject({
      code: "bad_response",
      detail: expect.stringContaining("model overloaded"),
    });
  });

  it("rejects a tool call with no id or name", async () => {
    const { client } = clientReturning(() =>
      streamResponse([
        sse({
          choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "{}" } }] } }],
        }),
        finishChunk("tool_calls"),
      ]),
    );
    await expect(collect(client.chatStream(request))).rejects.toMatchObject({
      code: "bad_response",
    });
  });
});

describe("chatStream timing and cancelling", () => {
  /** A stream that sends `first`, then goes silent until its request is cancelled. */
  function stallingFetch(first: string) {
    let cancelled = false;
    const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(first));
          init?.signal?.addEventListener("abort", () => {
            cancelled = true;
            controller.error(init.signal?.reason);
          });
        },
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    });
    return { fetch, wasCancelled: () => cancelled };
  }

  it("times out after 60 seconds with no new piece", async () => {
    vi.useFakeTimers();
    const { fetch } = stallingFetch(textChunk("Thinking"));
    const client = createAgentausClient({ baseUrl: "https://agentaus.test", apiKey: "k", fetch });
    const stream = client.chatStream(request);

    expect((await stream.next()).value).toEqual({ type: "text", text: "Thinking" });
    const next = stream.next().catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(60_000);

    const error = await next;
    expect(error).toBeInstanceOf(AgentausError);
    expect(error).toMatchObject({ code: "timeout" });
  });

  it("restarts the 60 seconds on every piece, so long replies aren't cut off", async () => {
    vi.useFakeTimers();
    const encoder = new TextEncoder();
    let push: (text: string) => void = () => {};
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          push = (text) =>
            text === "" ? controller.close() : controller.enqueue(encoder.encode(text));
        },
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    });
    const client = createAgentausClient({ baseUrl: "https://agentaus.test", apiKey: "k", fetch });
    const events = collect(client.chatStream(request));

    // 3 pieces 50 s apart: 150 s in total, but never 60 s of silence.
    for (const word of ["one ", "two ", "three"]) {
      await vi.advanceTimersByTimeAsync(50_000);
      push(textChunk(word));
    }
    push(finishChunk("stop"));
    push("");

    const done = (await events).at(-1) as Extract<StreamEvent, { type: "done" }>;
    expect(done.response.message.content).toBe("one two three");
  });

  it("cancels the request when the caller stops reading early", async () => {
    const { fetch, wasCancelled } = stallingFetch(textChunk("Hello"));
    const client = createAgentausClient({ baseUrl: "https://agentaus.test", apiKey: "k", fetch });

    for await (const event of client.chatStream(request)) {
      expect(event).toEqual({ type: "text", text: "Hello" });
      break; // e.g. the user closed the page
    }
    expect(wasCancelled()).toBe(true);
  });

  it("passes the caller's cancel through, not as an Agentaus failure", async () => {
    const { fetch } = stallingFetch(textChunk("Hello"));
    const client = createAgentausClient({ baseUrl: "https://agentaus.test", apiKey: "k", fetch });
    const controller = new AbortController();
    const stream = client.chatStream(request, { signal: controller.signal });

    await stream.next();
    const next = stream.next().catch((err: unknown) => err);
    controller.abort();

    const error = await next;
    expect(error).not.toBeInstanceOf(AgentausError);
    expect((error as Error).name).toBe("AbortError");
  });
});
