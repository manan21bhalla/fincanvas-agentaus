import type { AgentausClient, ChatRequest, StreamEvent, ToolCall } from "@fincanvas/agent";

// A scripted stand-in for Agentaus, so the loop can be tested without spending credit.

/** One scripted reply: text, tool calls, or an error to throw. */
export type Reply =
  { text?: string; calls?: { name: string; args: unknown }[]; extra?: object } | Error;

export const USAGE = {
  inputTokens: 1000,
  cachedInputTokens: 800,
  outputTokens: 50,
  costMicroAud: 675,
};

/** A fake Agentaus that plays back replies in order and records every request it was sent. */
export function fakeAgentaus(replies: Reply[] | ((round: number) => Reply)) {
  const requests: ChatRequest[] = [];
  const client: Pick<AgentausClient, "chatStream"> = {
    async *chatStream(request: ChatRequest): AsyncGenerator<StreamEvent> {
      requests.push(structuredClone(request));
      const round = requests.length;
      const reply = typeof replies === "function" ? replies(round) : replies[round - 1];
      if (!reply) throw new Error(`no reply scripted for round ${round}`);
      if (reply instanceof Error) throw reply;
      if (reply.text) yield { type: "text", text: reply.text };
      const toolCalls: ToolCall[] = (reply.calls ?? []).map((c, i) => ({
        id: `call-${round}-${i}`,
        type: "function",
        function: { name: c.name, arguments: JSON.stringify(c.args) },
      }));
      for (const toolCall of toolCalls) yield { type: "tool_call", toolCall };
      yield {
        type: "done",
        response: {
          message: {
            role: "assistant",
            content: reply.text ?? null,
            tool_calls: toolCalls,
            ...reply.extra,
          },
          finish_reason: toolCalls.length ? "tool_calls" : "stop",
          usage: USAGE,
        },
      };
    },
  };
  return { client, requests };
}
