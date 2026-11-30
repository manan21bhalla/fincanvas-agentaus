import type { z } from "zod";
import { AGENTAUS_PRICING, type Pricing } from "./cost";
import { AgentausError, errorForStatus, parseRetryAfter } from "./errors";
import { jsonSchemaFormat, parseExtraction } from "./extract";
import { eventsFromResponse, parseChatResponse, readChatStream } from "./stream";
import type {
  ChatRequest,
  ChatResponse,
  ExtractRequest,
  ExtractResult,
  StreamEvent,
} from "./types";

/** Agentaus has one model. */
const MODEL = "agentaus";

/**
 * Time limit per request. For chat() it covers the whole reply. For chatStream() it is the
 * longest wait for the reply to start, and then the longest gap between streamed pieces.
 */
const DEFAULT_TIMEOUT_MS = 60_000;

/** Waits between tries when Agentaus doesn't send Retry-After: 1 s, 2 s, then 4 s. */
const BACKOFF_MS = [1_000, 2_000, 4_000];

/** If Agentaus asks us to wait longer than this, give up instead of keeping the user waiting. */
const MAX_RETRY_AFTER_MS = 30_000;

export interface AgentausClientOptions {
  /** For example https://agentaus.com.au (the app reads it from its own env and passes it in). */
  baseUrl: string;
  apiKey: string;
  /** Per-request time limit. Defaults to 60 seconds. */
  timeoutMs?: number;
  /** Replace fetch, for tests. Defaults to the global fetch. */
  fetch?: typeof fetch;
  /** Prices for the cost on each call. Defaults to the current Agentaus price. */
  pricing?: Pricing;
  /**
   * Called every time Agentaus answers 402 (out of credits), before the call fails.
   * Use it to alert us: someone has to top up the account. Errors it throws are ignored,
   * so a broken alert can never change what the caller sees.
   */
  onOutOfCredits?: (error: AgentausError) => void;
}

export interface CallOptions {
  /** Cancel the call, for example when the user closes the page. */
  signal?: AbortSignal;
}

/** An answered request whose reply is still to be read, with its time limit still running. */
interface OpenRequest {
  res: Response;
  limit: TimeLimit;
  /** Turn a failure while reading into the right error (cancel, timeout, or `otherwise`). */
  fail: (err: unknown, otherwise: AgentausError) => never;
}

/**
 * The one way FinCanvas talks to Agentaus. The caller passes the base URL and key:
 * this package never reads environment variables, so the API, the worker and tests
 * each decide which key to use.
 *
 * Every call retries on 429 and 503 (waiting for Retry-After, or 1 s, 2 s, 4 s), stops at
 * once on 402 (out of credits, calling `onOutOfCredits` so the app can alert us), and has a
 * 60-second time limit.
 */
