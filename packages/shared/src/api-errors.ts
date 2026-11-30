/**
 * What to tell the user when a request to our API fails. Used by every page that calls the API,
 * so the same failure always reads the same, and a raw "HTTP 502" never reaches the user.
 */

/** When the request never got an answer: the user is offline, or the server is down. */
export const UNREACHABLE_MESSAGE =
  "Couldn't reach FinCanvas. Check your internet connection and try again.";

/**
 * The message for a failed response. Our API's own JSON errors are written for users, so
 * `serverMessage` is used when there is one. Otherwise (for example a 502 from Caddy while the
 * API restarts, which has no JSON body) a plain message by status.
 */
export function httpErrorMessage(status: number, serverMessage?: string | null): string {
  if (serverMessage) return serverMessage;
  if (status === 502 || status === 503 || status === 504) {
    return "FinCanvas isn't answering right now. It may be restarting, so try again in a moment.";
  }
  if (status === 401) return "You're signed out. Sign in again to carry on.";
  if (status === 403) return "You don't have access to this.";
  if (status === 404) return "We couldn't find that. It may have been deleted.";
  if (status === 429) return "That's a lot of requests at once. Wait a moment and try again.";
  if (status >= 500) return "Something went wrong on our side. Try again in a moment.";
  return `Something went wrong (error ${status}). Try again, or reload the page.`;
}

/** The message for a failed `fetch` Response: its JSON `error` if it has one, or by status. */
export async function responseErrorMessage(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return httpErrorMessage(res.status, typeof body?.error === "string" ? body.error : null);
}
