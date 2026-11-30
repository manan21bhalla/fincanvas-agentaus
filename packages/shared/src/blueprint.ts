/**
 * The Space blueprint (step 4.1): everything a new Space starts with, in one checked object.
 *
 * A blueprint comes from a template (4.3), from a sentence the user typed (4.5, written by the AI
 * with `extract`), or is empty (4.6). `applyBlueprint` (4.2) checks it with this schema and creates
 * it all in one database transaction. This file is only the shape and the checks: no database.
 *
 * Keys are snake_case like the tool inputs, because the AI writes blueprints (4.5). Amounts are
 * text ("1500.00") and become whole cents here, so no amount passes through a float. Things are
 * referred to by name (categories, goals), and the cross-checks below make sure every name used
 * exists, so applyBlueprint never meets a dangling reference.
 */
import { z } from "zod";
import { chartRecipeSchema, firstDuplicate, type ChartRecipe } from "./charts/recipe";
import { parseAudToCents } from "./money";

// Limits keep a blueprint small enough to check, show in a preview, and create in one go.
export const BLUEPRINT_LIMITS = {
  incomeCategories: 30,
  expenseCategories: 40,
  boards: 5,
  cardsPerBoard: 12,
  folders: 20,
  subfolders: 10,
  goals: 10,
  tasks: 10,
  automations: 5,
  memories: 10,
} as const;

/** Boards are a 12-column grid (react-grid-layout, 6.5). Rows grow downwards. */
export const GRID_COLUMNS = 12;
export const GRID_MAX_ROWS = 60;

const name = z.string().trim().min(1).max(60);

/** A positive dollar amount as text, "1500" or "1,500.00", turned into whole cents. */
const positiveAmount = z
  .string()
  .trim()
  .transform((text, ctx) => {
    const cents = parseAudToCents(text);
    if (cents === null) {
      ctx.addIssue({ code: "custom", message: `"${text}" isn't a dollar amount like "1500.00"` });
      return z.NEVER;
    }
    if (cents <= 0) {
      ctx.addIssue({ code: "custom", message: "The amount must be more than $0" });
      return z.NEVER;
    }
    return cents;
  });

// --- Boards and cards ---------------------------------------------------------------------

/** Where a card sits on its board, in grid units. */
const position = {
  x: z
    .int()
    .min(0)
    .max(GRID_COLUMNS - 1),
  y: z.int().min(0).max(GRID_MAX_ROWS),
  w: z.int().min(1).max(GRID_COLUMNS),
  h: z.int().min(1).max(12),
};

const chartCard = z.strictObject({
  type: z.literal("chart"),
  ...position,
  recipe: chartRecipeSchema,
});

const numberCard = z.strictObject({
  type: z.literal("number"),
  ...position,
  recipe: chartRecipeSchema,
});

const noteCard = z.strictObject({
  type: z.literal("note"),
  ...position,
  text: z.string().trim().min(1).max(500),
});

const taskListCard = z.strictObject({
  type: z.literal("task_list"),
  ...position,
  title: z.string().trim().min(1).max(80),
});

const goalCard = z.strictObject({
  type: z.literal("goal"),
  ...position,
  /** The name of a goal in this blueprint's `goals`. */
  goal: name,
});

export const blueprintCardSchema = z.discriminatedUnion("type", [
  chartCard,
  numberCard,
  noteCard,
  taskListCard,
  goalCard,
]);
export type BlueprintCard = z.output<typeof blueprintCardSchema>;

const board = z.strictObject({
  name,
  cards: z.array(blueprintCardSchema).max(BLUEPRINT_LIMITS.cardsPerBoard).default([]),
});

// --- Folders, goals, tasks, automations, memory ---------------------------------------------

const folder = z.strictObject({
  name,
  /** One level of subfolders: "Invoices" › "2026". */
  children: z.array(z.strictObject({ name })).max(BLUEPRINT_LIMITS.subfolders).default([]),
});

const goal = z.strictObject({
  /**
   * savings = save up to a target (by a deadline, optionally); budget = spend at most the target
   * each period; sales_target = earn at least the target each period.
   */
  type: z.enum(["savings", "budget", "sales_target"]),
  name,
  target: positiveAmount,
  /** Required for budget and sales_target. */
  period: z.enum(["week", "month", "quarter", "financial_year"]).optional(),
  /**
   * For savings (required, as the database requires a period or a deadline): the deadline, in
   * months from the day the Space is created.
   */
  deadline_in_months: z.int().min(1).max(120).optional(),
  /** Budget: expense categories it covers; sales target: income ones. Leave out for all. */
  categories: z.array(name).max(20).optional(),
  /** Alert at these percentages of the target, e.g. [80, 100]. */
  alerts: z.array(z.int().min(1).max(200)).max(5).default([]),
});

