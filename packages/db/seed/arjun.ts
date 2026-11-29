/**
 * Arjun: a uni student who works part-time at a café and tutors high-school students on
 * weekends (from the FinCanvas idea). Spaces: his café job, tutoring, a laptop savings goal,
 * and an Overview linking all three. Three months of data, 1 September to 28 November 2026.
 *
 * His everyday spending lives in the café job Space, because that's where his pay lands.
 * The numbers are designed so the idea's stories come out exactly:
 * - He saved $320 in November, $80 more than October's $240.
 * - $900 saved so far is 60% of the $1,500 laptop goal.
 * Every name is made up.
 */
import { $, transfer, weekly, zip } from "./helpers";
import type { SeedDocument, SeedEntry, SeedSpace, SeedUser } from "./types";

const FROM = "2026-09-01";
const TO = "2026-11-28";

// --- Café job ------------------------------------------------------------------------------

/** Paid every second Thursday. Amounts are take-home pay, as printed on each payslip. */
const pays = zip(
  ["2026-09-10", "2026-09-24", "2026-10-08", "2026-10-22", "2026-11-05", "2026-11-19"],
  [$(612.4), $(655.8), $(701.25), $(588.9), $(674.35), $(690.1)],
);

const payslips: SeedDocument[] = pays.map(([date, totalCents]) => ({
  type: "payslip",
  status: "received",
  title: `Payslip ${date}`,
  contact: "Lakeside Café",
  issuedOn: date,
  totalCents,
}));

/** Money moved into the laptop fund: $340 in September, $240 in October, $320 in November. */
const savings = zip(
  ["2026-09-11", "2026-09-25", "2026-10-23", "2026-11-06", "2026-11-20"],
  [$(200), $(140), $(240), $(150), $(170)],
).map(([date, amountCents]) => transfer(amountCents, date, "Into the laptop fund"));

const groceries = zip(weekly(FROM, TO, "wed"), [
  $(62.4),
  $(58.15),
  $(71.3),
  $(55.9),
  $(66.75),
  $(59.2),
  $(74.1),
  $(61.85),
  $(57.4),
  $(68.3),
  $(63.95),
  $(70.2),
  $(60.45),
]);

const job: SeedSpace = {
  key: "job",
  name: "Café job",
  description: "My part-time job at Lakeside Café, paid fortnightly, plus my everyday spending.",
  template: "job-gig",
  categories: [
    { name: "Wages", kind: "income", colour: "#2F855A" },
    { name: "Rent", kind: "expense", colour: "#3182CE" },
    { name: "Groceries", kind: "expense", colour: "#38A169" },
    { name: "Transport", kind: "expense", colour: "#805AD5" },
    { name: "Phone", kind: "expense", colour: "#D69E2E" },
    { name: "Eating out", kind: "expense", colour: "#DD6B20" },
    { name: "Work expenses", kind: "expense", colour: "#718096" },
  ],
  contacts: [{ name: "Lakeside Café", kind: "employer" }],
  documents: payslips,
  entries: [
    ...pays.map(([date, amountCents]): SeedEntry => ({
      type: "income",
      amountCents,
      occurredOn: date,
      description: "Pay from Lakeside Café",
      category: "Wages",
      contact: "Lakeside Café",
      source: "payslip",
      document: `Payslip ${date}`,
      status: "confirmed",
    })),
    ...weekly(FROM, TO, "mon").map((monday) => ({
      type: "expense" as const,
      amountCents: $(230),
      occurredOn: monday,
      description: "Rent, my share",
      category: "Rent",
    })),
    ...groceries.map(([date, amountCents]) => ({
      type: "expense" as const,
      amountCents,
      occurredOn: date,
      description: "Groceries",
      category: "Groceries",
    })),
    ...[
      "2026-09-02",
      "2026-09-16",
      "2026-09-30",
      "2026-10-14",
      "2026-10-28",
      "2026-11-11",
      "2026-11-25",
    ].map((date) => ({
      type: "expense" as const,
      amountCents: $(30),
      occurredOn: date,
      description: "Bus card top-up",
      category: "Transport",
    })),
    ...["2026-09-12", "2026-10-12", "2026-11-12"].map((date) => ({
      type: "expense" as const,
      amountCents: $(35),
      occurredOn: date,
      description: "Phone plan",
      category: "Phone",
    })),
    {
      type: "expense",
      amountCents: $(24.5),
      occurredOn: "2026-09-19",
      description: "Pizza with friends",
      category: "Eating out",
    },
    {
      type: "expense",
      amountCents: $(18.9),
      occurredOn: "2026-10-03",
      description: "Lunch on campus",
      category: "Eating out",
    },
    {
      type: "expense",
      amountCents: $(31.2),
      occurredOn: "2026-10-31",
      description: "Dinner out",
      category: "Eating out",
    },
    {
      type: "expense",
      amountCents: $(22.75),
      occurredOn: "2026-11-14",
      description: "Lunch on campus",
      category: "Eating out",
    },
    // A work expense he can claim at tax time; the receipt is waiting for review.
    {
      type: "expense",
      amountCents: $(89.95),
      occurredOn: "2026-09-08",
      description: "Non-slip work shoes",
      category: "Work expenses",
      source: "receipt",
      status: "needs_review",
    },
    ...savings.map((move) => move.out),
  ],
  memories: [
    { fact: "Paid fortnightly on Thursdays by Lakeside Café", kind: "fact", createdBy: "ai" },
  ],
};

