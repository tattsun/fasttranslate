/**
 * Records token usage per month and model (see shared/usage.ts). Updates are
 * batched in memory and merged into storage one write at a time, so concurrent
 * requests never overwrite each other's counts.
 */
import type { ProviderId } from '../shared/settings';
import { emptyMonth, modelKey, monthKey, normalizeUsage, USAGE_KEY, USAGE_MONTHS, type UsageData } from '../shared/usage';

let pending: UsageData = { months: {} };
let dirty = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let chain: Promise<void> = Promise.resolve();

function month() {
  const k = monthKey();
  return (pending.months[k] ??= emptyMonth());
}

function schedule(): void {
  dirty = true;
  timer ??= setTimeout(() => {
    timer = null;
    chain = chain.then(flush, flush);
  }, 1000);
}

export function recordRequest(provider: ProviderId, model: string, inputTokens: number, outputTokens: number): void {
  const m = month();
  const u = (m.models[modelKey(provider, model)] ??= { req: 0, in: 0, out: 0 });
  u.req++;
  u.in += Math.max(0, inputTokens || 0);
  u.out += Math.max(0, outputTokens || 0);
  schedule();
}

export function recordSegments(cached: number, translated: number): void {
  if (!cached && !translated) return;
  const m = month();
  m.cached += cached;
  m.translated += translated;
  schedule();
}

async function flush(): Promise<void> {
  if (!dirty) return;
  const batch = pending;
  pending = { months: {} };
  dirty = false;
  try {
    const got = await chrome.storage.local.get(USAGE_KEY);
    const data = normalizeUsage(got[USAGE_KEY]);
    for (const [k, add] of Object.entries(batch.months)) {
      const m = (data.months[k] ??= emptyMonth());
      m.cached += add.cached;
      m.translated += add.translated;
      for (const [mk, u] of Object.entries(add.models)) {
        const cur = (m.models[mk] ??= { req: 0, in: 0, out: 0 });
        cur.req += u.req;
        cur.in += u.in;
        cur.out += u.out;
      }
    }
    for (const old of Object.keys(data.months).sort().slice(0, -USAGE_MONTHS)) delete data.months[old];
    await chrome.storage.local.set({ [USAGE_KEY]: data });
  } catch (e) {
    console.warn('usage: could not save', e);
  }
}

export async function resetUsage(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  pending = { months: {} };
  dirty = false;
  chain = chain.catch(() => {}).then(() => chrome.storage.local.remove(USAGE_KEY));
  await chain;
}