const task = z.strictObject({
  title: z.string().trim().min(1).max(120),
  notes: z.string().trim().min(1).max(500).optional(),
  /** Due this many days after the Space is created. Leave out for no due date. */
  due_in_days: z.int().min(0).max(365).optional(),
});

/**
 * When an automation runs, structured (10.2 turns it into cron; the AI never writes cron). Days
 * of the month stop at 28 so every month has the day.
 */
const schedule = z
  .strictObject({
    frequency: z.enum(["daily", "weekly", "monthly"]),
    day_of_week: z
      .enum(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"])
      .optional(),
    day_of_month: z.int().min(1).max(28).optional(),
    /** 24-hour time in the user's time zone, "09:00". */
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time like "09:00"'),
  })
  .superRefine((s, ctx) => {
    if (s.frequency === "weekly" && !s.day_of_week) {
      ctx.addIssue({ code: "custom", path: ["day_of_week"], message: "Weekly needs day_of_week" });
    }
    if (s.frequency === "monthly" && !s.day_of_month) {
      ctx.addIssue({
        code: "custom",
        path: ["day_of_month"],
        message: "Monthly needs day_of_month",
      });
    }
    if (s.frequency !== "weekly" && s.day_of_week) {
      ctx.addIssue({
        code: "custom",
        path: ["day_of_week"],
        message: "Only weekly takes day_of_week",
      });
    }
    if (s.frequency !== "monthly" && s.day_of_month) {
      ctx.addIssue({
        code: "custom",
        path: ["day_of_month"],
        message: "Only monthly takes day_of_month",
      });
    }
  });

/**
 * A suggested automation. A blueprint never switches one on: automations need the user's yes
 * once (10.5), so these are offered to the user, not created as running jobs.
 */
const automation = z.strictObject({
  name,
  schedule,
  action: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("fixed"),
      /** Jobs that need no AI (10.5). */
      job: z.enum(["remind_overdue_clients", "mark_overdue_invoices", "save_chart_snapshots"]),
    }),
    z.strictObject({
      kind: z.literal("prompt"),
      /** Runs as a normal agent run, as if the user had typed it. */
      prompt: z.string().trim().min(1).max(300),
    }),
  ]),
});

const memory = z.strictObject({
  fact: z.string().trim().min(1).max(200),
  kind: z.enum(["fact", "preference", "rule"]).default("fact"),
});

// --- The blueprint ---------------------------------------------------------------------------

