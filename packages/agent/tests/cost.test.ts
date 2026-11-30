import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createAgentausClient } from "../src/client";
import { addUsage, AGENTAUS_PRICING, costMicroAud, type Pricing } from "../src/cost";

describe("costMicroAud", () => {
  it.each([
    // [input, of which cached, output, expected micro-AUD, worked out by hand]
    [0, 0, 0, 0],
    [1_000_000, 0, 0, 1_700_000], // $1.70 per million input
    [0, 0, 1_000_000, 6_700_000], // $6.70 per million output
    [1_000_000, 1_000_000, 0, 0], // cached input is free
    [1, 0, 0, 2], // 1.7 rounds up to 2
    [0, 0, 1, 7], // 6.7 rounds up to 7
    [1, 0, 1, 8], // 1.7 + 6.7 = 8.4 rounds down to 8
    [5, 0, 0, 9], // 8.5 rounds up to 9
    [4369, 0, 39, 7689], // nothing cached: 7427.3 + 261.3 = 7688.6
    [4369, 4096, 39, 725], // the usual case: 273 × 1.7 + 39 × 6.7 = 464.1 + 261.3 = 725.4
    [4273, 4096, 149, 1299], // the measured stream call: 177 × 1.7 + 149 × 6.7 = 300.9 + 998.3
    [32_000, 0, 2_000, 67_800], // the guide's typical prompt with no cache: 6.78 cents
  ])(
    "%i in (%i cached) + %i out = %i micro-AUD",
    (inputTokens, cachedInputTokens, outputTokens, expected) => {
      expect(costMicroAud({ inputTokens, cachedInputTokens, outputTokens })).toBe(expected);
    },
  );

  it("treats a missing cached count as 0", () => {
    expect(costMicroAud({ inputTokens: 4369, outputTokens: 39 })).toBe(7689);
  });

  it("never charges less than nothing if cached is reported above the total", () => {
    expect(costMicroAud({ inputTokens: 100, cachedInputTokens: 500, outputTokens: 0 })).toBe(0);
  });

  it("is always a whole number", () => {
    for (const [inputTokens, cachedInputTokens, outputTokens] of [
      [4532, 4096, 438],
      [4297, 0, 86],
      [123_457, 99_999, 9_877],
    ] as const) {
      expect(Number.isInteger(costMicroAud({ inputTokens, cachedInputTokens, outputTokens }))).toBe(
        true,
      );
    }
  });

  it("uses the price it is given, including a cached price", () => {
    const pricing: Pricing = {
      inputMicroAudPerMillionTokens: 3_400_000,
      cachedInputMicroAudPerMillionTokens: 500_000,
      outputMicroAudPerMillionTokens: 13_400_000,
    };
    // 0.5M full-price input + 0.5M cached + 1M output = 1.7 + 0.25 + 13.4 = $15.35
    expect(
      costMicroAud(
        { inputTokens: 1_000_000, cachedInputTokens: 500_000, outputTokens: 1_000_000 },
        pricing,
      ),
    ).toBe(15_350_000);
  });

  it("stays exact for very large runs (no floating point drift)", () => {
    // 1 billion tokens each way, nothing cached: $1,700 + $6,700 = $8,400
    expect(costMicroAud({ inputTokens: 1_000_000_000, outputTokens: 1_000_000_000 })).toBe(
      8_400_000_000,
    );
  });

  it("matches the published price (input $1.70, cached input $0, output $6.70)", () => {
    expect(AGENTAUS_PRICING).toEqual({
      inputMicroAudPerMillionTokens: 1_700_000,
      cachedInputMicroAudPerMillionTokens: 0,
      outputMicroAudPerMillionTokens: 6_700_000,
    });
  });
});