export function createAgentausClient(options: AgentausClientOptions) {
  if (!options.apiKey) throw new Error("createAgentausClient: apiKey is required.");
  if (!options.baseUrl) throw new Error("createAgentausClient: baseUrl is required.");

  const endpoint = `${options.baseUrl.replace(/\/+$/, "")}/api/v1/chat/completions`;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const doFetch = options.fetch ?? globalThis.fetch;
  const pricing = options.pricing ?? AGENTAUS_PRICING;
  const headers = {
    Authorization: `Bearer ${options.apiKey}`,
    "Content-Type": "application/json",
    // Agentaus returns 406 for "Accept: text/event-stream", even when streaming
    // (see docs/agentaus-notes.md).
    Accept: "*/*",
  };

  /**
   * Send one request and check its status. On success the caller reads the reply and must
   * call `limit.release()` when done; on failure this throws and releases it itself.
   */
  async function open(body: unknown, signal: AbortSignal | undefined): Promise<OpenRequest> {
    const limit = timeLimit(signal, timeoutMs);
    const fail = (err: unknown, otherwise: AgentausError): never => {
      // The caller's own cancel passes through untouched: it is not an Agentaus failure.
      if (signal?.aborted) throw err;
      if (limit.timedOut) {
        throw new AgentausError(
          "timeout",
          `Agentaus did not answer within ${Math.round(timeoutMs / 1000)} seconds.`,
          { cause: err },
        );
      }
      throw otherwise;
    };

    try {
      let res: Response;
      try {
        res = await doFetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: limit.signal,
        });
      } catch (err) {
        return fail(
          err,
          new AgentausError("unreachable", "Could not reach Agentaus.", { cause: err }),
        );
      }

      if (!res.ok) {
        let detail = "";
        try {
          detail = (await res.text()).slice(0, 500);
        } catch (err) {
          fail(err, errorForStatus(res.status, "", undefined));
        }
        const error = errorForStatus(
          res.status,
          detail,
          parseRetryAfter(res.headers.get("retry-after")),
        );
        if (error.code === "out_of_credits") {
          try {
            options.onOutOfCredits?.(error);
          } catch {
            // An alert that fails must not hide the real error from the caller.
          }
        }
        throw error;
      }

      return { res, limit, fail };
    } catch (err) {
      limit.release();
      throw err;
    }
  }

  /** Read a whole JSON reply, mapping a read failure to the right error. */
  async function readJson(request: OpenRequest): Promise<ChatResponse> {
    let body: unknown;
    try {
      body = await request.res.json();
    } catch (err) {
      return request.fail(
        err,
        new AgentausError("bad_response", "Agentaus sent a reply we could not read.", {
          status: request.res.status,
          detail: "The reply is not JSON.",
          cause: err,
        }),
      );
    }
    return parseChatResponse(body, pricing);
  }

  /** Run `attempt`, retrying on 429 and 503 up to 3 more times. */
  async function withRetries<T>(
    attempt: () => Promise<T>,
    signal: AbortSignal | undefined,
  ): Promise<T> {
    for (let retry = 0; ; retry++) {
      try {
        return await attempt();
      } catch (err) {
        if (!(err instanceof AgentausError) || !err.retryable || retry >= BACKOFF_MS.length) {
          throw err;
        }
        const wait = err.retryAfterMs ?? BACKOFF_MS[retry]!;
        if (wait > MAX_RETRY_AFTER_MS) throw err;
        await sleep(wait, signal);
      }
    }
  }

  /** Send a non-streaming request (with retries) and read the whole reply. */
  async function complete(body: object, signal: AbortSignal | undefined): Promise<ChatResponse> {
    return withRetries(async () => {
      const opened = await open({ ...body, model: MODEL, stream: false }, signal);
      try {
        return await readJson(opened);
      } finally {
        opened.limit.release();
      }
    }, signal);
  }

  /** One non-streaming call. Returns the assistant message, why it stopped, and token usage. */
  async function chat(request: ChatRequest, callOptions: CallOptions = {}): Promise<ChatResponse> {
    return complete(request, callOptions.signal);
  }

  /**
   * Ask for structured data: sends `response_format: json_schema` built from a Zod schema,
   * then checks the reply against that same schema. Throws AgentausError "invalid_output"
   * if the model's JSON doesn't match, so the caller can mark the item "needs review".
   * No tools are sent: extraction is a single, simple call.
   */
  async function extract<S extends z.ZodType>(
    request: ExtractRequest<S>,
    callOptions: CallOptions = {},
  ): Promise<ExtractResult<z.infer<S>>> {
    const response = await complete(
      {
        messages: request.messages,
        reasoning_effort: request.reasoning_effort,
        ...(request.max_completion_tokens === undefined
          ? {}
          : { max_completion_tokens: request.max_completion_tokens }),
        response_format: jsonSchemaFormat(request.name, request.schema, request.description),
      },
      callOptions.signal,
    );
    return {
      data: parseExtraction(response.message.content, request.schema),
      usage: response.usage,
    };
  }

  /**
   * One streaming call. Yields `text` pieces as they arrive, then each `tool_call`
   * (several if the model asks for several), then `done` with the whole reply and usage.
   *
   * Retries (429, 503) happen only before the reply starts, never in the middle of it.
   * If the caller stops reading early, the request is cancelled so we stop paying for it.
   */
  async function* chatStream(
    request: ChatRequest,
    callOptions: CallOptions = {},
  ): AsyncGenerator<StreamEvent, void, undefined> {
    const { signal } = callOptions;
    const body = { ...request, model: MODEL, stream: true };
    const opened = await withRetries(() => open(body, signal), signal);

    try {
      const contentType = opened.res.headers.get("content-type") ?? "";
      if (contentType.includes("application/json") || !opened.res.body) {
        // Agentaus answered with one JSON body instead of a stream.
        yield* eventsFromResponse(await readJson(opened));
        return;
      }

      try {
        yield* readChatStream(opened.res.body, () => opened.limit.restart(), pricing);
      } catch (err) {
        if (err instanceof AgentausError) throw err;
        opened.fail(
          err,
          new AgentausError("unreachable", "Lost the connection to Agentaus during the reply.", {
            cause: err,
          }),
        );
      }
    } finally {
      // Also runs when the caller stops early: cancels the request and clears the timer.
      opened.limit.release();
    }
  }

  return { chat, chatStream, extract };
}

export type AgentausClient = ReturnType<typeof createAgentausClient>;

interface TimeLimit {
  readonly signal: AbortSignal;
  readonly timedOut: boolean;
  /** Start the clock again (used for each streamed piece). */
  restart(): void;
  /** Stop the clock and cancel the request if it is still open. Safe to call twice. */
  release(): void;
}

/**
 * A signal that fires when the caller cancels or when `ms` passes, whichever comes first.
 * Built on setTimeout (not AbortSignal.timeout) so tests can control it with fake timers.
 */
function timeLimit(callerSignal: AbortSignal | undefined, ms: number): TimeLimit {
  const controller = new AbortController();
  let timedOut = false;
  const onTimeout = () => {
    timedOut = true;
    controller.abort(new DOMException("Agentaus request timed out.", "TimeoutError"));
  };
  let timer = setTimeout(onTimeout, ms);
  const onCancel = () => controller.abort(callerSignal?.reason);
  if (callerSignal?.aborted) onCancel();
  else callerSignal?.addEventListener("abort", onCancel, { once: true });

  return {
    signal: controller.signal,
    get timedOut() {
      return timedOut;
    },
    restart() {
      clearTimeout(timer);
      timer = setTimeout(onTimeout, ms);
    },
    release() {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onCancel);
      controller.abort(new DOMException("Request finished.", "AbortError"));
    },
  };
}

/** Wait `ms`, or stop early (rejecting) if the caller cancels. */
function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onCancel = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onCancel);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onCancel, { once: true });
  });
}
