import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentausClient } from "../src/client";
import { AgentausError, parseRetryAfter } from "../src/errors";

// These tests replace fetch with a mock and use fake timers, so waits of seconds take no time.

const okBody = {
  choices: [{ message: { role: "assistant", content: "Done." }, finish_reason: "stop" }],
  usage: { prompt_tokens: 10, completion_tokens: 2 },
};

function reply(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/** A fetch mock that answers with the given responses in order (the last one repeats). */
function fetchReturning(...responses: (() => Response)[]) {
  let call = 0;
  return vi.fn<typeof fetch>(async () => responses[Math.min(call++, responses.length - 1)]!());
}

/** A fetch mock that never answers, but rejects when its signal aborts (like real fetch). */
function fetchThatHangs() {
  return vi.fn<typeof fetch>(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      }),
  );
}

function clientWith(fetch: typeof globalThis.fetch) {
  return createAgentausClient({ baseUrl: "https://agentaus.test", apiKey: "k", fetch });
}

const request = {
  messages: [{ role: "user" as const, content: "Hi" }],
  reasoning_effort: "low" as const,
};

/** Start a call and capture how it ends, without an unhandled rejection while timers run. */
function start(promise: Promise<unknown>) {
  const outcome = promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  let settled = false;
  void outcome.then(() => (settled = true));
  return { outcome, isSettled: () => settled };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("errors that stop at once", () => {
  it.each([
    [401, "unauthorized", "Agentaus rejected the API key."],
    [402, "out_of_credits", "The Agentaus account is out of credits."],
    [406, "bad_request", "Agentaus rejected the request (HTTP 406)."],
    [400, "bad_request", "Agentaus rejected the request (HTTP 400)."],
    [500, "http_error", "Agentaus returned HTTP 500."],
  ])("HTTP %i → %s, tried once", async (status, code, message) => {
    const fetch = fetchReturning(() => reply(status, { error: "nope" }));
    const error = await clientWith(fetch)
      .chat(request)
      .catch((err: unknown) => err);

    expect(error).toBeInstanceOf(AgentausError);
    expect(error).toMatchObject({ code, status, message, detail: '{"error":"nope"}' });
    expect((error as AgentausError).retryable).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("402 alerts", () => {
  it("calls onOutOfCredits once, then fails with out_of_credits", async () => {
    const onOutOfCredits = vi.fn();
    const fetch = fetchReturning(() => reply(402, { error: "out of credits" }));
    const client = createAgentausClient({
      baseUrl: "https://agentaus.test",
      apiKey: "k",
      fetch,
      onOutOfCredits,
    });

    const error = await client.chat(request).catch((err: unknown) => err);

    expect(error).toMatchObject({ code: "out_of_credits", status: 402 });
    expect(onOutOfCredits).toHaveBeenCalledTimes(1);
    expect(onOutOfCredits).toHaveBeenCalledWith(error); // the same error the caller gets
  });

  it("alerts from chatStream too", async () => {
    const onOutOfCredits = vi.fn();
    const client = createAgentausClient({
      baseUrl: "https://agentaus.test",
      apiKey: "k",
      fetch: fetchReturning(() => reply(402)),
      onOutOfCredits,
    });
    const stream = client.chatStream(request);
    await expect(stream.next()).rejects.toMatchObject({ code: "out_of_credits" });
    expect(onOutOfCredits).toHaveBeenCalledTimes(1);
  });

  it("doesn't alert on other errors", async () => {
    const onOutOfCredits = vi.fn();
    const client = createAgentausClient({
      baseUrl: "https://agentaus.test",
      apiKey: "k",
      fetch: fetchReturning(() => reply(401)),
      onOutOfCredits,
    });
    await client.chat(request).catch(() => {});
    expect(onOutOfCredits).not.toHaveBeenCalled();
  });

  it("still reports out_of_credits if the alert itself throws", async () => {
    const client = createAgentausClient({
      baseUrl: "https://agentaus.test",
      apiKey: "k",
      fetch: fetchReturning(() => reply(402)),
      onOutOfCredits: () => {
        throw new Error("email service down");
      },
    });
    await expect(client.chat(request)).rejects.toMatchObject({ code: "out_of_credits" });
  });
});

describe("429 and 503 are retried", () => {
  it("backs off 1 s, 2 s, then 4 s when there is no Retry-After (503)", async () => {
    const fetch = fetchReturning(
      () => reply(503),
      () => reply(503),
      () => reply(503),
      () => reply(200, okBody),
    );
    const call = start(clientWith(fetch).chat(request));

    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(fetch).toHaveBeenCalledTimes(1); // still waiting the first 1 s
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetch).toHaveBeenCalledTimes(2); // still waiting 2 s
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(3_999);
    expect(fetch).toHaveBeenCalledTimes(3); // still waiting 4 s
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(4);

    const result = await call.outcome;
    expect(result).toMatchObject({ ok: true, value: { message: { content: "Done." } } });
  });

  it("gives up after 3 retries (4 tries in all) with the last error (503)", async () => {
    const fetch = fetchReturning(() => reply(503));
    const call = start(clientWith(fetch).chat(request));
    await vi.advanceTimersByTimeAsync(1_000 + 2_000 + 4_000);

    const result = await call.outcome;
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(result).toMatchObject({ ok: false, error: { code: "busy", status: 503 } });
    expect((result as { error: AgentausError }).error.message).toBe(
      "Agentaus is busy. Try again in a minute.",
    );
  });

  it("waits for Retry-After in seconds (429)", async () => {
    const fetch = fetchReturning(
      () => reply(429, {}, { "Retry-After": "5" }),
      () => reply(200, okBody),
    );
    const call = start(clientWith(fetch).chat(request));

    await vi.advanceTimersByTimeAsync(4_999);
    expect(fetch).toHaveBeenCalledTimes(1); // honours 5 s, not the 1 s backoff
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await call.outcome).toMatchObject({ ok: true });
  });

  it("waits for Retry-After given as a date (429)", async () => {
    vi.setSystemTime(new Date("2026-11-29T03:00:00Z"));
    const fetch = fetchReturning(
      () => reply(429, {}, { "Retry-After": "Sun, 29 Nov 2026 03:00:03 GMT" }),
      () => reply(200, okBody),
    );
    const call = start(clientWith(fetch).chat(request));

    await vi.advanceTimersByTimeAsync(2_999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await call.outcome).toMatchObject({ ok: true });
  });

  it("gives up after 3 retries on 429, reporting rate_limited", async () => {
    const fetch = fetchReturning(() => reply(429, {}, { "Retry-After": "1" }));
    const call = start(clientWith(fetch).chat(request));
    await vi.advanceTimersByTimeAsync(3_000);

    expect(fetch).toHaveBeenCalledTimes(4);
    expect(await call.outcome).toMatchObject({
      ok: false,
      error: { code: "rate_limited", status: 429, retryAfterMs: 1_000 },
    });
  });

  it("doesn't retry when Retry-After asks for more than 30 seconds", async () => {
    const fetch = fetchReturning(() => reply(429, {}, { "Retry-After": "120" }));
    const error = await clientWith(fetch)
      .chat(request)
      .catch((err: unknown) => err);

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(error).toMatchObject({ code: "rate_limited", retryAfterMs: 120_000 });
  });

  it("stops waiting between tries when the caller cancels", async () => {
    const fetch = fetchReturning(() => reply(503));
    const controller = new AbortController();
    const call = start(clientWith(fetch).chat(request, { signal: controller.signal }));

    await vi.advanceTimersByTimeAsync(500); // halfway through the first 1 s wait
    controller.abort();
    const result = await call.outcome;

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: false, error: { name: "AbortError" } });
    expect((result as { error: unknown }).error).not.toBeInstanceOf(AgentausError);
  });
});

describe("timeout", () => {
  it("gives up after 60 seconds with no answer, and doesn't retry", async () => {
    const fetch = fetchThatHangs();
    const call = start(clientWith(fetch).chat(request));

    await vi.advanceTimersByTimeAsync(59_999);
    expect(call.isSettled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(await call.outcome).toMatchObject({
      ok: false,
      error: { code: "timeout", message: "Agentaus did not answer within 60 seconds." },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("uses a custom time limit", async () => {
    const fetch = fetchThatHangs();
    const client = createAgentausClient({
      baseUrl: "https://agentaus.test",
      apiKey: "k",
      fetch,
      timeoutMs: 5_000,
    });
    const call = start(client.chat(request));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await call.outcome).toMatchObject({ ok: false, error: { code: "timeout" } });
  });

  it("each try gets its own 60 seconds", async () => {
    let call = 0;
    const fetch = vi.fn<typeof globalThis.fetch>((url, init) =>
      call++ === 0 ? Promise.resolve(reply(503)) : fetchThatHangs()(url, init),
    );
    const outcome = start(clientWith(fetch).chat(request));

    await vi.advanceTimersByTimeAsync(1_000); // backoff, then the second try starts
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(outcome.isSettled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome.outcome).toMatchObject({ ok: false, error: { code: "timeout" } });
  });
});

describe("network failure", () => {
  it("reports unreachable and doesn't retry", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() =>
      Promise.reject(new TypeError("fetch failed")),
    );
    const error = await clientWith(fetch)
      .chat(request)
      .catch((err: unknown) => err);
    expect(error).toMatchObject({ code: "unreachable", message: "Could not reach Agentaus." });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("parseRetryAfter", () => {
  const now = Date.parse("2026-11-29T03:00:00Z");
  it.each([
    [null, undefined],
    ["0", 0],
    ["7", 7_000],
    [" 2 ", 2_000],
    ["Sun, 29 Nov 2026 03:00:10 GMT", 10_000],
    ["Sun, 29 Nov 2026 02:59:00 GMT", 0], // a date in the past means "now"
    ["soon", undefined],
    ["-1", undefined],
  ])("%j → %j ms", (header, expected) => {
    expect(parseRetryAfter(header, now)).toBe(expected);
  });
});
