/**
 * The shape of a demo user, written as plain data. The writer (write.ts) turns it into rows.
 *
 * Everything links by name, not id: an entry says `category: "Groceries"` and the writer
 * finds that category's id. Dates are "YYYY-MM-DD" in the user's time zone. Money is cents.
 */
import type {
  ActorType,
  AutomationKind,
  CategoryKind,
  ContactKind,
  DocumentStatus,
  DocumentType,
  EntrySource,
  EntryStatus,
  EntryType,
  GoalPeriod,
  GoalType,
  MemoryKind,
  TaskStatus,
} from "../src/generated/prisma/enums";

export interface SeedUser {
  email: string;
  name: string;
  timeZone: string;
  /** Demo login password (development only), stored hashed exactly as a real sign-up is. */
  password?: string;
  spaces: SeedSpace[];
  /** [from Space key, to Space key]: "from may read to". */
  links: [string, string][];
}

export interface SeedSpace {
  /** Short key used only inside the seed, e.g. "business". */
  key: string;
  name: string;
  description: string;
  template: string;
  gstRegistered?: boolean;
  businessName?: string;
  abn?: string;
  businessAddress?: string;
  categories?: SeedCategory[];
  contacts?: SeedContact[];
  documents?: SeedDocument[];
  entries?: SeedEntry[];
  goals?: SeedGoal[];
  tasks?: SeedTask[];
  automations?: SeedAutomation[];
  memories?: SeedMemory[];
}

export interface SeedCategory {
  name: string;
  kind: CategoryKind;
  colour: string;
}

export interface SeedContact {
  name: string;
  kind: ContactKind;
  email?: string;
  notes?: string;
}

export interface SeedLine {
  description: string;
  quantity: number;
  /** GST-exclusive price of one unit, in cents. */
  unitPriceCents: number;
  gstApplies?: boolean;
}

export interface SeedDocument {
  type: DocumentType;
  status: DocumentStatus;
  number?: string;
  title: string;
  contact?: string;
  issuedOn: string;
  dueOn?: string;
  /** Invoices and quotes: totals are calculated from these with the money helpers. */
  lines?: SeedLine[];
  /** Received documents (payslips, receipts): the total as printed on them. */
  totalCents?: number;
  gstCents?: number;
  /**
   * A paid invoice: the payment becomes an income entry on this date, for the invoice total,
   * linked to the invoice, in this category.
   */
  paid?: { on: string; category: string };
}

export interface SeedEntry {
  type: EntryType;
  amountCents: number;
  gstCents?: number;
  occurredOn: string;
  description: string;
  category?: string;
  contact?: string;
  source?: EntrySource;
  /** Number or title of the document this entry came from, in the same Space. */
  document?: string;
  status?: EntryStatus;
}

export interface SeedGoal {
  type: GoalType;
  name: string;
  targetCents: number;
  period?: GoalPeriod;
  deadline?: string;
  startsOn: string;
  categories?: string[];
  alertThresholds?: number[];
}

export interface SeedTask {
  title: string;
  dueOn?: string;
  status?: TaskStatus;
  createdBy: ActorType;
  document?: string;
  agentPrompt?: string;
}

export interface SeedAutomation {
  name: string;
  kind: AutomationKind;
  cron: string;
  action: Record<string, unknown>;
  createdBy: ActorType;
}

export interface SeedMemory {
  fact: string;
  kind: MemoryKind;
  createdBy: ActorType;
}
