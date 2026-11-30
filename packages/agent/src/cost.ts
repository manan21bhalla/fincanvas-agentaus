import type { Usage } from "./types";

/**
 * Agentaus prices, in micro-AUD (millionths of a dollar) per million tokens.
 * Whole numbers, so cost maths never uses floating point.
 */
export interface Pricing {
  inputMicroAudPerMillionTokens: number;
  /** Input tokens Agentaus served from its cache (`prompt_tokens_details.cached_tokens`). */
  cachedInputMicroAudPerMillionTokens: number;
  outputMicroAudPerMillionTokens: number;
}

/**
 * Agentaus 1, as published on https://agentaus.com.au/eng/docs/pricing (checked 29 Nov 2026):
 * input $1.70, cached input $0, output $6.70 AUD per million tokens.
 * Reasoning tokens count as output.
 */
export const AGENTAUS_PRICING: Pricing = {
  inputMicroAudPerMillionTokens: 1_700_000,
  cachedInputMicroAudPerMillionTokens: 0,
  outputMicroAudPerMillionTokens: 6_700_000,
};

export interface TokenCounts {
  /** All input tokens, cached ones included (Agentaus `prompt_tokens`). */
  inputTokens: number;
  /** How many of `inputTokens` came from the cache. Defaults to 0. */
  cachedInputTokens?: number;
  outputTokens: number;
}

/**
 * The cost of one call in whole micro-AUD, rounded to the nearest micro-dollar.
 * 1,000,000 micro-AUD = $1. Cached input tokens are charged at the cached price, the rest of
 * the input at the full input price. For example 4,369 input (4,096 cached) + 39 output
 * = 273 × 1.7 + 39 × 6.7 = 725 micro-AUD (about 0.07 cents).
 */
export function costMicroAud(tokens: TokenCounts, pricing: Pricing = AGENTAUS_PRICING): number {
  // Never trust cached > total: a bad count must not make the cost negative.
  const cached = Math.min(tokens.cachedInputTokens ?? 0, tokens.inputTokens);
  const total =
    (tokens.inputTokens - cached) * pricing.inputMicroAudPerMillionTokens +
    cached * pricing.cachedInputMicroAudPerMillionTokens +
    tokens.outputTokens * pricing.outputMicroAudPerMillionTokens;
  return Math.round(total / 1_000_000);
}

/** Turn Agentaus's token counts into our Usage, with the cost worked out. */
export function toUsage(
  raw: {
    prompt_tokens: number;
    completion_tokens: number;
    prompt_tokens_details?: { cached_tokens?: number | null } | null;
  },
  pricing: Pricing,
): Usage {
  const tokens = {
    inputTokens: raw.prompt_tokens,
    cachedInputTokens: Math.min(raw.prompt_tokens_details?.cached_tokens ?? 0, raw.prompt_tokens),
    outputTokens: raw.completion_tokens,
  };
  return { ...tokens, costMicroAud: costMicroAud(tokens, pricing) };
}

/**
 * Add up the usage of several calls, such as the tries at reading one payslip. Calls that
 * reported no usage (null) are skipped; if none reported any, the result is null.
 */
export function addUsage(...usages: (Usage | null)[]): Usage | null {
  const known = usages.filter((u): u is Usage => u !== null);
  if (known.length === 0) return null;
  return known.reduce((total, u) => ({
    inputTokens: total.inputTokens + u.inputTokens,
    cachedInputTokens: total.cachedInputTokens + u.cachedInputTokens,
    outputTokens: total.outputTokens + u.outputTokens,
    costMicroAud: total.costMicroAud + u.costMicroAud,
  }));
}
