/**
 * Maya: runs a small catering business in Canberra (from the FinCanvas idea).
 * Spaces: her business, her personal money, and an Overview linking both.
 * Three months of data, 1 September to 28 November 2026.
 *
 * The numbers are designed so the stories in the idea come out exactly:
 * - November's income is up 12% on October's, mostly from two corporate clients.
 * - The week of 23 to 29 November earned $4,200.00, up 9% on the week before.
 * - Two invoices are overdue on 29 November.
 * - Her groceries are at 87% of the $600 monthly budget, past the 80% alert.
 * Every business, client and supplier name is made up.
 */
import { $, addDays, transfer, weekly, withGst, zip } from "./helpers";
import type { SeedDocument, SeedEntry, SeedSpace, SeedUser } from "./types";

const FROM = "2026-09-01";
const TO = "2026-11-28";

// --- Business: Maya's Kitchen -----------------------------------------------------------

/** One Café Rio Friday lunch: $409.09 + GST = $450.00. */
const CAFE_RIO_LUNCH = {
  description: "Friday lunch catering, 20 people",
  quantity: 1,
  unitPriceCents: 40909,
};

const fridays = weekly(FROM, TO, "fri");
let invoiceNumber = 0;
const nextInvoice = () => `INV-${String(++invoiceNumber).padStart(4, "0")}`;

interface Job {
  issuedOn: string;
  contact: string;
  title: string;
  lines: SeedDocument["lines"];
  /** Paid on this date, or still unpaid with this status. */
  paidOn?: string;
  unpaid?: "sent" | "overdue";
}

const jobs: Job[] = [
  // Café Rio every Friday, paid the following Friday. The 27 November lunch isn't due yet.
  ...fridays.map((friday) => ({
    issuedOn: friday,
    contact: "Café Rio",
    title: `Café Rio lunch, ${friday}`,
    lines: [CAFE_RIO_LUNCH],
    ...(friday === "2026-11-27" ? { unpaid: "sent" as const } : { paidOn: addDays(friday, 7) }),
  })),
  // Events and corporate work.
  {
    issuedOn: "2026-09-19",
    contact: "Kingston Arts Society",
    title: "Spring gala canapés",
    lines: [
      { description: "Canapé package, 120 guests", quantity: 120, unitPriceCents: 1800 },
      { description: "Wait staff, 4 × 5 hours", quantity: 20, unitPriceCents: 4200 },
    ],
    paidOn: "2026-09-30",
  },
  {
    issuedOn: "2026-10-14",
    contact: "Molonglo Tech",
    title: "Team planning day lunch",
    lines: [{ description: "Working lunch, 35 people", quantity: 35, unitPriceCents: 3900 }],
    paidOn: "2026-10-28",
  },
  // November's growth: two corporate clients, Brindabella Legal and Molonglo Tech.
  {
    issuedOn: "2026-10-29",
    contact: "Brindabella Legal",
    title: "Partners' breakfast",
    lines: [{ description: "Breakfast, 30 people", quantity: 30, unitPriceCents: 3800 }],
    paidOn: "2026-11-11",
  },
  {
    issuedOn: "2026-11-05",
    contact: "Brindabella Legal",
    title: "End-of-year partners' lunch",
    lines: [
      { description: "Three-course lunch, 40 people", quantity: 40, unitPriceCents: 4500 },
      { description: "Delivery and set-up", quantity: 1, unitPriceCents: 15000 },
    ],
    paidOn: "2026-11-19",
  },
  {
    issuedOn: "2026-11-10",
    contact: "Molonglo Tech",
    title: "Client showcase finger food",
    lines: [
      { description: "Finger food, 60 guests", quantity: 60, unitPriceCents: 2850 },
      { description: "Wait staff, 2 × 4 hours", quantity: 8, unitPriceCents: 4200 },
    ],
    paidOn: "2026-11-24",
  },
  // The two overdue invoices for Maya's 8:00 card.
  {
    issuedOn: "2026-11-03",
    contact: "Kingston Arts Society",
    title: "Members' night supper",
    lines: [{ description: "Supper boxes", quantity: 45, unitPriceCents: 2200 }],
    unpaid: "overdue",
  },
  {
    issuedOn: "2026-11-12",
    contact: "Brindabella Legal",
    title: "Client seminar morning tea",
    lines: [{ description: "Morning tea, 50 people", quantity: 50, unitPriceCents: 1650 }],
    unpaid: "overdue",
  },
];

