/**
 * Australian Business Numbers (ABNs). Used to check ABNs read from receipts (Phase 5) and,
 * later, the business profile on invoices (Phase 7).
 */

/** The ATO's weights for the 11 digits of an ABN. */
const ABN_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19] as const;

/**
 * The ABN's 11 digits with spaces and dashes removed ("51 824 753 556" → "51824753556"),
 * or null when it isn't 11 digits.
 */
export function normaliseAbn(text: string): string | null {
  const digits = text.replace(/[\s-]/g, "");
  return /^\d{11}$/.test(digits) ? digits : null;
}

/**
 * Whether the text is a real-looking ABN: 11 digits that pass the ATO's check. Subtract 1
 * from the first digit, multiply each digit by its weight, and the sum must divide by 89.
 * This catches most misread digits; it can't tell whether the ABN is registered.
 */
export function isValidAbn(text: string): boolean {
  const abn = normaliseAbn(text);
  if (!abn) return false;
  const digits = [...abn].map(Number);
  digits[0] = digits[0]! - 1;
  const sum = digits.reduce((total, digit, i) => total + digit * ABN_WEIGHTS[i]!, 0);
  return sum % 89 === 0;
}
