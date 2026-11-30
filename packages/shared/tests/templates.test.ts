import { describe, expect, it } from "vitest";
import { spaceBlueprintSchema } from "../src/blueprint";
import { findTemplate, TEMPLATE_SLUGS, TEMPLATES } from "../src/templates";

/** Every way the picker can fill in a template. */
function variants(slug: string) {
  const t = findTemplate(slug)!;
  return [
    { name: t.defaultName },
    { name: "Something else" },
    ...(t.target ? [{ name: t.defaultName, target: t.target.example }] : []),
    ...(t.asksGst ? [{ name: t.defaultName, gstRegistered: true }] : []),
  ];
}

describe("templates", () => {
  it("has all 10, once each, matching the slugs the demo data uses", () => {
    expect(TEMPLATES.map((t) => t.slug)).toEqual([...TEMPLATE_SLUGS]);
    expect(TEMPLATE_SLUGS).toHaveLength(10);
    for (const slug of [
      "job-gig",
      "freelancer",
      "savings-goal",
      "small-business",
      "personal-budget",
      "overview",
    ]) {
      expect(findTemplate(slug), slug).toBeDefined();
    }
    expect(findTemplate("nope")).toBeUndefined();
  });

  for (const template of TEMPLATES) {
    describe(template.title, () => {
      it("passes the blueprint checks, however the picker fills it in", () => {
        for (const options of variants(template.slug)) {
          const result = spaceBlueprintSchema.safeParse(template.build(options));
          expect(
            result.success
              ? []
              : result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
            JSON.stringify(options),
          ).toEqual([]);
        }
      });

      it("uses the name given and records which template it came from", () => {
        const bp = spaceBlueprintSchema.parse(template.build({ name: "Mine" }));
        expect(bp.space.name).toBe("Mine");
        expect(bp.space.template).toBe(template.slug);
      });

      it("stays lean: a starting point the user adds to", () => {
        const bp = spaceBlueprintSchema.parse(template.build({ name: "Mine" }));
        const categories = bp.categories.income.length + bp.categories.expense.length;
        const cards = bp.boards.reduce((n, b) => n + b.cards.length, 0);
        expect(categories).toBeLessThanOrEqual(7);
        expect(bp.boards.length).toBeLessThanOrEqual(1);
        expect(cards).toBeLessThanOrEqual(5);
      });

      it("never switches automations on", () => {
        // Suggestions only: the blueprint has nowhere to switch one on, and these stay so.
        const bp = spaceBlueprintSchema.parse(template.build({ name: "Mine" }));
        expect(bp.suggested_automations.length).toBeLessThanOrEqual(1);
      });
    });
  }

  it("adds a goal only when the user gives an amount; otherwise a task to set one", () => {
    const budget = findTemplate("personal-budget")!;
    const withTarget = spaceBlueprintSchema.parse(budget.build({ name: "P", target: "2,500" }));
    expect(withTarget.goals).toMatchObject([{ type: "budget", target: 250_000, period: "month" }]);
    expect(withTarget.boards[0]!.cards.some((c) => c.type === "goal")).toBe(true);

    const without = spaceBlueprintSchema.parse(budget.build({ name: "P" }));
    expect(without.goals).toEqual([]);
    expect(without.boards[0]!.cards.some((c) => c.type === "goal")).toBe(false);
    expect(without.suggested_tasks.map((t) => t.title)).toContain("Set a monthly spending budget");
  });

  it("gives a savings goal a deadline: 12 months unless the user picks another", () => {
    const savings = findTemplate("savings-goal")!;
    const plain = spaceBlueprintSchema.parse(savings.build({ name: "Laptop", target: "1500" }));
    expect(plain.goals[0]).toMatchObject({ type: "savings", deadline_in_months: 12 });
    const soon = spaceBlueprintSchema.parse(
      savings.build({ name: "Laptop", target: "1500", deadlineInMonths: 3 }),
    );
    expect(soon.goals[0]!.deadline_in_months).toBe(3);
  });

  it("asks about GST only for businesses, and defaults to not registered", () => {
    expect(TEMPLATES.filter((t) => t.asksGst).map((t) => t.slug)).toEqual([
      "freelancer",
      "small-business",
    ]);
    const shop = findTemplate("small-business")!;
    expect(spaceBlueprintSchema.parse(shop.build({ name: "Shop" })).space.gst_registered).toBe(
      false,
    );
    expect(
      spaceBlueprintSchema.parse(shop.build({ name: "Shop", gstRegistered: true })).space
        .gst_registered,
    ).toBe(true);
  });

  it("makes the Overview read every other Space", () => {
    const bp = spaceBlueprintSchema.parse(findTemplate("overview")!.build({ name: "All" }));
    expect(bp.links).toBe("all_my_spaces");
    expect(bp.categories).toEqual({ income: [], expense: [] });
  });

  it("rejects a bad amount from the picker with a clear message", () => {
    const result = spaceBlueprintSchema.safeParse(
      findTemplate("savings-goal")!.build({ name: "Laptop", target: "a lot" }),
    );
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.message)).toEqual([
      '"a lot" isn\'t a dollar amount like "1500.00"',
    ]);
  });
});