export const invoices: SeedDocument[] = [...jobs]
  .sort((a, b) => a.issuedOn.localeCompare(b.issuedOn))
  .map((job) => ({
    type: "invoice",
    number: nextInvoice(),
    title: job.title,
    contact: job.contact,
    issuedOn: job.issuedOn,
    dueOn: addDays(job.issuedOn, 14),
    lines: job.lines,
    status: job.paidOn ? "paid" : (job.unpaid ?? "sent"),
    ...(job.paidOn ? { paid: { on: job.paidOn, category: "Catering" } } : {}),
  }));

/** The invoice number given to a job, found by its title. */
function invoiceFor(title: string): string {
  const invoice = invoices.find((document) => document.title === title);
  if (!invoice?.number) throw new Error(`No invoice titled "${title}"`);
  return invoice.number;
}

/** Saturday market stall takings (card and cash), including GST. */
const marketTakings = zip(weekly(FROM, TO, "sat"), [
  // September
  $(1180),
  $(1240.5),
  $(1095),
  $(1310),
  // October
  $(1225),
  $(1340),
  $(1190.5),
  $(1410),
  $(1275),
  // November
  $(1390),
  $(1445.5),
  $(1255),
  $(1499.4),
]);

/** A private 40th birthday, paid on the night. */
const privateEvents: SeedEntry[] = [
  withGst({
    type: "income",
    amountCents: $(1450),
    occurredOn: "2026-10-24",
    description: "40th birthday buffet, paid on the night",
    category: "Catering",
  }),
];

/** Fresh produce every Tuesday: basic food is GST-free. */
const ingredients = zip(weekly(FROM, TO, "tue"), [
  $(540.2),
  $(585.75),
  $(612.4),
  $(558.3),
  $(529.95),
  $(601.1),
  $(575.6),
  $(633.25),
  $(594.8),
  $(648.3),
  $(702.15),
  $(655.4),
  $(689.9),
]);

/** Van fuel every Thursday, including GST. */
const fuel = zip(weekly(FROM, TO, "thu"), [
  $(84.3),
  $(79.1),
  $(91.45),
  $(76.8),
  $(88.2),
  $(82.65),
  $(95.1),
  $(80.4),
  $(86.75),
  $(92.3),
  $(89.6),
  $(97.15),
  $(84.9),
]);

const businessExpenses: SeedEntry[] = [
  ...ingredients.map(([date, amountCents]) => ({
    type: "expense" as const,
    amountCents,
    occurredOn: date,
    description: "Fresh produce",
    category: "Ingredients",
    contact: "Fyshwick Fresh Produce",
  })),
  ...fuel.map(([date, amountCents]) =>
    withGst({
      type: "expense",
      amountCents,
      occurredOn: date,
      description: "Van fuel",
      category: "Fuel",
    }),
  ),
  // Shared commercial kitchen, monthly.
  ...["2026-09-01", "2026-10-01", "2026-11-02"].map((date) =>
    withGst({
      type: "expense",
      amountCents: $(1320),
      occurredOn: date,
      description: "Commercial kitchen hire",
      category: "Kitchen hire",
      contact: "Shared Kitchen Canberra",
    }),
  ),
  // Packaging, monthly.
  ...zip(["2026-09-15", "2026-10-13", "2026-11-10"], [$(286), $(312.4), $(354)]).map(
    ([date, amountCents]) =>
      withGst({
        type: "expense",
        amountCents,
        occurredOn: date,
        description: "Boxes, containers and napkins",
        category: "Packaging",
        contact: "Capital Packaging Co",
      }),
  ),
  // Card reader fees: a financial service, so no GST.
  ...zip(["2026-09-30", "2026-10-30", "2026-11-27"], [$(48.2), $(55.1), $(61.75)]).map(
    ([date, amountCents]) => ({
      type: "expense" as const,
      amountCents,
      occurredOn: date,
      description: "Card reader fees",
      category: "Fees",
    }),
  ),
  withGst({
    type: "expense",
    amountCents: $(649),
    occurredOn: "2026-10-08",
    description: "Chafing dishes, set of 4",
    category: "Equipment",
  }),
];

