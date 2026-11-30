import type { z } from "zod";
/**
 * Request and response types for the Agentaus Chat Completions API (OpenAI-compatible).
 *
 * Field names match the API exactly (snake_case), so what you write is what is sent,
 * and an assistant message can be echoed back unchanged, as the API requires.
 */

/** How hard the model thinks. Reasoning tokens count as output, so this is the main cost lever. */
export type ReasoningEffort = "none" | "low" | "high";

/** A tool the model asked us to run. `arguments` is a JSON string we must parse and validate. */
export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface SystemMessage {
  role: "system";
  content: string;
}

export interface UserMessage {
  role: "user";
  content: string;
}

/**
 * A reply from the model. `content` is null when the model only asks for tools.
 * Agentaus sends `tool_calls: []` on plain text replies, so check its length, not whether it exists.
 * Any extra fields Agentaus adds are kept, so the message can be sent back unchanged.
 */
export interface AssistantMessage {
  role: "assistant";
  content: string | null;
  tool_calls?: ToolCall[];
  [extra: string]: unknown;
}

/** The result of running one tool call, matched to it by `tool_call_id`. */
export interface ToolMessage {
  role: "tool";
  tool_call_id: string;
  content: string;
}

export type ChatMessage = SystemMessage | UserMessage | AssistantMessage | ToolMessage;

/** A custom function tool the model may call. `parameters` is a JSON Schema object. */
export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ChatRequest {
  messages: ChatMessage[];
  /** Required on every call, so nothing silently falls back to the expensive default ("high"). */
  reasoning_effort: ReasoningEffort;
  tools?: ToolDefinition[];
  /** Agentaus defaults this to true: one reply may ask for several tools. */
  parallel_tool_calls?: boolean;
}

/**
 * What one call used and cost. This is our own shape (not the API's), ready for the agent
 * loop to add to the current run: this package never writes to the database itself.
 */
export interface Usage {
  /** Agentaus `prompt_tokens`: includes its built-in system prompt (about 4,300 tokens). */
  inputTokens: number;
  /** How many of `inputTokens` came from Agentaus's cache (currently free). 0 if not reported. */
  cachedInputTokens: number;
  /** Agentaus `completion_tokens`: includes reasoning tokens. */
  outputTokens: number;
  /** Cost in whole micro-AUD (1,000,000 = $1), at the client's pricing. */
  costMicroAud: number;
}

/** Why the model stopped. "tool_calls" means: run the tools and call again. */
export type FinishReason = "stop" | "tool_calls" | "length" | "content_filter" | (string & {});

export interface ChatResponse {
  message: AssistantMessage;
  finish_reason: FinishReason;
  /** Null if Agentaus did not report usage. */
  usage: Usage | null;
}

/**
 * What chatStream() yields, in this order: any number of `text` pieces, then one
 * `tool_call` per complete tool call (a reply may have several), then exactly one `done`.
 */
export type StreamEvent =
  | { type: "text"; text: string }
  | { type: "tool_call"; toolCall: ToolCall }
  | {
      type: "done";
      /** The whole reply: `message` is ready to echo back before the tool results. */
      response: ChatResponse;
    };

/** An extract() call: ask for JSON matching `schema`, and get it back checked. */
export interface ExtractRequest<S extends z.ZodType> {
  messages: ChatMessage[];
  /** The shape the data must have. Sent to Agentaus as a JSON Schema, then used to check the reply. */
  schema: S;
  /** A short name for the schema, for example "receipt" (letters, digits, _ and - only). */
  name: string;
  /** Optional: what the data is, to help the model. */
  description?: string;
  /** Usually "low": extraction is a simple job. */
  reasoning_effort: ReasoningEffort;
  /**
   * The most output tokens the reply may use, reasoning included. Agentaus stops there with
   * finish_reason "length", and the cut-off JSON fails as "invalid_output". Seen live: a payslip
   * reading sometimes runs away to 11,000 tokens (about 100 seconds and 8 cents) instead of 400.
   */
  max_completion_tokens?: number;
}

export interface ExtractResult<T> {
  /** The checked data. */
  data: T;
  usage: Usage | null;
}
