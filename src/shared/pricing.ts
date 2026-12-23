/**
 * Standard list prices in USD per million tokens, [input, output], used only to
 * show a rough cost estimate. Checked against the providers' pricing pages on
 * PRICES_CHECKED; update this table when prices change.
 */
export const PRICES_CHECKED = '2026-12';

const PRICES: Readonly<Record<string, readonly [number, number]>> = {
  // Anthropic — https://platform.claude.com/docs/en/about-claude/pricing
  'claude-fable-5-2': [8, 40],
  'claude-fable-5-1': [10, 50],
  'claude-fable-5': [10, 50],
  'claude-opus-5-6': [4, 20],
  'claude-opus-5-5': [4, 20],
  'claude-opus-5': [5, 25],
  'claude-opus-4-8': [5, 25],
  'claude-opus-4-7': [5, 25],
  'claude-opus-4-6': [5, 25],
  'claude-sonnet-5-6': [2, 10],
  'claude-sonnet-5-5': [2, 10],
  'claude-sonnet-5': [2, 10],
  'claude-sonnet-4-6': [3, 15],
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-haiku-4-5': [1, 5],
  // OpenAI — https://developers.openai.com/api/docs/pricing (short-context rates)
  'gpt-6.2-astra': [8, 40],
  'gpt-6.2-sol': [2, 10],
  'gpt-6.1-sol': [2, 10],
  'gpt-6.1-terra': [1, 5],
  'gpt-6-astra': [10, 50],
  'gpt-6-sol': [2, 10],
  'gpt-6-luna': [0.1, 0.5],
  'gpt-5.6-sol': [4, 20],
  'gpt-5.6-terra': [2, 12],
  'gpt-5.6-luna': [0.2, 1.2],
  'gpt-5.5': [5, 30],
  'gpt-5.4': [2.5, 15],
  'gpt-5.4-mini': [0.75, 4.5],
  'gpt-5.4-nano': [0.2, 1.25],
  'gpt-5.2': [1.75, 14],
  'gpt-5.1': [1.25, 10],
  'gpt-5': [1.25, 10],
  'gpt-5-mini': [0.25, 2],
  'gpt-5-nano': [0.05, 0.4],
  'gpt-4.1': [2, 8],
  'gpt-4.1-mini': [0.4, 1.6],
  'gpt-4o': [2.5, 10],
  'gpt-4o-mini': [0.15, 0.6],
};

/**
 * Price of a model, or null if unknown (local models, other vendors). Accepts
 * dated snapshots ("gpt-4o-2024-08-06", "claude-haiku-4-5-20251001") and the
 * "anthropic/…" / "openai/…" names used by routers on compatible endpoints.
 */
export function priceOf(model: string): readonly [number, number] | null {
  const id = model
    .trim()
    .toLowerCase()
    .replace(/^(anthropic|openai)\//, '')
    .replace(/-(\d{8}|\d{4}-\d{2}-\d{2})$/, '');
  return PRICES[id] ?? null;
}

/** Estimated USD cost, or null if the model's price is unknown. */
export function costOf(model: string, inputTokens: number, outputTokens: number): number | null {
  const p = priceOf(model);
  return p ? (inputTokens * p[0] + outputTokens * p[1]) / 1e6 : null;
}
