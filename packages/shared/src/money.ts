/**
 * Money helpers. Every amount in FinCanvas is a whole number of cents (4520 = $45.20).
 *
 * Rules:
 * - Never store or calculate money with decimal numbers (0.1 + 0.2 !== 0.3 in JavaScript).
 * - Convert to cents as early as possible (dollarsToCents, parseAudToCents) and
 *   back to text as late as possible (formatAud).
 * - Rounding is to the nearest cent with halves going away from zero, which is the ATO's
 *   "round 0.5 cents upwards" for positive amounts, mirrored for refunds and credits.
 *
 * Every calculation here is exact: integer maths only, with BigInt where a product could
 * grow past what a JavaScript number holds exactly.
 */
import { z } from "zod";

/** A whole number of cents, within JavaScript's exact integer range. */
export type Cents = number;

/** Zod schema for a cents value, for API requests and tool arguments. */
export const centsSchema = z.int();

/** Largest number of decimal places allowed in a quantity (for example 1.25 hours). */
export const QUANTITY_DECIMALS = 4;

/** True when the value is a whole number of cents that JavaScript holds exactly. */
export function isCents(value: unknown): value is Cents {
  return typeof value === "number" && Number.isSafeInteger(value);
}

/** Throw a clear error unless the value is a whole number of cents. */
export function assertCents(value: unknown, label = "amount"): asserts value is Cents {
  if (!isCents(value)) {
    throw new RangeError(`${label} must be a whole number of cents, got ${String(value)}`);
  }
}

/** Turn a BigInt back into cents, refusing anything too large to hold exactly. */
function fromBigInt(value: bigint, label: string): Cents {
  const result = Number(value);
  if (!Number.isSafeInteger(result)) {
    throw new RangeError(`${label} is too large to calculate exactly`);
  }
  return result === 0 ? 0 : result; // never return -0
}

/** Divide two integers and round to the nearest whole number, halves away from zero. */
function divideRound(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  let quotient = n / d; // BigInt division truncates
  if ((n % d) * 2n >= d) quotient += 1n;
  return negative ? -quotient : quotient;
}

/**
 * Divide cents by a whole number and round to the nearest cent, halves away from zero.
 * Example: roundDivide(1000, 3) === 333.
 */
export function roundDivide(cents: Cents, divisor: number): Cents {
  assertCents(cents);
  if (!Number.isSafeInteger(divisor) || divisor === 0) {
    throw new RangeError(`divisor must be a non-zero whole number, got ${divisor}`);
  }
  return fromBigInt(divideRound(BigInt(cents), BigInt(divisor)), "result");
}

// ---------------------------------------------------------------------------
// Arithmetic
// ---------------------------------------------------------------------------

/** Add any number of cents amounts. */
export function addCents(...amounts: Cents[]): Cents {
  let total = 0n;
  amounts.forEach((amount, i) => {
    assertCents(amount, `amount ${i + 1}`);
    total += BigInt(amount);
  });
  return fromBigInt(total, "total");
}

/** Add up a list of cents amounts (handy with .map()). */
export function sumCents(amounts: readonly Cents[]): Cents {
  return addCents(...amounts);
}

/** a minus b. */
export function subtractCents(a: Cents, b: Cents): Cents {
  assertCents(a, "first amount");
  assertCents(b, "second amount");
  return fromBigInt(BigInt(a) - BigInt(b), "result");
}

/**
 * Multiply a unit price by a quantity and round to the nearest cent.
 * The quantity may have up to 4 decimal places (1.5 hours, 0.25 kg).
 * Example: multiplyCents(3333, 1.5) === 5000 ($33.33 × 1.5 = $49.995, rounded up).
 */
export function multiplyCents(unitCents: Cents, quantity: number): Cents {
  assertCents(unitCents, "unit price");
  if (!Number.isFinite(quantity)) {
    throw new RangeError(`quantity must be a number, got ${quantity}`);
  }
  const scale = 10 ** QUANTITY_DECIMALS;
  const scaledQuantity = Math.round(quantity * scale);
  if (Math.abs(quantity * scale - scaledQuantity) > 1e-6) {
    throw new RangeError(
      `quantity can have at most ${QUANTITY_DECIMALS} decimal places, got ${quantity}`,
    );
  }
  const product = BigInt(unitCents) * BigInt(scaledQuantity);
  return fromBigInt(divideRound(product, BigInt(scale)), "line total");
}

