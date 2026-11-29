/**
 * Agentaus connection check (Phase 0 of the FinCanvas build guide).
 *
 * Proves two things before we build anything else:
 *   1. A plain chat completion works with our API key.
 *   2. A full tool-call round trip works: the model asks for a custom tool,
 *      we run it, send the result back, and get a final answer.
 *
 * This is the one place that calls Agentaus without packages/agent, on purpose: it tests the
 * raw API itself, so a bug in our client can't hide a problem with Agentaus (or the reverse).
 * Everything else must use packages/agent (scripts/agent-live-check tests that path).
 *
 * Run from the repo root (after `pnpm install`):
 *   pnpm --filter agentaus-check check
 *
 * Reads AGENTAUS_API_KEY (required) and AGENTAUS_BASE_URL (optional)
 * from apps/api/.env, the same file the API uses. The key is never printed.
 */

const BASE_URL = (process.env.AGENTAUS_BASE_URL ?? "https://agentaus.com.au").replace(/\/+$/, "");
const API_KEY = process.env.AGENTAUS_API_KEY;
const ENDPOINT = `${BASE_URL}/api/v1/chat/completions`;
const TIMEOUT_MS = 60_000;

type Role = "system" | "user" | "assistant" | "tool";

interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface Message {
  role: Role;
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

interface ChatResponse {
  choices: { message: Message; finish_reason: string }[];
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

const ERROR_HINTS: Record<number, string> = {
  401: "The API key was rejected. Check AGENTAUS_API_KEY in apps/api/.env.",
  402: "The account is out of credits.",
  406: "The server rejected the Accept header. Do not send 'text/event-stream'.",
  429: "Rate limited. Wait and try again (see the Retry-After header).",
  503: "Agentaus is busy. Try again in a minute.",
};

async function chat(body: Record<string, unknown>): Promise<ChatResponse> {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
      // Agentaus returns 406 for "Accept: text/event-stream".
      Accept: "*/*",
    },
    body: JSON.stringify({ model: "agentaus", stream: false, ...body }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!res.ok) {
    const hint = ERROR_HINTS[res.status] ?? "Unexpected error.";
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`HTTP ${res.status}: ${hint}\n${detail}`);
  }
  return (await res.json()) as ChatResponse;
}

function printUsage(label: string, data: ChatResponse, ms: number): void {
  const u = data.usage;
  const tokens = u ? `${u.prompt_tokens} in / ${u.completion_tokens} out` : "no usage reported";
  console.log(`  ${label}: ${(ms / 1000).toFixed(1)} s, ${tokens}`);
}

// A dummy custom tool, exactly like the guide's get_time example.
const tools = [
  {
    type: "function",
    function: {
      name: "get_time",
      description: "Get the current date and time in a given IANA time zone.",
      parameters: {
        type: "object",
        properties: {
          time_zone: { type: "string", description: "IANA time zone, e.g. Australia/Sydney" },
        },
        required: ["time_zone"],
        additionalProperties: false,
      },
    },
  },
];

function runGetTime(argsJson: string): string {
  const args = JSON.parse(argsJson) as { time_zone?: string };
  const timeZone = args.time_zone ?? "Australia/Sydney";
  const now = new Date().toLocaleString("en-AU", {
    timeZone,
    dateStyle: "full",
    timeStyle: "long",
  });
  return JSON.stringify({ time_zone: timeZone, now });
}

async function testPlainCall(): Promise<void> {
  console.log("\n1. Plain chat completion");
  const start = Date.now();
  const data = await chat({
    messages: [{ role: "user", content: "Reply with one short sentence: hello from FinCanvas." }],
    reasoning_effort: "low",
  });
  console.log(`  Reply: ${data.choices[0]?.message.content?.trim()}`);
  printUsage("Took", data, Date.now() - start);
}

async function testToolRoundTrip(): Promise<void> {
  console.log("\n2. Tool-call round trip");
  const messages: Message[] = [
    { role: "user", content: "What time is it in Canberra right now? Use the get_time tool." },
  ];

  let start = Date.now();
  const first = await chat({ messages, tools, reasoning_effort: "low" });
  printUsage("First call", first, Date.now() - start);

  const choice = first.choices[0];
  const calls = choice?.message.tool_calls ?? [];
  console.log(`  finish_reason: ${choice?.finish_reason}`);
  if (calls.length === 0) {
    throw new Error("Expected a tool call but got plain text. Tool calling is not working yet.");
  }

  // Echo the assistant message back unchanged, then add one tool message per call.
  messages.push(choice.message);
  for (const call of calls) {
    console.log(`  Tool requested: ${call.function.name}(${call.function.arguments})`);
    messages.push({
      role: "tool",
      tool_call_id: call.id,
      content: runGetTime(call.function.arguments),
    });
  }

  start = Date.now();
  const second = await chat({ messages, tools, reasoning_effort: "low" });
  printUsage("Second call", second, Date.now() - start);
  console.log(`  Final answer: ${second.choices[0]?.message.content?.trim()}`);
}

async function main(): Promise<void> {
  if (!API_KEY) {
    console.error(
      "AGENTAUS_API_KEY is not set. Copy apps/api/.env.example to apps/api/.env and add your key.",
    );
    process.exit(1);
  }
  console.log(`Checking Agentaus at ${ENDPOINT}`);
  await testPlainCall();
  await testToolRoundTrip();
  console.log("\nOK: Agentaus is set up. Plain calls and tool calls both work.");
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : "";
  console.error(`\nFAILED: ${message}${cause}`);
  process.exit(1);
});
