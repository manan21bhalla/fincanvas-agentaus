/**
 * The 10 Space templates (step 4.3): ready-made blueprints, kept lean on purpose. A template is a
 * starting point, never a cage: the picker (4.4) lets the user untick anything and add their own
 * before the Space is made, and everything can be changed afterwards by chat or on the canvas.
 * Adding is easy and removing is a chore, so each template has only the common categories and
 * two or three cards.
 *
 * Pure data, so the browser can show previews without asking the server. The server builds from
 * the same functions, and checks the result like any other blueprint.
 */
import type { SpaceBlueprintInput } from "./blueprint";
import type { ChartRecipeInput } from "./charts/recipe";

export const TEMPLATE_SLUGS = [
  "job-gig",
  "personal-budget",
  "savings-goal",
  "freelancer",
  "small-business",
  "rental-property",
  "event-budget",
  "shared-house",
  "tax-time",
  "overview",
] as const;
export type TemplateSlug = (typeof TEMPLATE_SLUGS)[number];

/** What the picker asks before making a Space from a template. Only the name is required. */
export interface TemplateOptions {
  /** The new Space's name. */
  name: string;
  /** The goal's amount as text ("500"), for templates with `target`. Left out: no goal, a task. */
  target?: string;
  /** For templates that ask: is the business registered for GST? */
  gstRegistered?: boolean;
  /** For the savings template: by when, in months from now. Defaults to 12. */
  deadlineInMonths?: number;
}

export interface SpaceTemplate {
  slug: TemplateSlug;
  /** What the picker shows: "Small Business". */
  title: string;
  /** One line under the title. */
  description: string;
  /** Suggested name for the new Space; the user can change it. */
  defaultName: string;
  /** Present when the template has a goal that needs an amount: what the picker asks. */
  target?: { question: string; example: string };
  /** True when the picker should ask "Registered for GST?". */
  asksGst: boolean;
  build(options: TemplateOptions): SpaceBlueprintInput;
}

// --- Small helpers so each template reads like a description -------------------------------

type Card = NonNullable<NonNullable<SpaceBlueprintInput["boards"]>[number]["cards"]>[number];

const number = (x: number, y: number, recipe: Omit<ChartRecipeInput, "chart">): Card => ({
  type: "number",
  x,
  y,
  w: 6,
  h: 2,
  recipe: { ...recipe, chart: "number" },
});

const chart = (x: number, y: number, w: number, recipe: ChartRecipeInput): Card => ({
  type: "chart",
  x,
  y,
  w,
  h: 4,
  recipe,
});

const goalCard = (x: number, y: number, goal: string): Card => ({
  type: "goal",
  x,
  y,
  w: 6,
  h: 2,
  goal,
});

/** A goal when the user gave an amount; otherwise a task to set one later. */
function goalOrTask(
  target: string | undefined,
  goal: NonNullable<SpaceBlueprintInput["goals"]>[number],
  task: string,
): Pick<SpaceBlueprintInput, "goals" | "suggested_tasks"> {
  return target ? { goals: [{ ...goal, target }] } : { suggested_tasks: [{ title: task }] };
}

// --- The templates -----------------------------------------------------------------------------

