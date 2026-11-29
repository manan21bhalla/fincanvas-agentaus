/**
 * Phase 2.1 gate: the Agentaus client against the real API.
 *
 * Calls each function in @fincanvas/agent once for real:
 *   1. chat()        a plain question
 *   2. chatStream()  a tool-call round trip (asks for two cities, so usually two tool calls)
 *   3. extract()     a typed-out receipt into a Zod schema
 *
 * Run from the repo root (after `pnpm install`):
 *   pnpm --filter agent-live-check check
 *
 * Reads AGENTAUS_API_KEY and AGENTAUS_BASE_URL from apps/api/.env and passes them to the
 * client (the package itself never reads the environment). The key is never printed.
 * Costs well under AUD 1 cent (most input is cached, and cached input is free).
 * Exits with code 1 if any call fails.
 */
import {
  AgentausError,
  createAgentausClient,
  type ChatMessage,
  type StreamEvent,
  type ToolDefinition,
  type Usage,
} from "@fincanvas/agent";
import { z } from "zod";

const apiKey = process.env.AGENTAUS_API_KEY;
if (!apiKey) {
  console.error(
    "AGENTAUS_API_KEY is not set. Copy apps/api/.env.example to apps/api/.env and add your key.",
  );
  process.exit(1);
}
const client = createAgentausClient({
  baseUrl: process.env.AGENTAUS_BASE_URL ?? "https://agentaus.com.au",
  apiKey,
});

const results: { name: string; ok: boolean; ms: number; usage: Usage[]; note: string }[] = [];

/** Run one check, record how it went, and keep going if it fails. */
async function check(name: string, run: () => Promise<{ usage: Usage[]; note: string }>) {
  console.log(`\n${name}`);
  const start = Date.now();
  try {
    const { usage, note } = await run();
    results.push({ name, ok: true, ms: Date.now() - start, usage, note });
  } catch (err) {
    const message =
      err instanceof AgentausError
        ? `${err.code}${err.status ? ` (HTTP ${err.status})` : ""}: ${err.message}${err.detail ? `\n    ${err.detail}` : ""}`
        : err instanceof Error
          ? err.message
          : String(err);
    console.log(`  FAILED: ${message}`);
    results.push({ name, ok: false, ms: Date.now() - start, usage: [], note: "failed" });
  }
}

function fail(message: string): never {
  throw new Error(message);
}

const cents = (microAud: number) => `${(microAud / 10_000).toFixed(3)}c`;

// 1. chat(): one plain, non-streaming question.
await check("1. chat()", async () => {
  const result = await client.chat({
    messages: [{ role: "user", content: "In one short sentence, what is GST in Australia?" }],
    reasoning_effort: "low",
  });
  const text = result.message.content?.trim() ?? "";
  if (!text) fail("The reply had no text.");
  if (result.finish_reason !== "stop")
    fail(`Expected finish_reason "stop", got "${result.finish_reason}".`);
  if (!result.usage) fail("No usage reported.");
  console.log(`  Reply: ${text}`);
  return { usage: [result.usage], note: "text reply" };
});

// 2. chatStream(): stream a tool-call round trip, sending the tool results back.
const getTime: ToolDefinition = {
  type: "function",
  function: {
    name: "get_time",
    description: "Get the current time in ONE IANA time zone. Call once per city.",
    parameters: {
      type: "object",
      properties: {
        time_zone: { type: "string", description: "IANA time zone, e.g. Australia/Perth" },
      },
      required: ["time_zone"],
      additionalProperties: false,
    },
  },
};

function runGetTime(argumentsJson: string): string {
  const { time_zone } = z.object({ time_zone: z.string() }).parse(JSON.parse(argumentsJson));
  const now = new Date().toLocaleString("en-AU", { timeZone: time_zone, timeStyle: "short" });
  return JSON.stringify({ time_zone, now });
}

/** Stream one reply, printing as it goes, and return the final `done` event. */
async function streamOnce(messages: ChatMessage[]) {
  let pieces = 0;
  let done: Extract<StreamEvent, { type: "done" }> | undefined;
  for await (const event of client.chatStream({
    messages,
    tools: [getTime],
    reasoning_effort: "low",
  })) {
    if (event.type === "text") pieces++;
    if (event.type === "tool_call") {
      console.log(
        `  Tool call: ${event.toolCall.function.name}(${event.toolCall.function.arguments})`,
      );
    }
    if (event.type === "done") done = event;
  }
  if (!done) fail("The stream ended without a done event.");
  return { ...done.response, pieces };
}

