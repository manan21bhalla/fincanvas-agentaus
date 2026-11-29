import { z } from "zod";
import { AgentausError, errorForStatus, parseRetryAfter } from "./errors";
import type { AssistantMessage, ChatRequest, ChatResponse } from "./types";

/** Agentaus has one model. */
const MODEL = "agentaus";

/** Each HTTP request to Agentaus gets this long, including reading the reply. */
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
}

export interface CallOptions {
  /** Cancel the call, for example when the user closes the page. */
  signal?: AbortSignal;
}

// What we accept back from Agentaus. Loose objects keep unknown fields, so the assistant
// message (and its tool calls) can be echoed back to the API exactly as received.
const toolCallSchema = z.looseObject({
  id: z.string(),
  type: z.literal("function"),
  function: z.looseObject({ name: z.string(), arguments: z.string() }),
});

const chatResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.looseObject({
          role: z.literal("assistant"),
          content: z
            .string()
            .nullish()
            .transform((content) => content ?? null),
          tool_calls: z.array(toolCallSchema).optional(),
        }),
        finish_reason: z.string(),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().int().nonnegative(),
      completion_tokens: z.number().int().nonnegative(),
    })
    .nullish(),
});

/**
 * The one way FinCanvas talks to Agentaus. The caller passes the base URL and key:
 * this package never reads environment variables, so the API, the worker and tests
 * each decide which key to use.
 *
 * Every call retries on 429 and 503 (waiting for Retry-After, or 1 s, 2 s, 4 s), stops at
 * once on 402 (out of credits), and gives each request 60 seconds.
 */
export function createAgentausClient(options: AgentausClientOptions) {
  if (!options.apiKey) throw new Error("createAgentausClient: apiKey is required.");
  if (!options.baseUrl) throw new Error("createAgentausClient: baseUrl is required.");

  const endpoint = `${options.baseUrl.replace(/\/+$/, "")}/api/v1/chat/completions`;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const doFetch = options.fetch ?? globalThis.fetch;
  const headers = {
    Authorization: `Bearer ${options.apiKey}`,
    "Content-Type": "application/json",
    // Agentaus returns 406 for "Accept: text/event-stream" (see docs/agentaus-notes.md).
    Accept: "*/*",
  };

  /**
   * One HTTP request: send `body`, check the status, and hand the response to `read`.
   * The time limit covers reading the reply too.
   */
  async function requestOnce<T>(
    body: unknown,
    read: (res: Response) => Promise<T>,
    signal: AbortSignal | undefined,
  ): Promise<T> {
    const limit = timeLimit(signal, timeoutMs);
    // Turn a failure into the right error: the caller's own cancel passes through untouched.
    const fail = (err: unknown, otherwise: AgentausError): never => {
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
        throw errorForStatus(res.status, detail, parseRetryAfter(res.headers.get("retry-after")));
      }

      try {
        return await read(res);
      } catch (err) {
        if (err instanceof AgentausError) throw err;
        return fail(
          err,
          new AgentausError("bad_response", "Agentaus sent a reply we could not read.", {
            status: res.status,
            detail: "The reply is not JSON.",
            cause: err,
          }),
        );
      }
    } finally {
      limit.clear();
    }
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

  /** One non-streaming call. Returns the assistant message, why it stopped, and token usage. */
  async function chat(request: ChatRequest, callOptions: CallOptions = {}): Promise<ChatResponse> {
    const { signal } = callOptions;
    const body = { ...request, model: MODEL, stream: false };
    return withRetries(() => requestOnce(body, readChatResponse, signal), signal);
  }

  return { chat };
}

export type AgentausClient = ReturnType<typeof createAgentausClient>;

/** Read and check a non-streaming chat completion. */
async function readChatResponse(res: Response): Promise<ChatResponse> {
  const body: unknown = await res.json();
  const parsed = chatResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw new AgentausError("bad_response", "Agentaus sent a reply we could not read.", {
      status: res.status,
      detail: z.prettifyError(parsed.error),
    });
  }

  const { choices, usage } = parsed.data;
  const choice = choices[0]!; // .min(1) above guarantees it
  return {
    message: choice.message as AssistantMessage,
    finish_reason: choice.finish_reason,
    usage: usage
      ? { prompt_tokens: usage.prompt_tokens, completion_tokens: usage.completion_tokens }
      : null,
  };
}

/**
 * A signal that fires when the caller cancels or when `ms` passes, whichever comes first.
 * Built on setTimeout (not AbortSignal.timeout) so tests can control it with fake timers.
 */
function timeLimit(callerSignal: AbortSignal | undefined, ms: number) {
  const controller = new AbortController();
  const state = { timedOut: false };
  const timer = setTimeout(() => {
    state.timedOut = true;
    controller.abort(new DOMException("Agentaus request timed out.", "TimeoutError"));
  }, ms);
  const onCancel = () => controller.abort(callerSignal?.reason);
  if (callerSignal?.aborted) onCancel();
  else callerSignal?.addEventListener("abort", onCancel, { once: true });

  return {
    signal: controller.signal,
    get timedOut() {
      return state.timedOut;
    },
    clear() {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onCancel);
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
