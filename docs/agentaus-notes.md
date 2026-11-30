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

**Prices** (AUD per million tokens, from https://agentaus.com.au/eng/docs/pricing and the getting-started page, both read
29 Nov 2026): **input $1.70, cached input $0, output $6.70.** `packages/agent` uses these (`AGENTAUS_PRICING` in
`cost.ts`) and charges the cached part of the input (`prompt_tokens_details.cached_tokens`) at $0.

- **Most input is cached.** Agentaus's built-in prompt (about 4,100 to 4,350 tokens) is almost always cached, so a short call
  costs about **AUD 0.04 to 0.07 cents**, mostly output. Example: 4,370 in (4,352 cached) + 55 out = 399 micro-AUD.
- Without the cache, the same short call would be about 0.8 cents (the figure in earlier versions of these notes).
- Cost grows with what isn't cached: our own system prompt, tools and chat history (if they change between calls) and
  the output. The guide's "about 7 cents for 3 tool rounds" assumes no caching, so expect much less.
- We haven't checked a real bill against these numbers. Compare the dashboard's spend with our logged `costMicroAud` once runs
  are saved (Phase 2.4).

## Tool calling

- A custom tool request returned `finish_reason: "tool_calls"`, with `function.arguments` as a JSON **string**.
- Sending back the assistant message unchanged, followed by a `tool` message with the matching `tool_call_id`, gave a
  correct final answer on every run.
- With one city, the model made one tool call per reply.
- **Parallel tool calls work.** "What time is it in Perth and in Sydney?" got two `get_time` calls in one reply,
  and sending back both results in one go gave a correct answer.
- Plain text replies come with `tool_calls: []` (an empty array, not missing), so check its length.
- Tool call ids look like `chatcmpl-tool-944607a0566e5a25`.
- Text replies often end with `"\n\n"`. Trim before showing or saving them.
- A3 live check through `chat()` (`packages/agent`): plain reply 0.6 s, tool round trip 1.1 s + 1.1 s.

## Streaming

Measured on 29 November 2026 with `chatStream()` and one raw `curl`.

- The reply comes back as `Content-Type: text/event-stream; charset=utf-8`, even with `Accept: */*`.
- **All tool calls arrive in one chunk**, as the guide says. Each has an `index` (0, 1, ...), its `id` and `name`, and the
  complete `arguments`. `finish_reason: "tool_calls"` is in that same chunk.
- The first chunk is empty (`"content": ""`, with `role` set). Then come the content pieces, then a chunk with
  `choices: []` and `usage`, then `data: [DONE]`.
- **Text arrives in a few big pieces, not word by word.** A 3-sentence answer took 4.0 s to start, came in 6 pieces, and took 7.4 s in total. The live
  feed should show a "Thinking…" step straight away.
- A tool-call reply arrives all at once: 4.8 s from the request to the tool calls.
- The usage chunk also has `input_tokens`, `output_tokens`, `total_tokens` and
  `prompt_tokens_details.cached_tokens` (4,096 of 4,273 on one call). **Agentaus caches most of the prompt**, and
  cached input is free (see Cost above).

## Structured output (`response_format: json_schema`)

Measured on 29 November 2026 with `extract()` (2 runs on a typed-out Woolworths receipt) and one raw `curl`.

- **It works.** Each reply was valid JSON in the right shape: all required fields present, integers as integers, the
  enum respected, and no extra fields.
