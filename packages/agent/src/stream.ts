import { readSseEvents } from "@fincanvas/shared";
import { z } from "zod";
import { toUsage, type Pricing } from "./cost";
import { AgentausError } from "./errors";
import { chatResponseSchema, streamChunkSchema } from "./schemas";
import type { AssistantMessage, ChatResponse, StreamEvent, ToolCall, Usage } from "./types";

function badResponse(detail: string): AgentausError {
  return new AgentausError("bad_response", "Agentaus sent a reply we could not read.", { detail });
}

/** Check a non-streaming reply and turn it into our ChatResponse. */
export function parseChatResponse(body: unknown, pricing: Pricing): ChatResponse {
  const parsed = chatResponseSchema.safeParse(body);
  if (!parsed.success) throw badResponse(z.prettifyError(parsed.error));

  const { choices, usage } = parsed.data;
  const choice = choices[0]!; // .min(1) guarantees it
  return {
    message: choice.message as AssistantMessage,
    finish_reason: choice.finish_reason,
    usage: usage ? toUsage(usage, pricing) : null,
  };
}

/** The same events a stream gives, for when Agentaus answers with one JSON body instead. */
export function* eventsFromResponse(response: ChatResponse): Generator<StreamEvent> {
  if (response.message.content) yield { type: "text", text: response.message.content };
  for (const toolCall of response.message.tool_calls ?? []) yield { type: "tool_call", toolCall };
  yield { type: "done", response };
}

type ToolCallPiece = NonNullable<
  NonNullable<
    NonNullable<z.infer<typeof streamChunkSchema>["choices"]>[number]["delta"]
  >["tool_calls"]
>[number];

/**
 * Builds whole tool calls from streamed pieces. Pieces with the same `index` belong to the
 * same call: the id and name come once, and the JSON arguments may arrive in several parts.
 * Agentaus sends each call in one piece, but this also handles the split OpenAI style.
 */
class ToolCallAssembler {
  private readonly calls: { id?: string; name?: string; arguments: string }[] = [];

  add(piece: ToolCallPiece): void {
    // A piece with no index is a whole call of its own.
    const index = piece.index ?? this.calls.length;
    const call = (this.calls[index] ??= { arguments: "" });
    if (piece.id) call.id = piece.id;
    if (piece.function?.name) call.name = piece.function.name;
    if (piece.function?.arguments) call.arguments += piece.function.arguments;
  }

  finish(): ToolCall[] {
    return this.calls
      .filter((call) => call !== undefined) // skip gaps if indexes were not 0, 1, 2...
      .map((call) => {
        if (!call.id || !call.name) throw badResponse("A streamed tool call had no id or name.");
        return {
          id: call.id,
          type: "function" as const,
          function: { name: call.name, arguments: call.arguments },
        };
      });
  }
}

/**
 * Read an Agentaus SSE stream: yield text as it arrives, then each tool call once complete,
 * then `done` with the whole assistant message (ready to echo back) and the token usage.
 *
 * `onActivity` is called for every event, so the caller can restart its idle timer.
 * `pricing` turns the token counts into a cost.
 * Protocol problems throw AgentausError; network failures throw as they are.
 */
export async function* readChatStream(
  body: ReadableStream<Uint8Array>,
  onActivity: () => void,
  pricing: Pricing,
): AsyncGenerator<StreamEvent, void, undefined> {
  const toolCalls = new ToolCallAssembler();
  let text = "";
  let finishReason: string | undefined;
  let usage: Usage | null = null;

  for await (const event of readSseEvents(body)) {
    onActivity();
    if (event.data === "[DONE]") break;

    let json: unknown;
    try {
      json = JSON.parse(event.data);
    } catch {
      continue; // not JSON (for example a keep-alive): skip it
    }

    const parsed = streamChunkSchema.safeParse(json);
    if (!parsed.success) throw badResponse(z.prettifyError(parsed.error));
    const chunk = parsed.data;
    if (chunk.error !== undefined) {
      throw badResponse(`Error in the stream: ${JSON.stringify(chunk.error).slice(0, 500)}`);
    }

    const choice = chunk.choices?.[0];
    const piece = choice?.delta?.content;
    if (piece) {
      text += piece;
      yield { type: "text", text: piece };
    }
    for (const toolCallPiece of choice?.delta?.tool_calls ?? []) toolCalls.add(toolCallPiece);
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    if (chunk.usage) {
      usage = toUsage(chunk.usage, pricing);
    }
  }

  if (finishReason === undefined) {
    throw badResponse("The stream ended before Agentaus said it had finished.");
  }

  const calls = toolCalls.finish();
  for (const toolCall of calls) yield { type: "tool_call", toolCall };

  const message: AssistantMessage = { role: "assistant", content: text === "" ? null : text };
  if (calls.length > 0) message.tool_calls = calls;
  yield { type: "done", response: { message, finish_reason: finishReason, usage } };
}
