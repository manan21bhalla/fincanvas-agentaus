import { describe, expect, it } from "vitest";
import {
  addCents,
  assertCents,
  centsSchema,
  dollarsToCents,
  exclusiveFromInclusive,
  formatAud,
  gstFromExclusive,
  gstFromInclusive,
  inclusiveFromExclusive,
  isCents,
  multiplyCents,
  parseAudToCents,
  roundDivide,
  subtractCents,
  sumCents,
} from "../src/money";

describe("isCents / assertCents / centsSchema", () => {
  it("accepts whole numbers, including negatives and zero", () => {
    for (const value of [0, 1, -1, 4520, -4520, Number.MAX_SAFE_INTEGER]) {
      expect(isCents(value)).toBe(true);
      expect(centsSchema.safeParse(value).success).toBe(true);
    }
  });

  it("rejects fractions, NaN, Infinity, unsafe integers and non-numbers", () => {
    for (const value of [45.2, Number.NaN, Infinity, 2 ** 53, "4520", null]) {
      expect(isCents(value)).toBe(false);
      expect(centsSchema.safeParse(value).success).toBe(false);
    }
    expect(() => assertCents(45.2, "price")).toThrow(/price must be a whole number of cents/);
  });
});

describe("addCents / sumCents / subtractCents", () => {
  it("adds exactly where decimal numbers would not", () => {
    // 0.1 + 0.2 !== 0.3 in JavaScript; 10 + 20 === 30 always.
    expect(addCents(10, 20)).toBe(30);
    expect(sumCents([4520, 1999, -500])).toBe(6019);
    expect(sumCents([])).toBe(0);
    expect(subtractCents(1000, 4520)).toBe(-3520);
  });

  it("refuses bad input and totals too large to hold exactly", () => {
    expect(() => addCents(100, 0.5)).toThrow(/amount 2/);
    expect(() => addCents(Number.MAX_SAFE_INTEGER, 1)).toThrow(/too large/);
  });
});

describe("roundDivide", () => {
  it("rounds to the nearest cent, halves away from zero", () => {
    expect(roundDivide(1000, 3)).toBe(333);
    expect(roundDivide(1001, 2)).toBe(501); // 500.5 → 501
    expect(roundDivide(-1001, 2)).toBe(-501);
    expect(roundDivide(1, 3)).toBe(0);
    expect(Object.is(roundDivide(-1, 3), 0)).toBe(true); // never -0
  });

  it("refuses dividing by zero or by a fraction", () => {
    expect(() => roundDivide(100, 0)).toThrow();
    expect(() => roundDivide(100, 1.5)).toThrow();
  });
});

describe("multiplyCents", () => {
  it("multiplies by whole and decimal quantities, rounding to the cent", () => {
    expect(multiplyCents(1999, 3)).toBe(5997);
    expect(multiplyCents(3333, 1.5)).toBe(5000); // 4999.5 → 5000
    expect(multiplyCents(4500, 0.25)).toBe(1125);
    expect(multiplyCents(1, 0.5)).toBe(1);
    expect(multiplyCents(1, 0.4999)).toBe(0);
    expect(multiplyCents(-3333, 1.5)).toBe(-5000);
    expect(multiplyCents(12345, 0)).toBe(0);
  });

  it("is exact where decimal maths is not", () => {
    // 1005 × 0.1 in floating point is 100.50000000000001; we compute 100.5 → 101 exactly.
    expect(multiplyCents(1005, 0.1)).toBe(101);
    // 0.29 hours of $100: 2900 cents exactly, not 2899.9999...
    expect(multiplyCents(10000, 0.29)).toBe(2900);
  });

  it("refuses quantities with more than 4 decimal places, or not numbers", () => {
    expect(() => multiplyCents(100, 1.23456)).toThrow(/4 decimal places/);
    expect(() => multiplyCents(100, Number.NaN)).toThrow();
  });

  it("refuses results too large to hold exactly", () => {
    expect(() => multiplyCents(Number.MAX_SAFE_INTEGER, 2)).toThrow(/too large/);
  });
});

