import { describe, expect, it } from "vitest";
import { chartRecipeSchema, type ChartRecipeInput } from "../../src/charts/recipe";

const incomeByMonth: ChartRecipeInput = {
  title: "Income by month",
  measure: "income",
  range: "last_6_months",
  group_by: "month",
  chart: "line",
};

/** The messages a recipe fails with (empty when it passes). */
function problems(recipe: unknown): string[] {
  const result = chartRecipeSchema.safeParse(recipe);
  return result.success ? [] : result.error.issues.map((i) => i.message);
}

describe("chartRecipeSchema", () => {
  it("accepts a line chart and fills in the defaults", () => {
    expect(chartRecipeSchema.parse(incomeByMonth)).toEqual({
      ...incomeByMonth,
      compare_previous: false,
      read: "this_space",
    });
  });

  it("accepts the other chart types used by templates", () => {
    const valid: ChartRecipeInput[] = [
      {
        title: "This month",
        measure: "income",
        range: "this_month",
        chart: "number",
        compare_previous: true,
      },
      {
        title: "Spending by category",
        measure: "spending",
        range: "this_month",
        group_by: "category",
        chart: "donut",
      },
      {
        title: "Top clients",
        measure: "income",
        range: "this_financial_year",
        group_by: "contact",
        chart: "bar",
      },
      {
        title: "Daily takings",
        measure: "income",
        range: "this_month",
        group_by: "day",
        chart: "bar",
      },
      {
        title: "Food",
        measure: "spending",
        range: "last_month",
        chart: "number",
        categories: ["Groceries", "Eating out"],
      },
      {
        title: "Where it came from",
        measure: "income",
        range: "this_year",
        group_by: "space",
        chart: "donut",
        read: "linked_spaces",
      },
    ];
    for (const recipe of valid) expect(problems(recipe), recipe.title).toEqual([]);
  });

  it("matches the chart type to the grouping", () => {
    expect(problems({ ...incomeByMonth, chart: "number" })).toEqual([
      "A number card shows one total: leave group_by out",
    ]);
    expect(problems({ ...incomeByMonth, group_by: "category" })).toEqual([
      "A line chart runs along time: group_by must be day, week or month",
    ]);
    expect(problems({ ...incomeByMonth, chart: "donut" })).toEqual([
      "A donut splits a total: group_by must be category, contact or space",
    ]);
    expect(problems({ ...incomeByMonth, chart: "bar", group_by: undefined })).toEqual([
      "A bar chart needs group_by",
    ]);
  });

  it("keeps day-by-day charts short", () => {
    expect(problems({ ...incomeByMonth, group_by: "day" })).toEqual([
      "Day by day only works for a week or a month; use week or month",
    ]);
  });

  it("only groups by Space when it reads linked Spaces", () => {
    expect(problems({ ...incomeByMonth, chart: "donut", group_by: "space" })).toEqual([
      'group_by "space" needs read "linked_spaces" or "this_and_linked"',
    ]);
  });

  it("rejects mixes that can't be drawn or don't make sense", () => {
    expect(problems({ ...incomeByMonth, measure: "net", categories: ["Catering"] })).toEqual([
      "Net is all income minus all spending: leave categories out",
    ]);
    expect(
      problems({ ...incomeByMonth, chart: "donut", group_by: "category", compare_previous: true }),
    ).toEqual(["A donut can't show a comparison; use a bar chart"]);
    expect(problems({ ...incomeByMonth, categories: ["Catering", "catering "] })).toEqual([
      '"catering" is listed twice',
    ]);
  });

  it("only takes relative ranges, never dates, and nothing it doesn't know", () => {
    expect(problems({ ...incomeByMonth, range: "2026-11-01" })).toHaveLength(1);
    expect(problems({ ...incomeByMonth, sql: "SELECT 1" })).toHaveLength(1);
    expect(problems({ ...incomeByMonth, measure: "profit" })).toHaveLength(1);
  });
});