// ---------------------------------------------------------------------------
// GST (Australia: 10%)
// ---------------------------------------------------------------------------

/**
 * The GST inside a GST-inclusive amount: one-eleventh, rounded to the nearest cent.
 * Example: gstFromInclusive(11000) === 1000 ($110.00 includes $10.00 GST).
 */
export function gstFromInclusive(inclusiveCents: Cents): Cents {
  assertCents(inclusiveCents, "GST-inclusive amount");
  return fromBigInt(divideRound(BigInt(inclusiveCents), 11n), "GST");
}

/**
 * The GST to add to a GST-exclusive amount: 10%, rounded to the nearest cent.
 * For a whole invoice, the ATO's "total invoice rule" is: add up the GST-exclusive
 * amounts of the taxable items first, then call this once on the total.
 * Example: gstFromExclusive(45) === 5 (4.5 cents rounds up).
 */
export function gstFromExclusive(exclusiveCents: Cents): Cents {
  assertCents(exclusiveCents, "GST-exclusive amount");
  return fromBigInt(divideRound(BigInt(exclusiveCents), 10n), "GST");
}

/** The amount without GST, from a GST-inclusive amount. Always adds back up exactly. */
export function exclusiveFromInclusive(inclusiveCents: Cents): Cents {
  return subtractCents(inclusiveCents, gstFromInclusive(inclusiveCents));
}

/** The amount with GST added, from a GST-exclusive amount. */
export function inclusiveFromExclusive(exclusiveCents: Cents): Cents {
  return addCents(exclusiveCents, gstFromExclusive(exclusiveCents));
}

// ---------------------------------------------------------------------------
// Converting to and from dollars
// ---------------------------------------------------------------------------

/**
 * Convert a dollar number (for example from an AI tool argument) to cents.
 * Refuses more than 2 decimal places, so $1.005 is an error, not a silent guess.
 */
export function dollarsToCents(dollars: number): Cents {
  if (!Number.isFinite(dollars)) {
    throw new RangeError(`dollars must be a number, got ${dollars}`);
  }
  const cents = Math.round(dollars * 100);
  if (Math.abs(dollars * 100 - cents) > 1e-6) {
    throw new RangeError(`dollars can have at most 2 decimal places, got ${dollars}`);
  }
  assertCents(cents, "dollars");
  return cents === 0 ? 0 : cents;
}

const AUD_PATTERN = /^(-)?(?:A?\$)?(-)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

/**
 * Read typed text like "$1,234.56", "45.2", "-$3.10" or "A$10" as cents.
 * Returns null when the text isn't a plain dollar amount.
 */
export function parseAudToCents(text: string): Cents | null {
  const match = AUD_PATTERN.exec(text.replace(/\s+/g, ""));
  if (!match) return null;
  const [, minusBefore, minusAfter, whole = "", fraction = ""] = match;
  if (minusBefore && minusAfter) return null;
  const cents = BigInt(whole.replace(/,/g, "")) * 100n + BigInt(fraction.padEnd(2, "0") || "0");
  const signed = minusBefore || minusAfter ? -cents : cents;
  const result = Number(signed);
  if (!Number.isSafeInteger(result)) return null;
  return result === 0 ? 0 : result;
}

const wholeNumberFormat = new Intl.NumberFormat("en-AU", { maximumFractionDigits: 0 });

export interface FormatAudOptions {
  /** Round to whole dollars, for headline numbers like "$4,200 this week". */
  wholeDollars?: boolean;
}

/**
 * Show cents as Australian dollars: formatAud(123456) === "$1,234.56",
 * formatAud(-4520) === "-$45.20". Built from integers, so it's exact for any amount.
 */
export function formatAud(cents: Cents, options: FormatAudOptions = {}): string {
  assertCents(cents);
  const negative = cents < 0;
  let absolute = BigInt(Math.abs(cents));

  if (options.wholeDollars) {
    const dollars = divideRound(absolute, 100n);
    if (dollars === 0n) return "$0";
    return `${negative ? "-" : ""}$${wholeNumberFormat.format(dollars)}`;
  }

  const dollars = absolute / 100n;
  absolute %= 100n;
  const sign = negative ? "-" : "";
  return `${sign}$${wholeNumberFormat.format(dollars)}.${absolute.toString().padStart(2, "0")}`;
}