describe("gstFromInclusive / exclusiveFromInclusive", () => {
  it("takes one-eleventh, rounded to the nearest cent", () => {
    const cases: [inclusive: number, gst: number][] = [
      [11000, 1000], // $110.00 → $10.00
      [4520, 411], // $45.20 → $4.109... → $4.11
      [100, 9], // $1.00 → 9.09c → 9c
      [5, 0], // 0.45c → 0c
      [6, 1], // 0.55c → 1c
      [0, 0],
      [45000, 4091], // $450.00 (Café Rio) → $40.909... → $40.91
    ];
    for (const [inclusive, gst] of cases) {
      expect(gstFromInclusive(inclusive), `GST in ${inclusive}`).toBe(gst);
    }
  });

  it("always splits an amount exactly into GST + GST-exclusive (0 to $2,000)", () => {
    for (let total = 0; total <= 200_000; total++) {
      const gst = gstFromInclusive(total);
      expect(gst + exclusiveFromInclusive(total)).toBe(total);
      // The rounded GST is never more than half a cent from the true eleventh.
      expect(Math.abs(gst * 11 - total)).toBeLessThanOrEqual(5.5);
    }
  });

  it("mirrors exactly for refunds and credits", () => {
    for (const total of [1, 6, 4520, 45000, 99999]) {
      expect(gstFromInclusive(-total) + gstFromInclusive(total)).toBe(0);
    }
    expect(Object.is(gstFromInclusive(-5), 0)).toBe(true); // never -0
  });

  it("stays exact for very large amounts", () => {
    expect(gstFromInclusive(11_000_000_000_000)).toBe(1_000_000_000_000); // $110 billion
  });
});

describe("gstFromExclusive / inclusiveFromExclusive", () => {
  it("adds 10%, rounding 0.5 cents upwards (ATO rule)", () => {
    expect(gstFromExclusive(10000)).toBe(1000);
    expect(gstFromExclusive(45)).toBe(5); // 4.5c → 5c
    expect(gstFromExclusive(44)).toBe(4);
    expect(gstFromExclusive(4520)).toBe(452);
    expect(gstFromExclusive(-45)).toBe(-5);
    expect(inclusiveFromExclusive(40909)).toBe(45000); // $409.09 + $40.91 = $450.00
  });

  it("follows the total invoice rule when given the summed GST-exclusive total", () => {
    // Three taxable items of $0.05 each: per item GST is 0.5c, but the rule says
    // total first ($0.15), then round once: 1.5c → 2c.
    const exclusiveTotal = sumCents([5, 5, 5]);
    expect(gstFromExclusive(exclusiveTotal)).toBe(2);
  });
});

describe("dollarsToCents", () => {
  it("converts dollar numbers exactly", () => {
    expect(dollarsToCents(45.2)).toBe(4520);
    expect(dollarsToCents(0.29)).toBe(29); // 0.29 × 100 is 28.999... in floating point
    expect(dollarsToCents(1.1)).toBe(110);
    expect(dollarsToCents(-12.5)).toBe(-1250);
    expect(dollarsToCents(450)).toBe(45000);
    expect(Object.is(dollarsToCents(-0), 0)).toBe(true);
  });

  it("refuses fractions of a cent and non-numbers", () => {
    expect(() => dollarsToCents(1.005)).toThrow(/2 decimal places/);
    expect(() => dollarsToCents(Number.NaN)).toThrow();
    expect(() => dollarsToCents(Infinity)).toThrow();
  });
});

describe("parseAudToCents", () => {
  it("reads common ways of typing an amount", () => {
    const cases: [text: string, cents: number][] = [
      ["$1,234.56", 123456],
      ["45", 4500],
      ["45.2", 4520],
      ["45.20", 4520],
      ["0.05", 5],
      ["-$3.10", -310],
      ["$-3.10", -310],
      ["A$10", 1000],
      [" $ 1,000 ", 100000],
      ["1000000", 100000000],
    ];
    for (const [text, cents] of cases) {
      expect(parseAudToCents(text), text).toBe(cents);
    }
  });

  it("returns null for anything that isn't a plain amount", () => {
    for (const text of [
      "",
      "abc",
      "1.234",
      "1,23",
      "12,34.00",
      "$",
      "--5",
      "-$-5",
      "1e3",
      "US$5",
    ]) {
      expect(parseAudToCents(text), text).toBeNull();
    }
  });
});

describe("formatAud", () => {
  it("shows dollars and cents the Australian way", () => {
    expect(formatAud(4520)).toBe("$45.20");
    expect(formatAud(5)).toBe("$0.05");
    expect(formatAud(0)).toBe("$0.00");
    expect(formatAud(-4520)).toBe("-$45.20");
    expect(formatAud(123456789)).toBe("$1,234,567.89");
    expect(formatAud(Number.MAX_SAFE_INTEGER)).toBe("$90,071,992,547,409.91");
  });

  it("rounds to whole dollars for headline numbers", () => {
    expect(formatAud(420049, { wholeDollars: true })).toBe("$4,200");
    expect(formatAud(420050, { wholeDollars: true })).toBe("$4,201");
    expect(formatAud(-420050, { wholeDollars: true })).toBe("-$4,201");
    expect(formatAud(-49, { wholeDollars: true })).toBe("$0");
  });

  it("round-trips with parseAudToCents", () => {
    for (const cents of [0, 5, 4520, -310, 123456789]) {
      expect(parseAudToCents(formatAud(cents))).toBe(cents);
    }
  });
});
