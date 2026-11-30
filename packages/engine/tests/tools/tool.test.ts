import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  defineTool,
  executeToolCall,
  PHASE_2_TOOLS,
  toolDefinitions,
  type ToolContext,
} from "../../src/tools/index";
import { groupEntries, weekStart } from "../../src/tools/query-entries";
import type { EntryRow } from "../../src/tools/records";

// These run without a database: every check here happens before a tool touches Postgres.
// A database that throws on use proves it.
const noDb = new Proxy(
  {},
  {
    get() {
      throw new Error("the database should not be used");
    },
  },
);
const ctx = { db: noDb, userId: "u", spaceId: "s", agentRunId: null } as unknown as ToolContext;

const call = (name: string, args: unknown) =>
  executeToolCall(PHASE_2_TOOLS, ctx, {
    name,
    arguments: typeof args === "string" ? args : JSON.stringify(args),
  });

/** Every object in a JSON schema, however deep. */
function objectsIn(schema: unknown): Record<string, unknown>[] {
  if (!schema || typeof schema !== "object") return [];
  const node = schema as Record<string, unknown>;
  const here = node.type === "object" ? [node] : [];
  return [...here, ...Object.values(node).flatMap(objectsIn)];
}

describe("tool definitions", () => {
  const definitions = toolDefinitions(PHASE_2_TOOLS);

  it("offers the Phase 2 tools and the 4.3b category tools, each with a one-line description", () => {
    expect(definitions.map((d) => d.function.name)).toEqual([
      "query_entries",
      "add_entries",
      "update_entry",
      "delete_entry",
      "list_categories",
      "create_category",
      "rename_category",
      "remove_category",
    ]);
    for (const d of definitions) {
      expect(d.type).toBe("function");
      expect(d.function.description).not.toContain("\n");
      expect(d.function.description.length).toBeLessThan(160);
    }
  });

  it("makes every schema strict: no unknown fields anywhere", () => {
    for (const d of definitions) {
      const objects = objectsIn(d.function.parameters);
      expect(objects.length).toBeGreaterThan(0);
      for (const object of objects) expect(object.additionalProperties).toBe(false);
    }
  });

  it("keeps schemas small: no $schema line and no long regexes", () => {
    const text = JSON.stringify(definitions);
    expect(text).not.toContain("$schema");
    expect(text).not.toContain('"pattern"');
    // All of them are resent on every call; keep them well under ~1,500 tokens.
    expect(text.length).toBeLessThan(6000);
  });

  it("asks for amounts as text, so no amount passes through a float", () => {
    const add = definitions.find((d) => d.function.name === "add_entries");
    expect(JSON.stringify(add?.function.parameters)).toContain(
      '"amount":{"type":"string","description":"Dollars as text',
    );
  });
});

