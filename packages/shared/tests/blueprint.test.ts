import { describe, expect, it } from "vitest";
import { blankBlueprint, spaceBlueprintSchema, type SpaceBlueprintInput } from "../src/blueprint";

/** A full, realistic blueprint: what a "Small Business" template for Maya could look like. */
const catering: SpaceBlueprintInput = {
  space: {
    name: "Maya's Kitchen",
    description: "My catering business: corporate lunches, events and a Saturday market stall.",
    template: "small-business",
    business_name: "Maya's Kitchen",
    gst_registered: true,
  },
  categories: {
    income: ["Catering", "Market stall"],
    expense: ["Ingredients", "Kitchen hire", "Packaging", "Fuel", "Fees"],
  },
  boards: [
    {
      name: "Overview",
      cards: [
        {
          type: "number",
          x: 0,
          y: 0,
          w: 4,
          h: 2,
          recipe: {
            title: "Income this month",
            measure: "income",
            range: "this_month",
            chart: "number",
            compare_previous: true,
          },
        },
        {
          type: "number",
          x: 4,
          y: 0,
          w: 4,
          h: 2,
          recipe: {
            title: "Spending this month",
            measure: "spending",
            range: "this_month",
            chart: "number",
            compare_previous: true,
          },
        },
        { type: "goal", x: 8, y: 0, w: 4, h: 2, goal: "Monthly sales" },
        {
          type: "chart",
          x: 0,
          y: 2,
          w: 8,
          h: 4,
          recipe: {
            title: "Income by month",
            measure: "income",
            range: "last_6_months",
            group_by: "month",
            chart: "line",
          },
        },
        {
          type: "chart",
          x: 8,
          y: 2,
          w: 4,
          h: 4,
          recipe: {
            title: "Spending by category",
            measure: "spending",
            range: "this_month",
            group_by: "category",
            chart: "donut",
          },
        },
        { type: "task_list", x: 0, y: 6, w: 6, h: 3, title: "To do" },
        {
          type: "note",
          x: 6,
          y: 6,
          w: 6,
          h: 3,
          text: "Market stall every Saturday at the Old Bus Depot.",
        },
      ],
    },
    {
      name: "Costs",
      cards: [
        {
          type: "chart",
          x: 0,
          y: 0,
          w: 12,
          h: 4,
          recipe: {
            title: "Ingredients and packaging",
            measure: "spending",
            range: "last_3_months",
            group_by: "week",
            chart: "bar",
            categories: ["Ingredients", "Packaging"],
          },
        },
      ],
    },
  ],
  folders: [{ name: "Invoices", children: [{ name: "2026" }] }, { name: "Receipts" }],
  goals: [
    {
      type: "sales_target",
      name: "Monthly sales",
      target: "12,000.00",
      period: "month",
      categories: ["Catering", "Market stall"],
      alerts: [50, 100],
    },
    {
      type: "budget",
      name: "Ingredients budget",
      target: "2500",
      period: "month",
      categories: ["Ingredients"],
      alerts: [80, 100],
    },
  ],
  suggested_tasks: [{ title: "Add your ABN and business address", due_in_days: 0 }],
  suggested_automations: [
    {
      name: "Chase overdue invoices",
      schedule: { frequency: "weekly", day_of_week: "monday", time: "09:00" },
      action: { kind: "fixed", job: "remind_overdue_clients" },
    },
    {
      name: "Month in review",
      schedule: { frequency: "monthly", day_of_month: 1, time: "08:00" },
      action: { kind: "prompt", prompt: "How did last month compare with the month before?" },
    },
  ],
  memories: [{ fact: "Clients usually pay within 14 days", kind: "fact" }],
};

/** The messages a blueprint fails with (empty when it passes), each with where it is. */
function problems(blueprint: unknown): string[] {
  const result = spaceBlueprintSchema.safeParse(blueprint);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
}

/** A copy of the catering blueprint with one change. */
function withChange(change: (bp: SpaceBlueprintInput) => void): SpaceBlueprintInput {
  const copy = structuredClone(catering);
  change(copy);
  return copy;
}

