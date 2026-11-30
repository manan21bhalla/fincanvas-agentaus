import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createAgentausClient } from "../src/client";
import { AgentausError } from "../src/errors";
import { jsonSchemaFormat, parseExtraction } from "../src/extract";

// fetch is mocked: no real calls.

const receiptSchema = z.object({
  merchant: z.string(),
  total_cents: z.number().int().positive(),
  gst_cents: z.number().int().nonnegative().nullable(),
  date: z.iso.date(),
  category: z.enum(["Groceries", "Fuel", "Eating out"]),
});

const messages = [
  { role: "system" as const, content: "Read the receipt." },
  { role: "user" as const, content: "WOOLWORTHS 26/11/2026 TOTAL $45.20 GST $4.11" },
];

/** A client whose fetch answers with `content` as the assistant's text. */
function clientAnswering(content: string | null) {
  const fetch = vi.fn<typeof globalThis.fetch>(
    async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }],
          usage: { prompt_tokens: 120, completion_tokens: 30 },
        }),
        { headers: { "Content-Type": "application/json" } },
      ),
  );
  const client = createAgentausClient({ baseUrl: "https://agentaus.test", apiKey: "k", fetch });
  return { client, fetch };
}

const goodReceipt = {
  merchant: "Woolworths",
  total_cents: 4520,
  gst_cents: 411,
  date: "2026-11-26",
  category: "Groceries",
};

describe("extract", () => {
  it("sends response_format json_schema built from the Zod schema, with no tools", async () => {
    const { client, fetch } = clientAnswering(JSON.stringify(goodReceipt));
    await client.extract({
      messages,
      schema: receiptSchema,
      name: "receipt",
      description: "One shop receipt",
      reasoning_effort: "low",
    });

    const body = JSON.parse(fetch.mock.calls[0]![1]?.body as string);
    expect(body).toMatchObject({
      model: "agentaus",
      stream: false,
      reasoning_effort: "low",
      messages,
      response_format: {
        type: "json_schema",
        json_schema: { name: "receipt", description: "One shop receipt" },
      },
    });
    expect(body.tools).toBeUndefined();

    const schema = body.response_format.json_schema.schema;
    expect(schema.$schema).toBeUndefined();
    expect(schema).toMatchObject({
      type: "object",
      required: ["merchant", "total_cents", "gst_cents", "date", "category"],
      additionalProperties: false,
      properties: { category: { enum: ["Groceries", "Fuel", "Eating out"] } },
    });
  });

  it("returns the checked data, typed, with usage", async () => {
    const { client } = clientAnswering(JSON.stringify(goodReceipt));
    const result = await client.extract({
      messages,
      schema: receiptSchema,
      name: "receipt",
      reasoning_effort: "low",
    });

    expect(result).toEqual({
      data: goodReceipt,
      usage: { inputTokens: 120, cachedInputTokens: 0, outputTokens: 30, costMicroAud: 405 }, // 204 + 201
    });
    // Typed from the schema: this line only compiles because total_cents is a number.
    const cents: number = result.data.total_cents;
    expect(cents).toBe(4520);
  });

  it("accepts JSON wrapped in a ```json fence", async () => {
    const { client } = clientAnswering(
      "```json\n" + JSON.stringify(goodReceipt, null, 2) + "\n```\n\n",
    );
    const { data } = await client.extract({
      messages,
      schema: receiptSchema,
      name: "receipt",
      reasoning_effort: "low",
    });
    expect(data.merchant).toBe("Woolworths");
  });

  it("applies the schema's transforms and defaults", async () => {
    const schema = z.object({
      merchant: z.string().transform((s) => s.trim()),
      currency: z.string().default("AUD"),
    });
    const { client } = clientAnswering('{"merchant":"  Bunnings  "}');
    const { data } = await client.extract({ messages, schema, name: "x", reasoning_effort: "low" });
    expect(data).toEqual({ merchant: "Bunnings", currency: "AUD" });
  });

  it.each([
    ["prose instead of JSON", "The total is $45.20.", /Not JSON/],
    ["an empty reply", null, /Not JSON/],
    ["a missing field", JSON.stringify({ ...goodReceipt, merchant: undefined }), /merchant/],
    ["a wrong type", JSON.stringify({ ...goodReceipt, total_cents: "45.20" }), /total_cents/],
    ["a value outside the enum", JSON.stringify({ ...goodReceipt, category: "Food" }), /category/],
    ["a bad date", JSON.stringify({ ...goodReceipt, date: "26/11/2026" }), /date/],
  ])("throws invalid_output for %s", async (_label, content, detail) => {
    const { client, fetch } = clientAnswering(content);
    const error = await client
      .extract({ messages, schema: receiptSchema, name: "receipt", reasoning_effort: "low" })
      .catch((err: unknown) => err);

    expect(error).toBeInstanceOf(AgentausError);
    expect(error).toMatchObject({
      code: "invalid_output",
      message: "Agentaus did not return the data we asked for.",
      detail: expect.stringMatching(detail),
    });
    expect((error as AgentausError).retryable).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("uses the same error handling as chat (for example 402)", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response("", { status: 402 }));
    const client = createAgentausClient({ baseUrl: "https://agentaus.test", apiKey: "k", fetch });
    await expect(
      client.extract({ messages, schema: receiptSchema, name: "receipt", reasoning_effort: "low" }),
    ).rejects.toMatchObject({ code: "out_of_credits" });
  });
});

describe("jsonSchemaFormat", () => {
  it("describes optional and nullable fields from the input side", () => {
    const format = jsonSchemaFormat(
      "payslip",
      z.object({
        employer: z.string(),
        super_cents: z.number().int().nullable(),
        hours: z.number().optional(),
      }),
    );
    expect(format.json_schema).not.toHaveProperty("description");
    expect(format.json_schema.schema).toMatchObject({
      required: ["employer", "super_cents"], // hours is optional
      properties: { super_cents: { anyOf: [{ type: "integer" }, { type: "null" }] } },
    });
  });
});

describe("parseExtraction", () => {
  it("trims whitespace and newlines around the JSON", () => {
    expect(parseExtraction('\n {"a":1} \n\n', z.object({ a: z.number() }))).toEqual({ a: 1 });
  });
});

describe("extract's output cap", () => {
  it("sends max_completion_tokens only when it's given", async () => {
    const { client, fetch } = clientAnswering(JSON.stringify(goodReceipt));
    const request = { messages, schema: receiptSchema, name: "receipt" } as const;
    await client.extract({ ...request, reasoning_effort: "low" });
    await client.extract({ ...request, reasoning_effort: "low", max_completion_tokens: 2500 });
    const [first, second] = fetch.mock.calls.map((c) => JSON.parse(c[1]?.body as string));
    expect(first).not.toHaveProperty("max_completion_tokens");
    expect(second.max_completion_tokens).toBe(2500);
  });

  it("turns a reply cut off at the cap into invalid_output", async () => {
    const { client } = clientAnswering('{"merchant":"Woolworths","total_cents":45');
    await expect(
      client.extract({
        messages,
        schema: receiptSchema,
        name: "receipt",
        reasoning_effort: "low",
        max_completion_tokens: 40,
      }),
    ).rejects.toMatchObject({ code: "invalid_output" });
  });
});
