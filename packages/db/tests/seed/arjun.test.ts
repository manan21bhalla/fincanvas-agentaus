import { describe, expect, it } from "vitest";
import { arjun } from "../../seed/arjun";
import { expandUser } from "../../seed/write";
import { total } from "../helpers/seed-totals";

// Checks Arjun's demo data tells the stories in the FinCanvas idea, exactly.
// Pure data: no database needed, so these run in CI too.
const user = expandUser(arjun);
const space = (key: string) => {
  const found = user.spaces.find((s) => s.key === key);
  if (!found) throw new Error(`No Space ${key}`);
  return found;
};
const job = space("job");
const tutoring = space("tutoring");
const laptop = space("laptop");

describe("Arjun's demo data", () => {
  it("has a Space per income, a laptop fund and an Overview linked to all three", () => {
    expect(user.spaces.map((s) => s.key)).toEqual(["job", "tutoring", "laptop", "overview"]);
    expect(user.links.map(([, to]) => to)).toEqual(["job", "tutoring", "laptop"]);
  });

  it("saved $320 in November, $80 more than October", () => {
    const october = total([laptop], { type: "transfer", from: "2026-10-01", to: "2026-10-31" });
    const november = total([laptop], { type: "transfer", from: "2026-11-01", to: "2026-11-30" });
    expect(october).toBe(24000);
    expect(november).toBe(32000);
    expect(november - october).toBe(8000);
  });

  it("is 60% of the way to the $1,500 laptop goal", () => {
    const saved = total([laptop], { type: "transfer", from: "2026-09-01", to: "2026-11-30" });
    const goal = laptop.goals?.[0];
    expect(saved).toBe(90000);
    expect(goal?.targetCents).toBe(150000);
    expect(Math.round((saved / (goal?.targetCents ?? 1)) * 100)).toBe(60);
  });

  it("moves savings out of the job Space as transfers that cancel out", () => {
    const out = total([job], { type: "transfer", from: "2026-09-01", to: "2026-11-30" });
    const into = total([laptop], { type: "transfer", from: "2026-09-01", to: "2026-11-30" });
    expect(out + into).toBe(0);
  });

  it("earns from both his job and tutoring each month", () => {
    for (const [from, to] of [
      ["2026-09-01", "2026-09-30"],
      ["2026-10-01", "2026-10-31"],
      ["2026-11-01", "2026-11-30"],
    ] as const) {
      expect(total([job], { type: "income", from, to })).toBeGreaterThan(0);
      expect(total([tutoring], { type: "income", from, to })).toBeGreaterThan(0);
    }
    // November: two pays and Saturday tutoring.
    expect(total([job], { type: "income", from: "2026-11-01", to: "2026-11-30" })).toBe(136445);
    expect(total([tutoring], { type: "income", from: "2026-11-01", to: "2026-11-30" })).toBe(54000);
  });

  it("links every pay to its payslip, and payslips record take-home pay", () => {
    const pays = job.entries.filter((e) => e.category === "Wages");
    expect(pays).toHaveLength(6);
    for (const pay of pays) {
      const payslip = job.documents.find((d) => d.title === pay.document);
      expect(payslip?.type).toBe("payslip");
      expect(payslip?.totalCents).toBe(pay.amountCents);
    }
  });

  it("keeps every entry between 1 September and 28 November, never zero", () => {
    for (const entry of user.spaces.flatMap((s) => s.entries)) {
      expect(entry.occurredOn >= "2026-09-01" && entry.occurredOn <= "2026-11-28").toBe(true);
      expect(entry.amountCents).not.toBe(0);
    }
  });
});