describe("every call returns token counts and cost", () => {
  // As Agentaus reports it: most of the input comes from its cache.
  const usage = {
    prompt_tokens: 4369,
    completion_tokens: 39,
    prompt_tokens_details: { cached_tokens: 4096 },
  };
  const expected = {
    inputTokens: 4369,
    cachedInputTokens: 4096,
    outputTokens: 39,
    costMicroAud: 725,
  };

  function clientWith(body: () => Response, pricing?: Pricing) {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => body());
    return createAgentausClient({ baseUrl: "https://agentaus.test", apiKey: "k", fetch, pricing });
  }

  const jsonReply = (content: string) => () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }],
        usage,
      }),
      { headers: { "Content-Type": "application/json" } },
    );

  it("chat", async () => {
    const result = await clientWith(jsonReply("Hi")).chat({
      messages: [{ role: "user", content: "Hi" }],
      reasoning_effort: "low",
    });
    expect(result.usage).toEqual(expected);
  });

  it("chatStream (usage arrives in the last chunk)", async () => {
    const wire =
      `data: ${JSON.stringify({ choices: [{ delta: { content: "Hi" }, finish_reason: "stop" }] })}\n\n` +
      `data: ${JSON.stringify({ choices: [], usage })}\n\n` +
      "data: [DONE]\n\n";
    const stream = () => new Response(wire, { headers: { "Content-Type": "text/event-stream" } });

    let done;
    for await (const event of clientWith(stream).chatStream({
      messages: [{ role: "user", content: "Hi" }],
      reasoning_effort: "low",
    })) {
      if (event.type === "done") done = event.response.usage;
    }
    expect(done).toEqual(expected);
  });

  it("extract", async () => {
    const result = await clientWith(jsonReply('{"total_cents":4520}')).extract({
      messages: [{ role: "user", content: "Total $45.20" }],
      schema: z.object({ total_cents: z.number().int() }),
      name: "receipt",
      reasoning_effort: "low",
    });
    expect(result.usage).toEqual(expected);
  });

  it("uses the client's pricing when given one", async () => {
    const free: Pricing = {
      inputMicroAudPerMillionTokens: 0,
      cachedInputMicroAudPerMillionTokens: 0,
      outputMicroAudPerMillionTokens: 0,
    };
    const result = await clientWith(jsonReply("Hi"), free).chat({
      messages: [{ role: "user", content: "Hi" }],
      reasoning_effort: "low",
    });
    expect(result.usage).toEqual({ ...expected, costMicroAud: 0 });
  });

  it("is null when Agentaus doesn't report usage (never a guess)", async () => {
    const noUsage = () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: "Hi" }, finish_reason: "stop" }],
        }),
        { headers: { "Content-Type": "application/json" } },
      );
    const result = await clientWith(noUsage).chat({
      messages: [{ role: "user", content: "Hi" }],
      reasoning_effort: "low",
    });
    expect(result.usage).toBeNull();
  });
});

describe("the package never writes to the database", () => {
  it("depends only on @fincanvas/shared, zod, and the OCR and PDF packages (no database client)", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(Object.keys(pkg.dependencies).sort()).toEqual([
      "@fincanvas/shared",
      "@napi-rs/canvas",
      "@tesseract.js-data/eng",
      "pdfjs-dist",
      "sharp",
      "tesseract.js",
      "zod",
    ]);
  });
});

describe("addUsage", () => {
  const a = { inputTokens: 4500, cachedInputTokens: 256, outputTokens: 300, costMicroAud: 9000 };
  const b = { inputTokens: 4900, cachedInputTokens: 4352, outputTokens: 150, costMicroAud: 3500 };

  it("adds up the calls that reported usage, and skips the ones that didn't", () => {
    expect(addUsage(a, null, b)).toEqual({
      inputTokens: 9400,
      cachedInputTokens: 4608,
      outputTokens: 450,
      costMicroAud: 12500,
    });
    expect(addUsage(a)).toEqual(a);
  });

  it("is null when no call reported usage", () => {
    expect(addUsage(null, null)).toBeNull();
    expect(addUsage()).toBeNull();
  });
});
