import { describe, expect, it } from "vitest";
import { spaceBlueprintSchema } from "../src/blueprint";
import { blueprintChecklist, customiseBlueprint } from "../src/customise";
import { findTemplate, TEMPLATES } from "../src/templates";

const shop = () => findTemplate("small-business")!.build({ name: "Sam's Café", target: "12000" });
const budget = () => findTemplate("personal-budget")!.build({ name: "Me", target: "2500" });

describe("blueprintChecklist", () => {
  it("lists everything a template would create, grouped, with plain labels", () => {
    const items = blueprintChecklist(shop());
    const byGroup = (group: string) => items.filter((i) => i.group === group).map((i) => i.label);
    expect(byGroup("income")).toEqual(["Sales"]);
    expect(byGroup("expense")).toEqual(["Stock", "Supplies", "Rent", "Wages", "Fees"]);
    expect(byGroup("cards")).toEqual([
      "Income this month",
      "Spending this month",
      "Profit by month",
      "Progress: Monthly sales",
    ]);
    expect(items.find((i) => i.group === "goals")).toMatchObject({
      label: "Monthly sales",
      detail: "Earn $12,000.00 a month",
    });
    expect(byGroup("folders")).toEqual(["Invoices", "Receipts"]);
    expect(byGroup("tasks")).toEqual(["Add your ABN and business address"]);
  });

  it("gives every item a unique id, for every template", () => {
    for (const template of TEMPLATES) {
      const ids = blueprintChecklist(template.build({ name: "X", target: "100" })).map((i) => i.id);
      expect(new Set(ids).size, template.slug).toBe(ids.length);
    }
  });

  it("keeps ids stable when the template is rebuilt with a goal", () => {
    const without = blueprintChecklist(findTemplate("personal-budget")!.build({ name: "Me" }));
    const withGoal = blueprintChecklist(budget());
    for (const item of without.filter((i) => i.group !== "tasks")) {
      expect(withGoal.map((i) => i.id)).toContain(item.id);
    }
  });
});

describe("customiseBlueprint", () => {
  const idOf = (bp: ReturnType<typeof shop>, label: string) =>
    blueprintChecklist(bp).find((i) => i.label === label)!.id;

  it("with nothing changed, gives the template as it was", () => {
    const { blueprint, notes } = customiseBlueprint(shop(), { removed: [] });
    expect(spaceBlueprintSchema.parse(blueprint)).toEqual(spaceBlueprintSchema.parse(shop()));
    expect(notes).toEqual([]);
  });

  it("leaves out what's unticked and adds the user's own categories", () => {
    const bp = shop();
    const { blueprint } = customiseBlueprint(bp, {
      removed: [
        idOf(bp, "Stock"),
        idOf(bp, "Wages"),
        idOf(bp, "Receipts"),
        idOf(bp, "Profit by month"),
      ],
      addExpense: ["Coffee beans", "  ", "stock", "Milk"],
      addIncome: ["Catering"],
    });
    const checked = spaceBlueprintSchema.parse(blueprint);
    expect(checked.categories).toEqual({
      income: ["Sales", "Catering"],
      // "stock" was unticked, so adding it back is the user's choice and is kept.
      expense: ["Supplies", "Rent", "Fees", "Coffee beans", "stock", "Milk"],
    });
    expect(checked.folders.map((f) => f.name)).toEqual(["Invoices"]);
    expect(checked.boards[0]!.cards.map((c) => c.type)).toEqual(["number", "number", "goal"]);
  });

  it("removes a goal's card with the goal", () => {
    const bp = shop();
    const { blueprint } = customiseBlueprint(bp, { removed: [idOf(bp, "Monthly sales")] });
    const checked = spaceBlueprintSchema.parse(blueprint);
    expect(checked.goals).toEqual([]);
    expect(checked.boards[0]!.cards.some((c) => c.type === "goal")).toBe(false);
  });

  it("tidies charts and goals that used an unticked category, and says so", () => {
    const bp = findTemplate("small-business")!.build({ name: "Shop", target: "500" });
    // A chart on two categories, and a goal on one of them.
    bp.boards![0]!.cards!.push({
      type: "chart",
      x: 0,
      y: 8,
      w: 12,
      h: 4,
      recipe: {
        title: "Stock and supplies",
        measure: "spending",
        range: "this_month",
        group_by: "category",
        chart: "bar",
        categories: ["Stock", "Supplies"],
      },
    });
    bp.goals!.push({
      type: "budget",
      name: "Stock budget",
      target: "900",
      period: "month",
      categories: ["Stock"],
    });

    const { blueprint, notes } = customiseBlueprint(bp, { removed: [idOf(bp, "Stock")] });
    const checked = spaceBlueprintSchema.parse(blueprint);
    // The chart keeps its other category; the goal on Stock alone goes.
    const chart = checked.boards[0]!.cards.find(
      (c) => c.type === "chart" && c.recipe.title === "Stock and supplies",
    );
    expect(chart?.type === "chart" && chart.recipe.categories).toEqual(["Supplies"]);
    expect(checked.goals.map((g) => g.name)).toEqual(["Monthly sales"]);
    expect(notes).toEqual([
      'The goal "Stock budget" was left out: it only covered categories you removed.',
    ]);

    // Unticking Supplies too leaves the chart with nothing to show.
    const both = customiseBlueprint(bp, { removed: [idOf(bp, "Stock"), idOf(bp, "Supplies")] });
    expect(spaceBlueprintSchema.safeParse(both.blueprint).success).toBe(true);
    expect(both.notes).toContain(
      'The card "Stock and supplies" was left out: it only showed categories you removed.',
    );
  });

  it("always gives a blueprint that passes the checks, whatever is unticked", () => {
    for (const template of TEMPLATES) {
      const bp = template.build({ name: "X", ...(template.target ? { target: "100" } : {}) });
      const all = blueprintChecklist(bp).map((i) => i.id);
      // Untick each item alone, then everything.
      for (const removed of [...all.map((id) => [id]), all]) {
        const result = spaceBlueprintSchema.safeParse(
          customiseBlueprint(bp, { removed }).blueprint,
        );
        expect(
          result.success ? [] : result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
          `${template.slug} without ${removed.join(", ")}`,
        ).toEqual([]);
      }
    }
  });
});