// --- Tutoring ------------------------------------------------------------------------------

const saturdays = weekly(FROM, TO, "sat");
/** The Chen family books 1.5 hours every Saturday ($60 an hour); the Patels most weeks. */
const PATEL_SKIPS = new Set(["2026-09-26", "2026-10-17", "2026-11-21"]);

const tutoring: SeedSpace = {
  key: "tutoring",
  name: "Tutoring",
  description: "Weekend maths tutoring for high-school students, paid after each session.",
  template: "freelancer",
  categories: [
    { name: "Tutoring", kind: "income", colour: "#2F855A" },
    { name: "Teaching materials", kind: "expense", colour: "#718096" },
  ],
  contacts: [
    { name: "Chen family", kind: "client", notes: "Year 11 maths, 1.5 hours every Saturday." },
    { name: "Patel family", kind: "client", notes: "Year 9 maths, 1 hour on Saturdays." },
  ],
  entries: [
    ...saturdays.map((date): SeedEntry => ({
      type: "income",
      amountCents: $(90),
      occurredOn: date,
      description: "Tutoring, 1.5 hours",
      category: "Tutoring",
      contact: "Chen family",
    })),
    ...saturdays
      .filter((date) => !PATEL_SKIPS.has(date))
      .map((date): SeedEntry => ({
        type: "income",
        amountCents: $(60),
        occurredOn: date,
        description: "Tutoring, 1 hour",
        category: "Tutoring",
        contact: "Patel family",
      })),
    {
      type: "expense",
      amountCents: $(45.95),
      occurredOn: "2026-10-05",
      description: "Year 11 maths textbook",
      category: "Teaching materials",
    },
    {
      type: "expense",
      amountCents: $(12.4),
      occurredOn: "2026-11-09",
      description: "Printing practice exams",
      category: "Teaching materials",
    },
  ],
  memories: [{ fact: "The Chen family pays after each session", kind: "fact", createdBy: "user" }],
};

// --- Laptop fund ---------------------------------------------------------------------------

const laptopFund: SeedSpace = {
  key: "laptop",
  name: "Laptop fund",
  description: "Saving $1,500 for a new laptop before next semester.",
  template: "savings-goal",
  entries: savings.map((move) => move.in),
  goals: [
    {
      type: "savings",
      name: "New laptop",
      targetCents: $(1500),
      deadline: "2027-02-26",
      startsOn: "2026-09-01",
      alertThresholds: [50, 100],
    },
  ],
};

// --- Overview ------------------------------------------------------------------------------

const overview: SeedSpace = {
  key: "overview",
  name: "Overview",
  description: "My job, tutoring and laptop savings together.",
  template: "overview",
};

export const arjun: SeedUser = {
  email: "arjun@demo.fincanvas.invalid",
  name: "Arjun",
  timeZone: "Australia/Sydney",
  // Demo login for development. The seed refuses to run in production.
  password: "arjun-demo-password",
  spaces: [job, tutoring, laptopFund, overview],
  links: [
    ["overview", "job"],
    ["overview", "tutoring"],
    ["overview", "laptop"],
  ],
};