/** Maya pays herself $1,000 every Monday: out of the business, into her personal Space. */
const drawings = weekly(FROM, TO, "mon").map((monday) =>
  transfer($(1000), monday, "Weekly pay to myself"),
);

const business: SeedSpace = {
  key: "business",
  name: "Maya's Kitchen",
  description: "My catering business: corporate lunches, events and a Saturday market stall.",
  template: "small-business",
  gstRegistered: true,
  businessName: "Maya's Kitchen",
  // Made up, and deliberately fails the real ABN checksum, so it can't belong to anyone.
  abn: "12345678901",
  businessAddress: "Unit 4, 12 Example Street, Fyshwick ACT 2609",
  categories: [
    { name: "Catering", kind: "income", colour: "#2F855A" },
    { name: "Market stall", kind: "income", colour: "#38A169" },
    { name: "Ingredients", kind: "expense", colour: "#DD6B20" },
    { name: "Packaging", kind: "expense", colour: "#D69E2E" },
    { name: "Fuel", kind: "expense", colour: "#805AD5" },
    { name: "Kitchen hire", kind: "expense", colour: "#3182CE" },
    { name: "Equipment", kind: "expense", colour: "#718096" },
    { name: "Fees", kind: "expense", colour: "#A0AEC0" },
  ],
  contacts: [
    {
      name: "Café Rio",
      kind: "client",
      email: "sam@caferio.example",
      notes: "Friday lunches. Contact: Sam.",
    },
    { name: "Brindabella Legal", kind: "client", email: "office@brindabellalegal.example" },
    { name: "Molonglo Tech", kind: "client", email: "events@molonglotech.example" },
    { name: "Kingston Arts Society", kind: "client", email: "treasurer@kingstonarts.example" },
    { name: "Fyshwick Fresh Produce", kind: "supplier" },
    { name: "Capital Packaging Co", kind: "supplier" },
    { name: "Shared Kitchen Canberra", kind: "supplier" },
  ],
  documents: invoices,
  entries: [
    ...marketTakings.map(([date, amountCents]) =>
      withGst({
        type: "income",
        amountCents,
        occurredOn: date,
        description: "Saturday market stall takings",
        category: "Market stall",
      }),
    ),
    ...privateEvents,
    ...businessExpenses,
    ...drawings.map((pay) => pay.out),
  ],
  tasks: [
    {
      title: "Chase Kingston Arts Society about the members' night invoice",
      dueOn: "2026-11-30",
      createdBy: "system",
      document: invoiceFor("Members' night supper"),
      agentPrompt: `Send Kingston Arts Society a friendly reminder about ${invoiceFor("Members' night supper")}`,
    },
    {
      title: "Chase Brindabella Legal about the seminar morning tea invoice",
      dueOn: "2026-11-30",
      createdBy: "system",
      document: invoiceFor("Client seminar morning tea"),
      agentPrompt: `Send Brindabella Legal a friendly reminder about ${invoiceFor("Client seminar morning tea")}`,
    },
  ],
  automations: [
    {
      name: "Morning card",
      kind: "prompt",
      cron: "0 8 * * *",
      action: {
        prompt:
          "Summarise last week's earnings, the change in percent, overdue invoices and reminders sent",
        deliver: "card",
      },
      createdBy: "system",
    },
    {
      name: "Remind overdue clients",
      kind: "fixed",
      cron: "0 7 * * 1",
      action: { type: "remind_overdue", days: 7 },
      createdBy: "user",
    },
  ],
  memories: [
    { fact: "Café Rio's contact is Sam", kind: "fact", createdBy: "user" },
    { fact: "Clients pay within 14 days", kind: "rule", createdBy: "user" },
    { fact: "Show sales charts by month", kind: "preference", createdBy: "ai" },
  ],
};

// --- Personal ------------------------------------------------------------------------------

const groceries = zip(weekly(FROM, TO, "sun"), [
  $(128.4),
  $(141.95),
  $(117.3),
  $(135.6),
  $(122.85),
  $(146.2),
  $(131.1),
  $(119.75),
  $(132.4),
  $(118.95),
  $(141.2),
  $(127.35),
]);

