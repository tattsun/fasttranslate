/**
 * Token usage counters, kept on this device only (chrome.storage.local) and
 * aggregated per calendar month and model. No URLs, text or timestamps of
 * individual requests are recorded. Written by the service worker
 * (background/usage.ts); read by the options page and the popup.
 */
import { costOf } from './pricing';
import type { ProviderId } from './settings';

export const USAGE_KEY = 'usage';
/** Months kept (the current one and the previous twelve). */
export const USAGE_MONTHS = 13;

export interface ModelUsage {
  /** API requests that completed. */
  req: number;
  in: number;
  out: number;
}

export interface MonthUsage {
  /** Keyed by modelKey(provider, model). */
  models: Record<string, ModelUsage>;
  /** Segments served from the translation cache (no API call). */
  cached: number;
  /** Segments translated through the API. */
  translated: number;
}

export interface UsageData {
  /** Keyed by "YYYY-MM" (local time). */
  months: Record<string, MonthUsage>;
}

export function monthKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function modelKey(provider: ProviderId, model: string): string {
  return `${provider}|${model}`;
}

export function splitModelKey(key: string): { provider: ProviderId; model: string } {
  const at = key.indexOf('|');
  const p = key.slice(0, at);
  return { provider: p === 'openai' || p === 'custom' ? p : 'anthropic', model: key.slice(at + 1) };
}

export function emptyMonth(): MonthUsage {
  return { models: {}, cached: 0, translated: 0 };
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

export function normalizeUsage(raw: unknown): UsageData {
  const out: UsageData = { months: {} };
  const months = (raw as UsageData | undefined)?.months;
  if (!months || typeof months !== 'object') return out;
  for (const [k, m] of Object.entries(months)) {
    if (!/^\d{4}-\d{2}$/.test(k) || !m || typeof m !== 'object') continue;
    const month = emptyMonth();
    month.cached = count(m.cached);
    month.translated = count(m.translated);
    for (const [mk, u] of Object.entries(m.models ?? {})) {
      if (!mk.includes('|') || !u || typeof u !== 'object') continue;
      month.models[mk] = { req: count(u.req), in: count(u.in), out: count(u.out) };
    }
    out.months[k] = month;
  }
  return out;
}

export async function getUsage(): Promise<UsageData> {
  const got = await chrome.storage.local.get(USAGE_KEY);
  return normalizeUsage(got[USAGE_KEY]);
}

export function onUsageChanged(cb: (u: UsageData) => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[USAGE_KEY]) cb(normalizeUsage(changes[USAGE_KEY].newValue));
  });
}

export interface MonthSummary {
  req: number;
  tokens: number;
  /** Estimated USD for the models with a known price (0 if none). */
  cost: number;
  /** Some usage is on models without a known price (local / other vendors). */
  unpriced: boolean;
  /** At least one model has a known price. */
  priced: boolean;
}

export function summarize(m: MonthUsage | undefined): MonthSummary {
  const s: MonthSummary = { req: 0, tokens: 0, cost: 0, unpriced: false, priced: false };
  if (!m) return s;
  for (const [k, u] of Object.entries(m.models)) {
    s.req += u.req;
    s.tokens += u.in + u.out;
    const c = costOf(splitModelKey(k).model, u.in, u.out);
    if (c === null) s.unpriced = true;
    else {
      s.cost += c;
      s.priced = true;
    }
  }
  return s;
}

/** "$0.42", or "<$0.01" for tiny non-zero amounts. */
export function formatUsd(v: number, locale?: string): string {
  if (v > 0 && v < 0.01) return `<${formatUsd(0.01, locale)}`;
  return new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
}

/** "1.2M", "34K" (locale-aware compact notation). */
export function formatTokens(v: number, locale?: string): string {
  return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(v);
}