await check("2. chatStream() with a tool round trip", async () => {
  const messages: ChatMessage[] = [
    {
      role: "user",
      content: "What time is it right now in Perth and in Sydney? Use get_time for each city.",
    },
  ];

  const first = await streamOnce(messages);
  const calls = first.message.tool_calls ?? [];
  if (first.finish_reason !== "tool_calls" || calls.length === 0) {
    fail(
      `Expected tool calls, got finish_reason "${first.finish_reason}" with ${calls.length} calls.`,
    );
  }

  // Echo the assistant message back unchanged, then one tool result per call.
  messages.push(first.message);
  for (const call of calls) {
    messages.push({
      role: "tool",
      tool_call_id: call.id,
      content: runGetTime(call.function.arguments),
    });
  }

  const second = await streamOnce(messages);
  const answer = second.message.content?.trim() ?? "";
  if (second.finish_reason !== "stop" || !answer) fail("Expected a final text answer.");
  console.log(`  Answer (${second.pieces} streamed pieces): ${answer.replace(/\s+/g, " ")}`);

  const usage = [first.usage, second.usage].filter((u): u is Usage => u !== null);
  return { usage, note: `${calls.length} tool call${calls.length === 1 ? "" : "s"} in one reply` };
});

// 3. extract(): a typed-out receipt into checked, typed data.
const receiptSchema = z.object({
  merchant: z.string(),
  date: z.iso.date().describe("YYYY-MM-DD"),
  total_cents: z.number().int().positive(),
  gst_cents: z.number().int().nonnegative().nullable(),
  category: z.enum(["Groceries", "Fuel", "Eating out", "Other"]),
});

await check("3. extract()", async () => {
  const { data, usage } = await client.extract({
    messages: [
      {
        role: "system",
        content: "Extract the receipt. Amounts are in whole cents. Use only what is printed.",
      },
      {
        role: "user",
        content: [
          "FRESHWAY GROCER  ABN 51 824 753 556",
          "Date: 26/11/2026  18:42",
          "MILK 2L                $3.10",
          "SOURDOUGH LOAF         $6.50",
          "OLIVE OIL 750ML *     $13.02",
          "TOTAL                 $22.62",
          "* GST INCLUDED         $1.18",
        ].join("\n"),
      },
    ],
    schema: receiptSchema,
    name: "receipt",
    reasoning_effort: "low",
  });
  console.log(`  Data: ${JSON.stringify(data)}`);

  // The client's job is valid, typed data. Whether the model read every value right is a
  // Phase 5 concern, so wrong values are warnings here, not failures.
  const expected = {
    merchant: "FRESHWAY GROCER",
    date: "2026-11-26",
    total_cents: 2262,
    gst_cents: 118,
  };
  const wrong = Object.entries(expected).filter(
    ([key, value]) =>
      String(data[key as keyof typeof data]).toUpperCase() !== String(value).toUpperCase(),
  );
  for (const [key, value] of wrong) {
    console.log(
      `  Warning: ${key} is ${JSON.stringify(data[key as keyof typeof data])}, expected ${JSON.stringify(value)}`,
    );
  }
  if (!usage) fail("No usage reported.");
  return {
    usage: [usage],
    note: wrong.length === 0 ? "all values right" : `${wrong.length} value(s) off`,
  };
});

// Summary
console.log("\nSummary");
let totalCost = 0;
for (const r of results) {
  const cost = r.usage.reduce((sum, u) => sum + u.costMicroAud, 0);
  const tokensIn = r.usage.reduce((sum, u) => sum + u.inputTokens, 0);
  const tokensCached = r.usage.reduce((sum, u) => sum + u.cachedInputTokens, 0);
  const tokensOut = r.usage.reduce((sum, u) => sum + u.outputTokens, 0);
  totalCost += cost;
  console.log(
    `  ${r.ok ? "PASS" : "FAIL"}  ${r.name.padEnd(40)} ${(r.ms / 1000).toFixed(1).padStart(5)} s  ` +
      `${tokensIn} in (${tokensCached} cached) / ${tokensOut} out  ${cents(cost).padStart(6)}  ${r.note}`,
  );
}
console.log(`  Total cost: ${cents(totalCost)} (cached input is free)`);

const failed = results.filter((r) => !r.ok).length;
if (failed > 0) {
  console.log(`\nFAILED: ${failed} of ${results.length} checks.`);
  process.exit(1);
}
console.log("\nOK: chat, chatStream and extract all work against the real Agentaus.");