describe("spaceBlueprintSchema", () => {
  it("accepts a full blueprint and turns amounts into whole cents", () => {
    const bp = spaceBlueprintSchema.parse(catering);
    expect(bp.goals.map((g) => g.target)).toEqual([1_200_000, 250_000]);
    expect(bp.boards[0]!.cards).toHaveLength(7);
    expect(bp.links).toBe("none");
    // Defaults inside recipes are filled in too.
    const chart = bp.boards[0]!.cards[3]!;
    expect(chart.type === "chart" && chart.recipe.read).toBe("this_space");
  });

  it("accepts a blank Space: just a name", () => {
    expect(spaceBlueprintSchema.parse(blankBlueprint("Holiday fund"))).toEqual({
      space: { name: "Holiday fund", gst_registered: false },
      categories: { income: [], expense: [] },
      boards: [],
      folders: [],
      goals: [],
      suggested_tasks: [],
      suggested_automations: [],
      memories: [],
      links: "none",
    });
  });

  it("accepts an Overview that reads every other Space", () => {
    const overview: SpaceBlueprintInput = {
      space: { name: "Overview", template: "overview" },
      links: "all_my_spaces",
      boards: [
        {
          name: "Everything",
          cards: [
            {
              type: "chart",
              x: 0,
              y: 0,
              w: 6,
              h: 4,
              recipe: {
                title: "Income by source",
                measure: "income",
                range: "this_year",
                group_by: "space",
                chart: "donut",
                read: "linked_spaces",
              },
            },
          ],
        },
      ],
    };
    expect(problems(overview)).toEqual([]);
    // The same chart without the links can't read anything.
    expect(problems({ ...overview, links: "none" })).toEqual([
      'boards.0.cards.0.recipe.read: Reading linked Spaces needs links "all_my_spaces"',
    ]);
  });

  describe("every name used must exist", () => {
    it("chart categories, with the kind the chart measures", () => {
      expect(
        problems(
          withChange((bp) => {
            const card = bp.boards![1]!.cards![0]!;
            if (card.type === "chart") card.recipe.categories = ["Ingredients", "Catering"];
          }),
        ),
      ).toEqual(['boards.1.cards.0.recipe.categories: No expense category called "Catering"']);
    });

    it("goal categories, and the goal a card shows", () => {
      expect(
        problems(
          withChange((bp) => {
            bp.goals![0]!.categories = ["Catering", "Tips"];
            const card = bp.boards![0]!.cards![2]!;
            if (card.type === "goal") card.goal = "Yearly sales";
          }),
        ),
      ).toEqual([
        'boards.0.cards.2.goal: No goal called "Yearly sales"',
        'goals.0.categories: No income category called "Tips"',
      ]);
    });

    it("matches names without caring about capitals", () => {
      expect(
        problems(
          withChange((bp) => {
            bp.goals![1]!.categories = ["ingredients"];
          }),
        ),
      ).toEqual([]);
    });
  });

  it("rejects duplicate names", () => {
    expect(
      problems(
        withChange((bp) => {
          bp.categories!.expense!.push("fuel");
          bp.boards![1]!.name = "overview";
          bp.folders![0]!.children!.push({ name: "2026" });
        }),
      ),
    ).toEqual([
      'categories.expense: "fuel" is listed twice',
      'boards: Two boards are called "overview"',
      'folders.0.children: Two subfolders are called "2026"',
    ]);
  });

  it("keeps cards inside the grid and apart from each other", () => {
    expect(
      problems(
        withChange((bp) => {
          const cards = bp.boards![0]!.cards!;
          cards[1]!.x = 9; // 9 + 4 > 12, and now on top of the goal card
        }),
      ),
    ).toEqual([
      "boards.0.cards.1.w: The card goes past the 12-column grid",
      'boards.0.cards.2: This card overlaps card 2 on "Overview"',
    ]);
  });

  it("puts single figures on number cards and charts on chart cards", () => {
    expect(
      problems(
        withChange((bp) => {
          const cards = bp.boards![0]!.cards!;
          cards[0] = { ...cards[0]!, type: "chart" } as never;
        }),
      ),
    ).toEqual(['boards.0.cards.0.recipe.chart: A single figure goes on a "number" card']);
  });

  it("checks goals make sense", () => {
    expect(
      problems(
        withChange((bp) => {
          bp.goals = [
            { type: "budget", name: "No period", target: "100" },
            { type: "savings", name: "Laptop", target: "1500", period: "month" },
            {
              type: "sales_target",
              name: "Bad deadline",
              target: "5000",
              period: "month",
              deadline_in_months: 6,
            },
            { type: "savings", name: "Zero", target: "0.00" },
            { type: "savings", name: "Words", target: "lots" },
          ];
          bp.boards = [];
        }),
      ),
    ).toEqual([
      "goals.3.target: The amount must be more than $0",
      'goals.4.target: "lots" isn\'t a dollar amount like "1500.00"',
    ]);
    // The cross-checks run once every field is valid.
    expect(
      problems(
        withChange((bp) => {
          bp.goals = [
            { type: "budget", name: "No period", target: "100" },
            { type: "savings", name: "Laptop", target: "1500", period: "month" },
            {
              type: "sales_target",
              name: "Bad deadline",
              target: "5000",
              period: "month",
              deadline_in_months: 6,
            },
          ];
          bp.boards = [];
        }),
      ),
    ).toEqual([
      "goals.0.period: A budget needs a period",
      "goals.1.period: A savings goal has a deadline, not a period",
      "goals.1.deadline_in_months: A savings goal needs a deadline (in months)",
      "goals.2.deadline_in_months: Only a savings goal has a deadline",
    ]);
  });

  it("checks automation schedules, and never takes cron", () => {
    expect(
      problems(
        withChange((bp) => {
          bp.suggested_automations = [
            {
              name: "No day",
              schedule: { frequency: "weekly", time: "09:00" },
              action: { kind: "fixed", job: "mark_overdue_invoices" },
            },
            {
              name: "Bad time",
              schedule: { frequency: "daily", time: "9am" },
              action: { kind: "fixed", job: "save_chart_snapshots" },
            },
          ];
        }),
      ),
    ).toEqual([
      "suggested_automations.0.schedule.day_of_week: Weekly needs day_of_week",
      'suggested_automations.1.schedule.time: Time like "09:00"',
    ]);
    expect(
      problems(
        withChange((bp) => {
          bp.suggested_automations = [
            {
              name: "Cron",
              schedule: { frequency: "daily", time: "09:00", cron: "0 9 * * *" } as never,
              action: { kind: "fixed", job: "save_chart_snapshots" },
            },
          ];
        }),
      ),
    ).toHaveLength(1);
  });

  it("enforces the size limits", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `Category ${i}`);
    expect(problems(withChange((bp) => void (bp.categories!.expense = many(41))))).toHaveLength(1);
    const board = { name: "B", cards: [] };
    expect(
      problems(
        withChange(
          (bp) =>
            void (bp.boards = Array.from({ length: 6 }, (_, i) => ({ ...board, name: `B${i}` }))),
        ),
      ),
    ).toHaveLength(1);
  });

  it("rejects anything it doesn't know", () => {
    expect(problems({ ...catering, sql: "DROP TABLE entries" })).toEqual([
      ': Unrecognized key: "sql"',
    ]);
  });
});
