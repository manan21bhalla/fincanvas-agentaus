import { describe, expect, it } from "vitest";
import { fillLabel, fromSpace, LABEL_TEMPLATES, listOf } from "../../src/tools/labels";
import { PHASE_2_TOOLS } from "../../src/tools/index";

// Step 3.3: every step label comes from a template, filled in by our code.
const spaces = { spaceId: "home", spaceNames: { home: "Personal", photo: "Photography" } };

/** A realistic input for each tool, as the AI would send it (checked by the tool's schema). */
const samples: Record<string, unknown> = {
  query_entries: {
    type: "expense",
    from: "2026-11-01",
    to: "2026-11-30",
    categories: ["Groceries", "Eating out"],
    compare_from: "2026-10-01",
    compare_to: "2026-10-31",
  },
  add_entries: {
    entries: [
      {
        type: "expense",
        amount: "45",
        date: "2026-11-30",
        description: "Coles",
        category: "Groceries",
      },
    ],
  },
  update_entry: { entry_id: "01a2275a-5f5a-732b-945b-78cddcbd0002", amount: "12.00" },
  delete_entry: { entry_id: "01a2275a-5f5a-732b-945b-78cddcbd0002" },
  list_categories: {},
  rename_category: { name: "Stock", new_name: "Materials" },
  remove_category: { name: "Wages" },
  create_category: { name: "Packaging", kind: "expense" },
};

const label = (name: string, raw: unknown) => {
  const tool = PHASE_2_TOOLS.find((t) => t.name === name)!;
  return tool.label(tool.input.parse(raw), spaces);
};

describe("step labels", () => {
  it("has one template for every tool, and no template without a tool", () => {
    expect(Object.keys(LABEL_TEMPLATES).sort()).toEqual(PHASE_2_TOOLS.map((t) => t.name).sort());
  });

  it("fills every placeholder of every tool's template", () => {
    for (const tool of PHASE_2_TOOLS) {
      const text = label(tool.name, samples[tool.name]);
      expect(text, tool.name).not.toMatch(/[{}]/);
      // The label starts with the template's fixed opening words.
      const opening = LABEL_TEMPLATES[tool.name as keyof typeof LABEL_TEMPLATES]
        .split("{")[0]!
        .trim();
      expect(text.startsWith(opening), `${tool.name}: "${text}"`).toBe(true);
    }
  });

  it.each([
    [{ type: "income", from: "2026-11-01", to: "2026-11-30" }, "Pulling income for November 2026"],
    [
      samples.query_entries,
      "Pulling spending on Groceries and Eating out for November 2026 vs October 2026",
    ],
    [
      { type: "expense", from: "2026-11-30", to: "2026-11-30", group_by: "category" },
      "Pulling spending for 30 Nov 2026, by category",
    ],
    [
      { type: "transfer", from: "2026-11-03", to: "2026-11-16" },
      "Pulling transfers for 3 Nov 2026 to 16 Nov 2026",
    ],
  ])("query_entries: %j", (raw, expected) => {
    expect(label("query_entries", raw)).toBe(expected);
  });

  it("labels the other tools plainly", () => {
    expect(label("add_entries", samples.add_entries)).toBe("Saving Groceries, $45.00");
    expect(
      label("add_entries", {
        entries: [samples.add_entries, samples.add_entries].flatMap(
          (s) => (s as { entries: unknown[] }).entries,
        ),
      }),
    ).toBe("Saving 2 entries");
    expect(label("create_category", samples.create_category)).toBe("Adding the Packaging category");
    expect(label("delete_entry", samples.delete_entry)).toBe("Deleting an entry");
    expect(label("rename_category", samples.rename_category)).toBe("Renaming Stock to Materials");
    expect(label("remove_category", samples.remove_category)).toBe("Removing the Wages category");
  });

  it("names the Space for a linked read, and not for the run's own Space", () => {
    expect(fromSpace(spaces, "home")).toBe("");
    expect(fromSpace(spaces, "photo")).toBe(" from Photography");
    expect(fromSpace(spaces, "unknown")).toBe(" from a linked Space");
    expect(
      fillLabel(LABEL_TEMPLATES.query_entries, {
        what: "income",
        filter: "",
        space: fromSpace(spaces, "photo"),
        period: "November 2026",
        comparison: "",
        grouping: "",
      }),
    ).toBe("Pulling income from Photography for November 2026");
  });

  it("refuses a template with a placeholder left empty", () => {
    expect(() => fillLabel("Pulling {what} for {period}", { what: "income" })).toThrow("{period}");
  });

  it("lists names in plain English", () => {
    expect(listOf(["Groceries"])).toBe("Groceries");
    expect(listOf(["Groceries", "Eating out"])).toBe("Groceries and Eating out");
    expect(listOf(["Groceries", "Fuel", "Eating out"])).toBe("Groceries, Fuel and Eating out");
  });
});
