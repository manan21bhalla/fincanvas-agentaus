/**
 * The chart recipe (step 6.1, written with 4.1 because blueprints contain charts).
 *
 * A recipe says WHAT a chart shows, never the numbers: our code turns it into a safe SQL query
 * (6.2), works out every figure, and draws it (6.7). The AI only ever picks from these options, so
 * it never writes SQL and never does the maths. Ranges are relative ("this month"), never fixed
 * dates, so a chart keeps itself up to date: next month "this month" means next month.
 *
 * Keys are snake_case like the tool inputs, because the AI writes recipes too (4.5, 6.4).
 */
import { z } from "zod";

/** What a chart adds up. "net" is income minus spending, worked out by our code. */
export const chartMeasureSchema = z
  .enum(["income", "spending", "net"])
  .describe("income = money earned, spending = money spent, net = income minus spending");
export type ChartMeasure = z.infer<typeof chartMeasureSchema>;

/**
 * The period a chart covers, relative to today in the user's time zone. Weeks start on Monday;
 * quarters are calendar quarters; the financial year runs 1 July to 30 June.
 */
export const chartRangeSchema = z.enum([
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "last_3_months",
  "last_6_months",
  "last_12_months",
  "this_quarter",
  "last_quarter",
  "this_financial_year",
  "last_financial_year",
  "this_year",
]);
export type ChartRange = z.infer<typeof chartRangeSchema>;

/** Ranges short enough to show day by day (at most a month or so of points). */
export const DAILY_RANGES: readonly ChartRange[] = [
  "this_week",
  "last_week",
  "this_month",
  "last_month",
];

/** Splits the total into one point, bar or slice per group. "space" needs linked Spaces. */
export const chartGroupBySchema = z.enum(["day", "week", "month", "category", "contact", "space"]);
export type ChartGroupBy = z.infer<typeof chartGroupBySchema>;

/** Groupings that run along time, for line charts. */
export const TIME_GROUPINGS: readonly ChartGroupBy[] = ["day", "week", "month"];

/** How it's drawn. "number" is a single figure on a number card ("$4,200 this month, up 9%"). */
export const chartTypeSchema = z.enum(["line", "bar", "donut", "number"]);
export type ChartType = z.infer<typeof chartTypeSchema>;

/**
 * Which Spaces a chart reads. A linked read is checked by our code against the Space's links
 * every time the chart runs (4.7), so a removed link stops the chart reading that Space.
 */
export const chartReadSchema = z
  .enum(["this_space", "linked_spaces", "this_and_linked"])
  .describe("this_space unless the chart combines Spaces, as an Overview's charts do");

const nameSchema = z.string().trim().min(1).max(60);

export const chartRecipeSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(80),
    measure: chartMeasureSchema,
    range: chartRangeSchema,
    group_by: chartGroupBySchema.optional(),
    chart: chartTypeSchema,
    /** Also show the period before, the same length ("vs last month"). */
    compare_previous: z.boolean().default(false),
    read: chartReadSchema.default("this_space"),
    /** Only these categories (by name; checked against the Space's categories when it runs). */
    categories: z.array(nameSchema).max(20).optional(),
    /** Only these clients, suppliers or employers (by name). */
    contacts: z.array(nameSchema).max(20).optional(),
  })
  .superRefine((recipe, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    const by = recipe.group_by;

    if (recipe.chart === "number" && by) {
      issue("group_by", "A number card shows one total: leave group_by out");
    }
    if (recipe.chart === "line" && (!by || !TIME_GROUPINGS.includes(by))) {
      issue("group_by", "A line chart runs along time: group_by must be day, week or month");
    }
    if (recipe.chart === "donut" && (!by || TIME_GROUPINGS.includes(by))) {
      issue("group_by", "A donut splits a total: group_by must be category, contact or space");
    }
    if (recipe.chart === "bar" && !by) {
      issue("group_by", "A bar chart needs group_by");
    }
    if (by === "day" && !DAILY_RANGES.includes(recipe.range)) {
      issue("group_by", "Day by day only works for a week or a month; use week or month");
    }
    if (by === "space" && recipe.read === "this_space") {
      issue("group_by", 'group_by "space" needs read "linked_spaces" or "this_and_linked"');
    }
    if (recipe.measure === "net" && recipe.categories?.length) {
      issue("categories", "Net is all income minus all spending: leave categories out");
    }
    if (recipe.chart === "donut" && recipe.compare_previous) {
      issue("compare_previous", "A donut can't show a comparison; use a bar chart");
    }
    for (const [key, names] of [
      ["categories", recipe.categories],
      ["contacts", recipe.contacts],
    ] as const) {
      const duplicate = firstDuplicate(names ?? []);
      if (duplicate) issue(key, `"${duplicate}" is listed twice`);
    }
  });

/** A recipe as written (defaults may be left out). */
export type ChartRecipeInput = z.input<typeof chartRecipeSchema>;
/** A checked recipe, defaults filled in: what's saved in chart_recipes.spec. */
export type ChartRecipe = z.output<typeof chartRecipeSchema>;

/** The first name that appears twice, ignoring case and spaces at the ends. */
export function firstDuplicate(names: readonly string[]): string | undefined {
  const seen = new Set<string>();
  for (const name of names) {
    const key = name.trim().toLowerCase();
    if (seen.has(key)) return name;
    seen.add(key);
  }
  return undefined;
}
