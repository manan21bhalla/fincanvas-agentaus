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

export interface Usage {
  prompt_tokens: number;
  completion_tokens: number;
}

/** Why the model stopped. "tool_calls" means: run the tools and call again. */
export type FinishReason = "stop" | "tool_calls" | "length" | "content_filter" | (string & {});

export interface ChatResponse {
  message: AssistantMessage;
  finish_reason: FinishReason;
  /** Null if Agentaus did not report usage. */
  usage: Usage | null;
}
