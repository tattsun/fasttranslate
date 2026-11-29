/**
 * Translation cache: in-memory LRU in front of IndexedDB (extension origin).
 * Keys are SHA-256 hashes of (provider, model, target, prompt version, source),
 * so source text is never stored as a key. Entries expire after TTL_MS.
 */
import { openDb, reqP, txDone } from './idb';

const DB_NAME = 'ft-cache';
const STORE = 'tr';
const TTL_MS = 14 * 24 * 3600 * 1000;
const MAX_ENTRIES = 40_000;
const MEMORY_MAX = 4_000;

type Entry = { k: string; v: string; ts: number };

const memory = new Map<string, string>();
let pending: Entry[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbPromise ??= openDb(DB_NAME, 1, (d) => {
    const s = d.createObjectStore(STORE, { keyPath: 'k' });
    s.createIndex('ts', 'ts');
  }).catch((e) => {
    dbPromise = null;
    throw e;
  });
  return dbPromise;
}

function remember(k: string, v: string): void {
  memory.delete(k);
  memory.set(k, v);
  if (memory.size > MEMORY_MAX) memory.delete(memory.keys().next().value!);
}

export async function cacheKey(...parts: string[]): Promise<string> {
  const data = new TextEncoder().encode(parts.join('\u0001'));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  let s = '';
  for (let i = 0; i < 18; i++) s += String.fromCharCode(digest[i]!);
  return btoa(s);
}

export async function getMany(keys: string[]): Promise<(string | undefined)[]> {
  const out: (string | undefined)[] = keys.map((k) => memory.get(k));
  const missing = keys.map((k, i) => (out[i] === undefined ? i : -1)).filter((i) => i >= 0);
  if (!missing.length) return out;
  try {
    const store = (await db()).transaction(STORE).objectStore(STORE);
    const now = Date.now();
    await Promise.all(
      missing.map(async (i) => {
        const e = (await reqP(store.get(keys[i]!))) as Entry | undefined;
        if (e && now - e.ts < TTL_MS) {
          out[i] = e.v;
          remember(e.k, e.v);
        }
      }),
    );
  } catch {
    /* cache is best-effort */
  }
  return out;
}

/** @param persist false for incognito tabs: memory only, never written to disk. */
export function put(k: string, v: string, persist: boolean): void {
  remember(k, v);
  if (!persist) return;
  pending.push({ k, v, ts: Date.now() });
  flushTimer ??= setTimeout(flush, 400);
}

async function flush(): Promise<void> {
  flushTimer = null;
  const batch = pending;
  pending = [];
  if (!batch.length) return;
  try {
    const tx = (await db()).transaction(STORE, 'readwrite');
    const s = tx.objectStore(STORE);
    for (const e of batch) s.put(e);
    await txDone(tx);
  } catch {
    /* best-effort */
  }
}

export async function clear(): Promise<void> {
  memory.clear();
  pending = [];
  const tx = (await db()).transaction(STORE, 'readwrite');
  tx.objectStore(STORE).clear();
  await txDone(tx);
}

export async function count(): Promise<number> {
  return reqP((await db()).transaction(STORE).objectStore(STORE).count());
}

/** Drop expired entries and enforce the size cap (oldest first). */
export async function prune(): Promise<void> {
  try {
    const d = await db();
    const total = await reqP(d.transaction(STORE).objectStore(STORE).count());
    let excess = Math.max(0, total - MAX_ENTRIES);
    const cutoff = Date.now() - TTL_MS;
    const tx = d.transaction(STORE, 'readwrite');
    const cursorReq = tx.objectStore(STORE).index('ts').openCursor();
    cursorReq.onsuccess = () => {
      const c = cursorReq.result;
      if (!c) return;
      if ((c.value as Entry).ts < cutoff || excess > 0) {
        c.delete();
        excess--;
        c.continue();
      }
    };
    await txDone(tx);
  } catch {
    /* best-effort */
  }
}