- The content is plain JSON followed by `"\n\n"`, with no ```json fence. `extract()` trims it.
- **The shape is right, but the values can still be wrong.** One run returned the date as `2611-11-26` (a valid date, but
  the wrong year), and one ignored "no spaces" for the ABN. The schema can't catch this. Phase 5 needs its own checks
  (the date isn't in the future, GST ≤ 1/11 of the total, ABN digits) and a "needs review" path.
- Time: 4.4 to 5.4 s per receipt, with 4,532 input and 438 to 550 output tokens at `reasoning_effort: "low"`. That's about AUD 1.1 cents.
- No `tools` were sent, so Agentaus's built-in web search was available. The token counts show it wasn't used, but we
  haven't confirmed a way to switch it off for `extract()`.

## Receipt reading (`agentaus_image_analyse`)

Tested on 29 November 2026 (step A8) with a made-up receipt rendered to a 536×613 JPEG (41 KB) and a 360×412 grayscale
copy (17 KB), with raw requests and `reasoning_effort: "low"`. About 13 calls, roughly AUD 25 cents in total.

**Answer to A8: no, not as far as we can tell. Worse, with `response_format` the model invents the receipt.**

- **Image tool + `response_format` in one request:** HTTP 200 with valid JSON in the right shape, but **every value was made up**
  ("Fresh Fields Market", $20.73, quinoa, rocket, almond milk). Nothing like that is on the image. The input was 4,483 tokens, the same as a
  call with no tools, so the image tool **did not run at all**. The JSON passes the schema, so validation can't catch it.
- **No tool + `response_format`, image in the message:** an empty placeholder ("Unknown", $0, no items). The model can't
  see images directly.
- **The tool does run without `response_format`.** The input rises to about 9,100–9,300 tokens: the model calls the tool on Agentaus's side and
  gets its result back. But the tool reported **"no images were provided in the request"** for every way we tried to send
  the base64 image:

  | How the image was sent                                                          | Result                           |
  | ------------------------------------------------------------------------------- | -------------------------------- |
  | User message part `{ type: "image_url", image_url: { url: dataUrl } }` (OpenAI) | Tool ran, "no images"            |
  | Same, with `image_url` as a plain string                                        | Tool didn't run, "no image"      |
  | User message part `{ type: "input_image", image_url: dataUrl }`                 | Tool didn't run, "no image"      |
  | Tool entry `{ type: "agentaus_image_analyse", images: [dataUrl] }`              | **HTTP 400** `images is invalid` |
  | Tool entry `{ type: "agentaus_image_analyse", images: [{ url: dataUrl }] }`     | Accepted. Tool ran, "no images"  |
  | Tool entry `{ ..., agentaus_image_analyse: { images: [dataUrl] } }`             | Accepted. Tool didn't run        |
  | Top-level request field `images: [dataUrl]`                                     | Accepted. Tool ran, "no images"  |
  | Data URL in the message text (17 KB image = 40,325 input tokens, about 7 cents) | Tool ran, "no image"             |

- The 400 suggests the tool entry has a real `images` field that expects objects. `[{ url }]` gets past the check, but the image still
  doesn't reach the tool. We haven't found the right format.
- **The docs don't cover this.** As of 29 Nov 2026 the only developer page is "getting started", and
  `/docs/api/chat-completions` returns 404. The guide's "up to 5 images, public URL or base64 data URL, 10 MB" comes from docs we
  couldn't find.

**What this means for Phase 5:**

1. **Never send `response_format` together with `agentaus_image_analyse`.** It produces believable fake receipts.
2. Plan the guide's two-call route: (1) an image call with only the image tool, which returns a text description, then
   (2) a cheap `extract()` call that turns that text into JSON. Step (1) still needs the right image format.
3. Ask Trellis Data (or check the dashboard's API docs) how to pass a base64 image to `agentaus_image_analyse`.
4. The fallback is the guide's "extract the text on the server first" route (OCR, or PDF text for payslips), then `extract()`,
   which we know works.
5. Whatever route we use, check the extracted values against the image source (the guide's "needs review" checks). A clean JSON
   result doesn't mean the model saw the receipt.

### Retested 30 November 2026

Before building the receipt reader (Phase 5, step 5.1). About 5 calls, roughly AUD 8 cents.

| What we sent                                                                         | Result                                                                                   |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Base64 image as a `image_url` message part, image tool on (the receipt reader's way) | Tool didn't run (4,583 tokens in): "the receipt image didn't come through"               |
| A **public** image URL (a Wikimedia sample receipt) as a `image_url` part            | Tool ran (9,276 in): "no image was actually attached"                                    |
| The same URL in the tool entry, `images: [{ url }]`                                  | Tool ran (9,286 in): "no image came through"                                             |
| The URL in the message text                                                          | "My image analysis tool only works with images uploaded directly into this conversation" |

- So it isn't base64: the tool doesn't get public URLs either.
- Still no docs: `/docs` is a landing page, `/llms.txt` returns the same HTML, and the other doc
  paths are 404. `/api/v1/files`, `/uploads`, `/images`, `/attachments` and `/upload` are 404
  (only `/api/v1/datasets`, Doc Hub, exists).
- Trellis Data couldn't tell us more. So photos are read with OCR (Tesseract) on our own server
  and only the text goes to Agentaus: see [shortcomings](shortcomings.md#1-agentaus-cant-take-images)
  and [receipts](internals/receipts.md#photos-ocr-on-our-server).

### `extract()` on receipt text (step 5.1)

Measured on 30 November 2026 with `try-receipt`'s 5 samples: **5 of 5 right** once our code
reads day-first dates. 3 to 6 seconds, about 4,700 tokens in and 140 to 330 out, about 1 cent
each. One run copied a date as printed ("03/11/2026" for "03/11/26") instead of YYYY-MM-DD,
so `australianDate` now converts the usual Australian forms. One run merged a fuel line and
dropped its discount line from `items`: items are for the card only, and the total was right.

### `extract()` on payslips (step 5.2)

Measured on 30 November 2026 with `try-payslip` (made-up payslip PDFs) at `reasoning_effort:
"low"`: one try was right only about half to five sixths of the time. Tax and super were listed
as deductions too, a deduction was missed, fields were scrambled (`"period_start": "super"`), and
some values came back as **`@@OMITTED@@`**, which looks like an undocumented filter hiding
personal details. One reply ran away to 11,434 output tokens (about 100 s, 8 cents).
`reasoning_effort: "high"` was worse (4 of 6 wrong, 11 to 29 s). Workaround and results:
[shortcomings](shortcomings.md#5-agentaus-json-is-unreliable-on-payslips).

### Output caps

`max_tokens` and `max_completion_tokens` both work (30 November 2026): with a cap of 40, the reply
stopped at 40 output tokens with `finish_reason: "length"` and empty content (the reasoning used
them all). The readers send `max_completion_tokens: 2500`.

## Not measured yet

- `reasoning_effort: "high"` (the guide's setting for the main agent): its speed and output tokens.
- A real bill compared with our logged `costMicroAud` (the docs say cached input is $0).
- How to pass a base64 image to `agentaus_image_analyse` (see above).
- 429 and 503 responses, and the `Retry-After` header.
- The context window size (the guide reports about 131,000 tokens, unconfirmed).