const personal: SeedSpace = {
  key: "personal",
  name: "Personal",
  description: "My own money: pay from the business, rent, bills and everyday spending.",
  template: "personal-budget",
  categories: [
    { name: "Rent", kind: "expense", colour: "#3182CE" },
    { name: "Groceries", kind: "expense", colour: "#38A169" },
    { name: "Bills", kind: "expense", colour: "#D69E2E" },
    { name: "Car", kind: "expense", colour: "#805AD5" },
    { name: "Eating out", kind: "expense", colour: "#DD6B20" },
    { name: "Health", kind: "expense", colour: "#E53E3E" },
  ],
  entries: [
    ...drawings.map((pay) => pay.in),
    ...["2026-09-01", "2026-10-01", "2026-11-01"].map((date) => ({
      type: "expense" as const,
      amountCents: $(2100),
      occurredOn: date,
      description: "Rent",
      category: "Rent",
    })),
    ...groceries.map(([date, amountCents]) => ({
      type: "expense" as const,
      amountCents,
      occurredOn: date,
      description: "Weekly groceries",
      category: "Groceries",
    })),
    ...["2026-09-22", "2026-10-22", "2026-11-22"].map((date) => ({
      type: "expense" as const,
      amountCents: $(65),
      occurredOn: date,
      description: "Mobile phone",
      category: "Bills",
    })),
    {
      type: "expense",
      amountCents: $(214.6),
      occurredOn: "2026-09-18",
      description: "Electricity, quarter",
      category: "Bills",
    },
    {
      type: "expense",
      amountCents: $(89.95),
      occurredOn: "2026-10-09",
      description: "Internet",
      category: "Bills",
    },
    {
      type: "expense",
      amountCents: $(89.95),
      occurredOn: "2026-11-09",
      description: "Internet",
      category: "Bills",
    },
    {
      type: "expense",
      amountCents: $(89.95),
      occurredOn: "2026-09-09",
      description: "Internet",
      category: "Bills",
    },
    ...["2026-09-05", "2026-10-05", "2026-11-05"].map((date) => ({
      type: "expense" as const,
      amountCents: $(60),
      occurredOn: date,
      description: "Gym membership",
      category: "Health",
    })),
    {
      type: "expense",
      amountCents: $(72.4),
      occurredOn: "2026-09-12",
      description: "Petrol",
      category: "Car",
    },
    {
      type: "expense",
      amountCents: $(68.9),
      occurredOn: "2026-10-10",
      description: "Petrol",
      category: "Car",
    },
    {
      type: "expense",
      amountCents: $(612),
      occurredOn: "2026-10-20",
      description: "Car insurance, yearly",
      category: "Car",
    },
    {
      type: "expense",
      amountCents: $(75.15),
      occurredOn: "2026-11-14",
      description: "Petrol",
      category: "Car",
    },
    {
      type: "expense",
      amountCents: $(86.5),
      occurredOn: "2026-09-26",
      description: "Dinner with friends",
      category: "Eating out",
    },
    {
      type: "expense",
      amountCents: $(42),
      occurredOn: "2026-10-17",
      description: "Brunch",
      category: "Eating out",
    },
    {
      type: "expense",
      amountCents: $(118.3),
      occurredOn: "2026-11-21",
      description: "Birthday dinner",
      category: "Eating out",
    },
    // A refund: negative expense.
    {
      type: "expense",
      amountCents: $(-25),
      occurredOn: "2026-11-24",
      description: "Refund: overcharged on birthday dinner",
      category: "Eating out",
    },
  ],
  goals: [
    {
      type: "budget",
      name: "Groceries",
      targetCents: $(600),
      period: "month",
      startsOn: "2026-09-01",
      categories: ["Groceries"],
      alertThresholds: [80, 100],
    },
  ],
  memories: [{ fact: "Groceries are bought on Sundays", kind: "fact", createdBy: "ai" }],
};

// --- Overview ------------------------------------------------------------------------------

const overview: SeedSpace = {
  key: "overview",
  name: "Overview",
  description: "Everything together: the business and my personal money.",
  template: "overview",
};

export const maya: SeedUser = {
  email: "maya@demo.fincanvas.invalid",
  name: "Maya",
  timeZone: "Australia/Sydney",
  // Demo login for development. The seed refuses to run in production.
  password: "maya-demo-password",
  spaces: [business, personal, overview],
  links: [
    ["overview", "business"],
    ["overview", "personal"],
  ],
};
