/**
 * Server-Sent Events (SSE) helpers.
 *
 * The API streams to the browser with SSE, and Agentaus streams to the API with SSE,
 * so both sides need the same small reader and writer. Phase 3 (the live feed) builds on these.
 */

export interface SseEvent {
  /** The event name. SSE uses "message" when the server doesn't set one. */
  event: string;
  /** The event payload. Multi-line data is joined with "\n". */
  data: string;
  id?: string;
}

/** Turn one event into SSE wire format, ready to write to a response. */
export function formatSseEvent(event: string, data: string): string {
  const dataLines = data
    .split("\n")
    .map((line) => `data: ${line}`)
    .join("\n");
  return `event: ${event}\n${dataLines}\n\n`;
}

/**
 * Read SSE events from a stream (for example `response.body` from fetch).
 * Handles events split across chunks, multi-line data, comments and CRLF line endings.
 * An unfinished event at the end of the stream is dropped, as the SSE spec says.
 */
export async function* readSseEvents(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<SseEvent, void, undefined> {
  const reader = stream.getReader();
  // stream: true keeps a multi-byte character (like "é") that is split across chunks intact.
  const decoder = new TextDecoder();
  let buffer = "";
  let event = "";
  let data: string[] = [];
  let id: string | undefined;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });

      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        let line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);

        if (line === "") {
          // A blank line ends the event.
          if (data.length > 0) {
            const parsed: SseEvent = { event: event || "message", data: data.join("\n") };
            if (id !== undefined) parsed.id = id;
            yield parsed;
          }
          event = "";
          data = [];
          id = undefined;
        } else if (!line.startsWith(":")) {
          // Lines starting with ":" are comments (often keep-alives) and are skipped.
          const colon = line.indexOf(":");
          const field = colon === -1 ? line : line.slice(0, colon);
          let fieldValue = colon === -1 ? "" : line.slice(colon + 1);
          if (fieldValue.startsWith(" ")) fieldValue = fieldValue.slice(1);

          if (field === "event") event = fieldValue;
          else if (field === "data") data.push(fieldValue);
          else if (field === "id") id = fieldValue;
        }

        newline = buffer.indexOf("\n");
      }
    }
  } finally {
    reader.releaseLock();
  }
}
