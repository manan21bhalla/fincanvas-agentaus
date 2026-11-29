# Agentaus: measured notes

What we have measured against the real Agentaus API, as opposed to what the build guide or the docs say.
Update this file when we measure something new or when Agentaus changes.

Last measured: 29 November 2026, with a development key, from a developer Mac.

## Connection

| Setting  | Value                                                                                      |
| -------- | ------------------------------------------------------------------------------------------ |
| Host     | `https://agentaus.com.au`                                                                  |
| Endpoint | `POST /api/v1/chat/completions` (OpenAI-compatible)                                        |
| Auth     | `Authorization: Bearer <key>`                                                              |
| Model    | `agentaus`                                                                                 |
| `Accept` | Send `*/*`. Agentaus returns **406** for `Accept: text/event-stream`, even when streaming. |

The key lives in `apps/api/.env` only. `scripts/agentaus-check` reads the same file.

## Response times

All calls used `reasoning_effort: "low"` and short prompts. There were 10 calls in total: 3 runs of
`pnpm --filter agentaus-check check` (3 calls each) plus 1 streamed call through `/api/dev/hello`.

| Call                                    | Run 1 | Run 2 | Run 3 |
| --------------------------------------- | ----- | ----- | ----- |
| Plain completion (`stream: false`)      | 3.5 s | 0.9 s | 3.3 s |
| Tool call, first request                | 1.1 s | 4.2 s | 4.1 s |
| Tool call, second request (with result) | 4.2 s | 0.8 s | 1.1 s |
| Whole check script (3 calls)            | 9 s   | 6 s   | 9 s   |

The streamed hello (`stream: true`) took 1.1 s in total.

- **Each call took 0.8 to 4.2 s (median 3.3 s).** That's faster than the guide's unconfirmed "6 to 20 seconds".
  That figure may apply to `reasoning_effort: "high"` or to long contexts, which we haven't measured yet.
- **The time varies a lot.** The same request took 0.9 s once and 3.5 s another time, so a run with 3 to 4 tool rounds
  could take around 15 s. The live feed still matters.

## Token counts

| Call                                         | Input tokens | Output tokens |
| -------------------------------------------- | ------------ | ------------- |
| Plain completion, one short sentence         | 4,369        | 32–42         |
| Streamed hello, one short sentence           | 4,370        | 66            |
| Tool call, first request (1 custom tool)     | 4,297        | 85–86         |
| Tool call, second request (with tool result) | 4,390–4,398  | 33–101        |

- **About 4,300 input tokens before we send anything.** A one-sentence prompt costs about 4,370 input tokens, so almost all
  of it is Agentaus's built-in system prompt, which our system message is added on top of. Every call pays this, so
  cutting our own context saves less than it might seem.
- **With a custom tool, input was about 70 tokens smaller than with no tools.** This is probably because the built-in web search and fetch
  tools are switched off when custom tools are sent. Not confirmed.
- Usage counts came back on every call, both streamed and not streamed.

## Cost

At AUD $1.70 per million input tokens and $6.70 per million output tokens (Agentaus 1 price from the guide):

- One short call costs about **AUD 0.8 cents**, almost all of it input.
- One run of the check script (3 calls) costs about **AUD 2.4 cents**.
- The guide estimates about 7 cents for a prompt with 3 tool rounds (about 32,000 input tokens). That fits: the overhead of about 4,300 tokens per call
  plus our system prompt, tools and history adds up quickly.

## Tool calling

- A custom tool request returned `finish_reason: "tool_calls"`, with `function.arguments` as a JSON **string**.
- Sending back the assistant message unchanged, followed by a `tool` message with the matching `tool_call_id`, gave a
  correct final answer on every run.
- In every run the model made exactly one tool call per reply. We haven't seen parallel tool calls yet.
- Plain text replies come with `tool_calls: []` (an empty array, not missing), so check its length.
- Tool call ids look like `chatcmpl-tool-944607a0566e5a25`.
- Text replies often end with `"\n\n"`. Trim before showing or saving them.
- A3 live check through `chat()` (`packages/agent`): plain reply 0.6 s, tool round trip 1.1 s + 1.1 s.

## Not measured yet

- `reasoning_effort: "high"` (the guide's setting for the main agent): its speed and output tokens.
- Tool calls in streaming mode (the guide says they arrive in one chunk).
- Several tool calls in one reply (`parallel_tool_calls` defaults to true).
- `response_format: json_schema`, which `extract` will use.
- 429 and 503 responses, and the `Retry-After` header.
- The context window size (the guide reports about 131,000 tokens, unconfirmed).