describe("executeToolCall checks the AI's arguments before anything runs", () => {
  it("names the available tools when asked for one that doesn't exist", async () => {
    const result = await call("drop_tables", {});
    expect(result).toMatchObject({ ok: false, name: "drop_tables" });
    expect(result.ok ? "" : result.error).toContain("Available: query_entries, add_entries");
    expect(JSON.parse(result.content)).toHaveProperty("error");
  });

  it("refuses arguments that aren't JSON", async () => {
    const result = await call("list_categories", "{kind: income");
    expect(result.ok ? "" : result.error).toContain("not valid JSON");
  });

  it.each([
    ["a date that isn't a date", { type: "income", from: "2026-11-31", to: "2026-11-30" }, "from"],
    ["from after to", { type: "income", from: "2026-12-01", to: "2026-11-30" }, "on or before"],
    ["an unknown type", { type: "profit", from: "2026-11-01", to: "2026-11-30" }, "type"],
    [
      "a field we don't know",
      { type: "income", from: "2026-11-01", to: "2026-11-30", sql: "x" },
      "sql",
    ],
  ])("query_entries: %s", async (_label, args, mention) => {
    const result = await call("query_entries", args);
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.error).toContain(mention);
  });

  it.each([
    ["words", "forty five", "isn't a dollar amount"],
    ["three decimal places", "45.005", "isn't a dollar amount"],
    ["zero", "0.00", "can't be zero"],
  ])("add_entries refuses an amount in %s", async (_label, amount, message) => {
    const result = await call("add_entries", {
      entries: [{ type: "expense", amount, date: "2026-11-29", description: "Groceries" }],
    });
    expect(result.ok ? "" : result.error).toContain(message);
  });

  it("add_entries refuses a number instead of text, and more than 20 entries", async () => {
    const one = { type: "expense", amount: 45, date: "2026-11-29", description: "Groceries" };
    expect((await call("add_entries", { entries: [one] })).ok).toBe(false);
    const many = Array.from({ length: 21 }, () => ({ ...one, amount: "45.00" }));
    expect((await call("add_entries", { entries: many })).ok).toBe(false);
  });

  it("update_entry needs something to change", async () => {
    const result = await call("update_entry", { entry_id: "01a2275a-5f5a-732b-945b-78cddcbd0002" });
    expect(result.ok ? "" : result.error).toContain("at least one field");
  });

  it("turns an unexpected failure into a plain message, keeping the cause for our logs", async () => {
    const broken = defineTool({
      name: "broken",
      description: "Always fails",
      input: z.strictObject({}),
      label: () => "Breaking",
      summary: () => "Broke",
      risk: "safe",
      run: () => Promise.reject(new Error("secret internal detail")),
    });
    // The Space check runs first; let it pass so the tool itself fails.
    const db = { space: { findFirst: () => Promise.resolve({ id: "s" }) } };
    const result = await executeToolCall([broken], { ...ctx, db } as unknown as ToolContext, {
      name: "broken",
      arguments: "",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBe("Something went wrong running broken. Try again later.");
    expect(result.content).not.toContain("secret");
    expect(result.cause).toBeInstanceOf(Error);
  });
});

describe("grouping", () => {
  const entry = (
    date: string,
    cents: number,
    category: string | null = null,
    spaceId = "s",
  ): EntryRow => ({
    id: date + cents,
    spaceId,
    type: "expense",
    amountCents: cents,
    gstCents: 0,
    currency: "AUD",
    occurredOn: new Date(`${date}T00:00:00Z`),
    description: "x",
    categoryId: null,
    contactId: null,
    source: "manual",
    status: "confirmed",
    category: category ? { name: category } : null,
    contact: null,
  });

  it("starts weeks on Monday", () => {
    const sunday = new Date("2026-11-29T00:00:00Z");
    const monday = new Date("2026-11-23T00:00:00Z");
    expect(weekStart(sunday)).toEqual(monday);
    expect(weekStart(monday)).toEqual(monday);
  });

  it("totals each week in date order, in whole cents", () => {
    const entries = [entry("2026-11-29", 10), entry("2026-11-23", 20), entry("2026-11-22", 1)];
    expect(groupEntries(entries, "week")).toEqual([
      { name: "Week of 16 Nov 2026", total: "$0.01", count: 1 },
      { name: "Week of 23 Nov 2026", total: "$0.30", count: 2 },
    ]);
  });

  it("lists categories biggest first, with entries that have none as Uncategorised", () => {
    const entries = [
      entry("2026-11-01", 500, "Fuel"),
      entry("2026-11-02", 900),
      entry("2026-11-03", -100, "Fuel"),
    ];
    expect(groupEntries(entries, "category")).toEqual([
      { name: "Uncategorised", total: "$9.00", count: 1 },
      { name: "Fuel", total: "$4.00", count: 2 },
    ]);
  });

  it("totals each Space by name, biggest first (step 4.7)", () => {
    const names = { k: "Maya's Kitchen", p: "Personal" };
    const entries = [entry("2026-11-01", 500, null, "p"), entry("2026-11-02", 900, null, "k")];
    expect(groupEntries(entries, "space", names)).toEqual([
      { name: "Maya's Kitchen", total: "$9.00", count: 1 },
      { name: "Personal", total: "$5.00", count: 1 },
    ]);
  });

  it("labels months in words", () => {
    expect(groupEntries([entry("2026-10-31", 100), entry("2026-11-01", 200)], "month")).toEqual([
      { name: "October 2026", total: "$1.00", count: 1 },
      { name: "November 2026", total: "$2.00", count: 1 },
    ]);
  });
});