export const TEMPLATES: readonly SpaceTemplate[] = [
  {
    slug: "job-gig",
    title: "Job or Gig",
    description: "Track pay from a job, shifts or gig work, and the costs of doing it.",
    defaultName: "My job",
    asksGst: false,
    build: ({ name }) => ({
      space: { name, template: "job-gig" },
      categories: { income: ["Pay", "Tips"], expense: ["Work expenses"] },
      boards: [
        {
          name: "Overview",
          cards: [
            number(0, 0, {
              title: "Pay this month",
              measure: "income",
              range: "this_month",
              compare_previous: true,
            }),
            chart(0, 2, 12, {
              title: "Pay by week",
              measure: "income",
              range: "last_3_months",
              group_by: "week",
              chart: "bar",
            }),
          ],
        },
      ],
      suggested_tasks: [{ title: "Add your last payslip", due_in_days: 0 }],
    }),
  },
  {
    slug: "personal-budget",
    title: "Personal Budget",
    description: "Everyday money: pay in, rent, bills, groceries and the rest out.",
    defaultName: "Personal",
    target: { question: "Monthly spending budget (optional)", example: "2500" },
    asksGst: false,
    build: ({ name, target }) => ({
      space: { name, template: "personal-budget" },
      categories: {
        income: ["Pay"],
        expense: ["Rent", "Groceries", "Bills", "Transport", "Eating out"],
      },
      boards: [
        {
          name: "Overview",
          cards: [
            number(0, 0, {
              title: "Spending this month",
              measure: "spending",
              range: "this_month",
              compare_previous: true,
            }),
            ...(target ? [goalCard(6, 0, "Monthly budget")] : []),
            chart(0, 2, 12, {
              title: "Spending by category",
              measure: "spending",
              range: "this_month",
              group_by: "category",
              chart: "donut",
            }),
          ],
        },
      ],
      ...goalOrTask(
        target,
        { type: "budget", name: "Monthly budget", target: "", period: "month", alerts: [80, 100] },
        "Set a monthly spending budget",
      ),
      suggested_automations: [
        {
          name: "Weekly spending check",
          schedule: { frequency: "weekly", day_of_week: "monday", time: "08:00" },
          action: { kind: "prompt", prompt: "How did my spending go last week?" },
        },
      ],
    }),
  },
  {
    slug: "savings-goal",
    title: "Savings Goal",
    description: "Save up for something: a laptop, a trip, a bond.",
    defaultName: "Savings",
    target: { question: "How much are you saving up? (optional)", example: "1500" },
    asksGst: false,
    build: ({ name, target, deadlineInMonths = 12 }) => ({
      space: { name, template: "savings-goal" },
      categories: { income: ["Deposits"], expense: [] },
      boards: [
        {
          name: "Overview",
          cards: [
            ...(target ? [goalCard(0, 0, name)] : []),
            number(target ? 6 : 0, 0, {
              title: "Saved this month",
              measure: "income",
              range: "this_month",
            }),
            chart(0, 2, 12, {
              title: "Saved by month",
              measure: "income",
              range: "last_12_months",
              group_by: "month",
              chart: "bar",
            }),
          ],
        },
      ],
      ...goalOrTask(
        target,
        {
          type: "savings",
          name,
          target: "",
          deadline_in_months: deadlineInMonths,
          alerts: [50, 100],
        },
        "Set how much you're saving up",
      ),
    }),
  },
  {
    slug: "freelancer",
    title: "Freelancer",
    description: "Client work: who paid what, what's owed, and the costs of the job.",
    defaultName: "Freelance",
    target: { question: "Monthly income target (optional)", example: "6000" },
    asksGst: true,
    build: ({ name, target, gstRegistered }) => ({
      space: { name, template: "freelancer", gst_registered: gstRegistered ?? false },
      categories: { income: ["Client work"], expense: ["Software", "Equipment", "Travel"] },
      boards: [
        {
          name: "Overview",
          cards: [
            number(0, 0, {
              title: "Income this month",
              measure: "income",
              range: "this_month",
              compare_previous: true,
            }),
            ...(target ? [goalCard(6, 0, "Monthly income")] : []),
            chart(0, 2, 6, {
              title: "Income by client",
              measure: "income",
              range: "this_financial_year",
              group_by: "contact",
              chart: "bar",
            }),
            chart(6, 2, 6, {
              title: "Income by month",
              measure: "income",
              range: "last_6_months",
              group_by: "month",
              chart: "line",
            }),
          ],
        },
      ],
      folders: [{ name: "Invoices" }, { name: "Receipts" }],
      ...goalOrTask(
        target,
        {
          type: "sales_target",
          name: "Monthly income",
          target: "",
          period: "month",
          alerts: [50, 100],
        },
        "Set a monthly income target",
      ),
      suggested_automations: [
        {
          name: "Chase overdue invoices",
          schedule: { frequency: "weekly", day_of_week: "monday", time: "09:00" },
          action: { kind: "fixed", job: "remind_overdue_clients" },
        },
      ],
    }),
  },
  {
    slug: "small-business",
    title: "Small Business",
    description: "A business with sales and running costs: a café, a trade, a market stall.",
    defaultName: "My business",
    target: { question: "Monthly sales target (optional)", example: "12000" },
    asksGst: true,
    build: ({ name, target, gstRegistered }) => ({
      space: {
        name,
        template: "small-business",
        business_name: name,
        gst_registered: gstRegistered ?? false,
      },
      categories: { income: ["Sales"], expense: ["Stock", "Supplies", "Rent", "Wages", "Fees"] },
      boards: [
        {
          name: "Overview",
          cards: [
            number(0, 0, {
              title: "Income this month",
              measure: "income",
              range: "this_month",
              compare_previous: true,
            }),
            number(6, 0, {
              title: "Spending this month",
              measure: "spending",
              range: "this_month",
              compare_previous: true,
            }),
            chart(0, 2, 12, {
              title: "Profit by month",
              measure: "net",
              range: "last_6_months",
              group_by: "month",
              chart: "bar",
            }),
            ...(target ? [goalCard(0, 6, "Monthly sales")] : []),
          ],
        },
      ],
      folders: [{ name: "Invoices" }, { name: "Receipts" }],
      ...goalOrTask(
        target,
        {
          type: "sales_target",
          name: "Monthly sales",
          target: "",
          period: "month",
          alerts: [50, 100],
        },
        "Set a monthly sales target",
      ),
      suggested_tasks: [
        { title: "Add your ABN and business address", due_in_days: 0 },
        ...(target ? [] : [{ title: "Set a monthly sales target" }]),
      ],
    }),
  },
  {
    slug: "rental-property",
    title: "Rental Property",
    description: "An investment property: rent in, repairs, rates and fees out.",
    defaultName: "Rental",
    asksGst: false,
    build: ({ name }) => ({
      space: { name, template: "rental-property" },
      categories: {
        income: ["Rent"],
        expense: ["Repairs", "Rates", "Insurance", "Agent fees"],
      },
      boards: [
        {
          name: "Overview",
          cards: [
            number(0, 0, {
              title: "Rent this financial year",
              measure: "income",
              range: "this_financial_year",
            }),
            chart(0, 2, 6, {
              title: "Costs by category",
              measure: "spending",
              range: "this_financial_year",
              group_by: "category",
              chart: "donut",
            }),
            chart(6, 2, 6, {
              title: "Profit by month",
              measure: "net",
              range: "last_12_months",
              group_by: "month",
              chart: "bar",
            }),
          ],
        },
      ],
      folders: [{ name: "Lease" }, { name: "Receipts" }],
      suggested_tasks: [{ title: "Add the lease", due_in_days: 7 }],
    }),
  },
  {
    slug: "event-budget",
    title: "Event Budget",
    description: "Plan the money for one event: a wedding, a party, a trip.",
    defaultName: "Event",
    asksGst: false,
    build: ({ name }) => ({
      space: { name, template: "event-budget" },
      categories: { income: ["Contributions"], expense: ["Venue", "Food", "Decorations"] },
      boards: [
        {
          name: "Overview",
          cards: [
            number(0, 0, { title: "Spent so far", measure: "spending", range: "this_year" }),
            chart(0, 2, 12, {
              title: "Spending by category",
              measure: "spending",
              range: "this_year",
              group_by: "category",
              chart: "donut",
            }),
          ],
        },
      ],
      // A one-off budget for the whole event isn't a goal type yet (goals are per period).
      suggested_tasks: [{ title: "Set your event budget" }],
    }),
  },
  {
    slug: "shared-house",
    title: "Shared House",
    description: "Rent and bills shared with housemates, and who's paid their share.",
    defaultName: "Share house",
    asksGst: false,
    build: ({ name }) => ({
      space: { name, template: "shared-house" },
      categories: {
        income: ["Housemate payments"],
        expense: ["Rent", "Electricity", "Internet", "Water"],
      },
      boards: [
        {
          name: "Overview",
          cards: [
            number(0, 0, { title: "Bills this month", measure: "spending", range: "this_month" }),
            number(6, 0, {
              title: "Paid in this month",
              measure: "income",
              range: "this_month",
            }),
            chart(0, 2, 12, {
              title: "Bills by category",
              measure: "spending",
              range: "last_3_months",
              group_by: "category",
              chart: "donut",
            }),
          ],
        },
      ],
      suggested_tasks: [{ title: "Add your housemates", due_in_days: 0 }],
    }),
  },
  {
    slug: "tax-time",
    title: "Tax Time",
    description: "Keep income and work-related expenses together for your tax return.",
    defaultName: "Tax",
    asksGst: false,
    build: ({ name }) => ({
      space: { name, template: "tax-time" },
      categories: {
        income: ["Salary"],
        expense: ["Work travel", "Tools", "Self-education", "Donations"],
      },
      boards: [
        {
          name: "This financial year",
          cards: [
            number(0, 0, {
              title: "Income this financial year",
              measure: "income",
              range: "this_financial_year",
            }),
            chart(0, 2, 12, {
              title: "Work expenses by category",
              measure: "spending",
              range: "this_financial_year",
              group_by: "category",
              chart: "donut",
            }),
            {
              type: "note",
              x: 6,
              y: 0,
              w: 6,
              h: 2,
              text: "A record to help at tax time, not tax advice. Check deductions with the ATO or a registered tax agent.",
            },
          ],
        },
      ],
      folders: [{ name: "Receipts" }, { name: "Income statements" }],
      suggested_tasks: [{ title: "Upload your income statement" }],
    }),
  },
  {
    slug: "overview",
    title: "Overview",
    description: "All your Spaces together: total income, spending and profit in one place.",
    defaultName: "Overview",
    asksGst: false,
    build: ({ name }) => ({
      space: { name, template: "overview" },
      links: "all_my_spaces",
      boards: [
        {
          name: "Everything",
          cards: [
            number(0, 0, {
              title: "Income this month",
              measure: "income",
              range: "this_month",
              read: "this_and_linked",
              compare_previous: true,
            }),
            number(6, 0, {
              title: "Spending this month",
              measure: "spending",
              range: "this_month",
              read: "this_and_linked",
              compare_previous: true,
            }),
            chart(0, 2, 6, {
              title: "Income by Space",
              measure: "income",
              range: "this_month",
              group_by: "space",
              chart: "donut",
              read: "linked_spaces",
            }),
            chart(6, 2, 6, {
              title: "Profit by month",
              measure: "net",
              range: "last_6_months",
              group_by: "month",
              chart: "bar",
              read: "this_and_linked",
            }),
          ],
        },
      ],
    }),
  },
];

/** The template with this slug, or undefined. */
export function findTemplate(slug: string): SpaceTemplate | undefined {
  return TEMPLATES.find((t) => t.slug === slug);
}
