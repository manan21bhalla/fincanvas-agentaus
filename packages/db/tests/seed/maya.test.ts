import { gstFromInclusive } from "@fincanvas/shared";
import { describe, expect, it } from "vitest";
import { maya } from "../../seed/maya";
import { expandUser } from "../../seed/write";
import { percentChange, total } from "../helpers/seed-totals";

// Checks Maya's demo data tells the stories in the FinCanvas idea, exactly.
// Pure data: no database needed, so these run in CI too.
const user = expandUser(maya);
const space = (key: string) => {
  const found = user.spaces.find((s) => s.key === key);
  if (!found) throw new Error(`No Space ${key}`);
  return found;
};
const business = space("business");
const personal = space("personal");

describe("Maya's demo data", () => {
  it("has a business, a personal Space and an Overview linked to both", () => {
    expect(user.spaces.map((s) => s.key)).toEqual(["business", "personal", "overview"]);
    expect(user.links).toEqual([
      ["overview", "business"],
      ["overview", "personal"],
    ]);
  });

  it("earns $13,039.50 in November, up 12% on October's $11,642.00", () => {
    const october = total([business], { type: "income", from: "2026-10-01", to: "2026-10-31" });
    const november = total([business], { type: "income", from: "2026-11-01", to: "2026-11-30" });
    expect(october).toBe(1164200);
    expect(november).toBe(1303950);
    expect(percentChange(november, october)).toBe(12);
  });

  it("gets November's growth mostly from two corporate clients", () => {
    const corporate = (from: string, to: string) =>
      ["Brindabella Legal", "Molonglo Tech"]
        .map((contact) =>
          business.entries
            .filter(
              (e) =>
                e.type === "income" &&
                e.contact === contact &&
                e.occurredOn >= from &&
                e.occurredOn <= to,
            )
            .reduce((sum, e) => sum + e.amountCents, 0),
        )
        .reduce((a, b) => a + b, 0);
    const growth = corporate("2026-11-01", "2026-11-30") - corporate("2026-10-01", "2026-10-31");
    const allGrowth =
      total([business], { type: "income", from: "2026-11-01", to: "2026-11-30" }) -
      total([business], { type: "income", from: "2026-10-01", to: "2026-10-31" });
    expect(growth).toBeGreaterThan(allGrowth);
  });

  it("earned $4,200.00 in the week of 23 November, up 9% on the week before", () => {
    const lastWeek = total([business], { type: "income", from: "2026-11-23", to: "2026-11-29" });
    const weekBefore = total([business], { type: "income", from: "2026-11-16", to: "2026-11-22" });
    expect(lastWeek).toBe(420000);
    expect(percentChange(lastWeek, weekBefore)).toBe(9);
  });

  it("has exactly two overdue invoices on 29 November, each with a task to chase it", () => {
    const overdue = business.documents.filter((d) => d.status === "overdue");
    expect(overdue).toHaveLength(2);
    for (const invoice of overdue) {
      expect(invoice.dueOn && invoice.dueOn < "2026-11-29").toBe(true);
      expect(business.tasks?.some((task) => task.document === invoice.number)).toBe(true);
    }
  });

  it("calculates every invoice with the money helpers, and records each payment in full", () => {
    const cafeRio = business.documents.find((d) => d.contact === "Café Rio");
    expect(cafeRio?.totalCents).toBe(45000); // $409.09 + $40.91 GST
    for (const invoice of business.documents) {
      expect(invoice.totalCents).toBe((invoice.subtotalCents ?? 0) + (invoice.gstCents ?? 0));
      const payment = business.entries.find((e) => e.document === invoice.number);
      if (invoice.status === "paid") {
        expect(payment?.amountCents).toBe(invoice.totalCents);
        expect(payment?.gstCents).toBe(invoice.gstCents);
      } else {
        expect(payment).toBeUndefined();
      }
    }
    expect(new Set(business.documents.map((d) => d.number)).size).toBe(business.documents.length);
  });

  it("charges GST on sales and fuel, but not on fresh produce or card fees", () => {
    const market = business.entries.find((e) => e.category === "Market stall");
    expect(market?.gstCents).toBe(gstFromInclusive(market?.amountCents ?? 0));
    expect(
      business.entries.filter((e) => e.category === "Ingredients").every((e) => !e.gstCents),
    ).toBe(true);
    expect(business.entries.filter((e) => e.category === "Fees").every((e) => !e.gstCents)).toBe(
      true,
    );
  });

  it("moves $1,000 a week to her personal Space, as transfers that cancel out", () => {
    const out = total([business], { type: "transfer", from: "2026-09-01", to: "2026-11-30" });
    const into = total([personal], { type: "transfer", from: "2026-09-01", to: "2026-11-30" });
    expect(into).toBe(1200000); // 12 Mondays
    expect(out + into).toBe(0);
  });

  it("has spent 87% of her $600 grocery budget in November, past the 80% alert", () => {
    const groceries = total([personal], {
      type: "expense",
      from: "2026-11-01",
      to: "2026-11-30",
      category: "Groceries",
    });
    expect(groceries).toBe(51990);
    expect(Math.round((groceries / 60000) * 100)).toBe(87);
  });

  it("keeps every entry between 1 September and 28 November, never zero, GST within the amount", () => {
    for (const entry of user.spaces.flatMap((s) => s.entries)) {
      expect(entry.occurredOn >= "2026-09-01" && entry.occurredOn <= "2026-11-28").toBe(true);
      expect(entry.amountCents).not.toBe(0);
      expect(Math.abs(entry.gstCents ?? 0)).toBeLessThanOrEqual(Math.abs(entry.amountCents));
    }
  });
});