export const spaceBlueprintSchema = z
  .strictObject({
    space: z.strictObject({
      name,
      description: z.string().trim().min(1).max(500).optional(),
      /** The template it came from (4.3), e.g. "small-business". Leave out for a sentence or blank. */
      template: z
        .string()
        .regex(/^[a-z][a-z0-9-]*$/, 'A template name like "small-business"')
        .max(40)
        .optional(),
      business_name: z.string().trim().min(1).max(100).optional(),
      gst_registered: z.boolean().default(false),
    }),
    categories: z
      .strictObject({
        income: z.array(name).max(BLUEPRINT_LIMITS.incomeCategories).default([]),
        expense: z.array(name).max(BLUEPRINT_LIMITS.expenseCategories).default([]),
      })
      .default({ income: [], expense: [] }),
    boards: z.array(board).max(BLUEPRINT_LIMITS.boards).default([]),
    folders: z.array(folder).max(BLUEPRINT_LIMITS.folders).default([]),
    goals: z.array(goal).max(BLUEPRINT_LIMITS.goals).default([]),
    suggested_tasks: z.array(task).max(BLUEPRINT_LIMITS.tasks).default([]),
    suggested_automations: z.array(automation).max(BLUEPRINT_LIMITS.automations).default([]),
    /** The first things the Space remembers, e.g. from the sentence the user typed (4.5). */
    memories: z.array(memory).max(BLUEPRINT_LIMITS.memories).default([]),
    /** "all_my_spaces" links the new Space to every other Space the user has (an Overview). */
    links: z.enum(["none", "all_my_spaces"]).default("none"),
  })
  .superRefine((bp, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    const has = (list: readonly string[], value: string) =>
      list.some((item) => item.trim().toLowerCase() === value.trim().toLowerCase());

    // Names must be unique where the database (or the user) needs them to be.
    for (const kind of ["income", "expense"] as const) {
      const duplicate = firstDuplicate(bp.categories[kind]);
      if (duplicate) issue(["categories", kind], `"${duplicate}" is listed twice`);
    }
    const checkUnique = (path: (string | number)[], names: string[], what: string) => {
      const duplicate = firstDuplicate(names);
      if (duplicate) issue(path, `Two ${what} are called "${duplicate}"`);
    };
    checkUnique(
      ["boards"],
      bp.boards.map((b) => b.name),
      "boards",
    );
    checkUnique(
      ["folders"],
      bp.folders.map((f) => f.name),
      "folders",
    );
    checkUnique(
      ["goals"],
      bp.goals.map((g) => g.name),
      "goals",
    );
    bp.folders.forEach((f, i) =>
      checkUnique(
        ["folders", i, "children"],
        f.children.map((c) => c.name),
        "subfolders",
      ),
    );

    // Every category a chart uses must exist, with the kind the chart measures.
    const checkRecipe = (recipe: ChartRecipe, path: (string | number)[]) => {
      const pool = recipe.measure === "income" ? bp.categories.income : bp.categories.expense;
      for (const category of recipe.categories ?? []) {
        if (!has(pool, category)) {
          const kind = recipe.measure === "income" ? "income" : "expense";
          issue([...path, "categories"], `No ${kind} category called "${category}"`);
        }
      }
      if (recipe.read !== "this_space" && bp.links === "none") {
        issue([...path, "read"], 'Reading linked Spaces needs links "all_my_spaces"');
      }
    };

    const goalNames = bp.goals.map((g) => g.name);
    let cardCount = 0;
    bp.boards.forEach((b, boardIndex) => {
      const cards = b.cards;
      cardCount += cards.length;
      cards.forEach((card, cardIndex) => {
        const path = ["boards", boardIndex, "cards", cardIndex];
        if (card.x + card.w > GRID_COLUMNS) {
          issue([...path, "w"], `The card goes past the ${GRID_COLUMNS}-column grid`);
        }
        if (card.type === "chart" && card.recipe.chart === "number") {
          issue([...path, "recipe", "chart"], 'A single figure goes on a "number" card');
        }
        if (card.type === "number" && card.recipe.chart !== "number") {
          issue([...path, "recipe", "chart"], 'A number card needs chart "number"');
        }
        if (card.type === "chart" || card.type === "number") {
          checkRecipe(card.recipe, [...path, "recipe"]);
        }
        if (card.type === "goal" && !has(goalNames, card.goal)) {
          issue([...path, "goal"], `No goal called "${card.goal}"`);
        }
        // Cards on the same board can't overlap.
        for (let other = 0; other < cardIndex; other++) {
          const o = cards[other]!;
          const overlaps =
            card.x < o.x + o.w &&
            o.x < card.x + card.w &&
            card.y < o.y + o.h &&
            o.y < card.y + card.h;
          if (overlaps) issue(path, `This card overlaps card ${other + 1} on "${b.name}"`);
        }
      });
    });
    if (cardCount > 30) issue(["boards"], "At most 30 cards across all boards");

    bp.goals.forEach((g, i) => {
      const path = ["goals", i];
      if (g.type !== "savings" && !g.period) {
        issue([...path, "period"], `A ${g.type.replace("_", " ")} needs a period`);
      }
      if (g.type === "savings" && g.period) {
        issue([...path, "period"], "A savings goal has a deadline, not a period");
      }
      if (g.type === "savings" && g.deadline_in_months === undefined) {
        issue([...path, "deadline_in_months"], "A savings goal needs a deadline (in months)");
      }
      if (g.type !== "savings" && g.deadline_in_months !== undefined) {
        issue([...path, "deadline_in_months"], "Only a savings goal has a deadline");
      }
      if (g.type === "savings" && g.categories?.length) {
        issue([...path, "categories"], "A savings goal doesn't use categories");
      }
      const pool = g.type === "sales_target" ? bp.categories.income : bp.categories.expense;
      for (const category of g.categories ?? []) {
        if (g.type !== "savings" && !has(pool, category)) {
          const kind = g.type === "sales_target" ? "income" : "expense";
          issue([...path, "categories"], `No ${kind} category called "${category}"`);
        }
      }
      if (firstDuplicate(g.alerts.map(String))) {
        issue([...path, "alerts"], "An alert percentage is listed twice");
      }
    });
  });

/** A blueprint as written by a template or the AI (defaults may be left out, amounts as text). */
export type SpaceBlueprintInput = z.input<typeof spaceBlueprintSchema>;
/** A checked blueprint: defaults filled in, amounts in whole cents. What applyBlueprint takes. */
export type SpaceBlueprint = z.output<typeof spaceBlueprintSchema>;

/** The empty blueprint, for "start from blank" (4.6): a name and nothing else. */
export function blankBlueprint(spaceName: string): SpaceBlueprintInput {
  return { space: { name: spaceName } };
}
