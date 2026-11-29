/** What went wrong, so callers can react (for example alert us on "out_of_credits"). */
export type AgentausErrorCode =
  | "unauthorized" // 401: key rejected
  | "out_of_credits" // 402: never retried; someone must top up the account
  | "rate_limited" // 429: retried
  | "busy" // 503: retried
  | "bad_request" // other 4xx, including 406 (wrong Accept header)
  | "http_error" // any other status
  | "timeout" // no answer within the time limit
  | "unreachable" // network failure: DNS, connection refused, TLS...
  | "bad_response" // answered, but not in a shape we can read
  | "invalid_output"; // extract(): the model's JSON didn't match the schema (e.g. mark "needs review")

/**
 * Any failure talking to Agentaus. `message` is plain English and safe to show users;
 * `detail` is for our logs only.
 */
export class AgentausError extends Error {
  readonly code: AgentausErrorCode;
  /** The HTTP status, when Agentaus answered. */
  readonly status: number | undefined;
  /** Extra detail for our logs (for example the start of the error body). Never show it to users. */
  readonly detail: string | undefined;
  /** How long Agentaus asked us to wait (from Retry-After), in milliseconds. */
  readonly retryAfterMs: number | undefined;

  constructor(
    code: AgentausErrorCode,
    message: string,
    options: { status?: number; detail?: string; retryAfterMs?: number; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "AgentausError";
    this.code = code;
    this.status = options.status;
    this.detail = options.detail;
    this.retryAfterMs = options.retryAfterMs;
  }

  /** 429 and 503 are worth trying again; everything else is not. */
  get retryable(): boolean {
    return this.code === "rate_limited" || this.code === "busy";
  }
}

/** Build the error for a non-OK HTTP response. */
export function errorForStatus(
  status: number,
  detail: string,
  retryAfterMs: number | undefined,
): AgentausError {
  const options = { status, detail, retryAfterMs };
  switch (status) {
    case 401:
      return new AgentausError("unauthorized", "Agentaus rejected the API key.", options);
    case 402:
      return new AgentausError(
        "out_of_credits",
        "The Agentaus account is out of credits.",
        options,
      );
    case 429:
      return new AgentausError(
        "rate_limited",
        "Agentaus rate limit reached. Try again in a minute.",
        options,
      );
    case 503:
      return new AgentausError("busy", "Agentaus is busy. Try again in a minute.", options);
  }
  if (status >= 400 && status < 500) {
    return new AgentausError(
      "bad_request",
      `Agentaus rejected the request (HTTP ${status}).`,
      options,
    );
  }
  return new AgentausError("http_error", `Agentaus returned HTTP ${status}.`, options);
}

/**
 * Read a Retry-After header: either seconds ("2") or an HTTP date.
 * Returns milliseconds to wait, or undefined if the header is missing or unreadable.
 */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  // An HTTP date always has letters ("Sun, 29 Nov 2026 03:00:10 GMT"). Without this check,
  // Date.parse reads junk like "-1" as a date, and we would retry at once.
  if (!/[a-z]/i.test(trimmed)) return undefined;
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - now);
}
