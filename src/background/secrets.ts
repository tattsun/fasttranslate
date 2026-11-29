/**
 * API key storage. Only the service worker touches this module.
 *
 * - "persistent": the key is encrypted with AES-GCM-256. The CryptoKey is
 *   generated as NON-EXTRACTABLE and lives in the extension's own IndexedDB, so
 *   no script (not even ours) can export the raw key bytes, and content scripts
 *   / web pages cannot reach the database at all (different origin). The
 *   ciphertext lives in chrome.storage.local.
 * - "session": the key is kept only in chrome.storage.session (memory only,
 *   restricted to trusted extension contexts) and is gone when the browser closes.
 *
 * Keys are never sent back to any UI. Only a 4-character hint is exposed.
 */
import type { KeyStorage, ProviderId } from '../shared/settings';
import type { KeyStatus } from '../shared/messages';
import { openDb, reqP, txDone } from './idb';

const DB_NAME = 'ft-keystore';
const STORE = 'keys';
const MASTER_ID = 'master-v1';
const LOCAL_KEY = 'secrets_v1';
const SESSION_KEY = 'secrets_session_v1';
const PROVIDERS: ProviderId[] = ['anthropic', 'openai', 'custom'];

type Encrypted = { iv: string; ct: string };
type LocalSecrets = Partial<Record<ProviderId, Encrypted>>;
type SessionSecrets = Partial<Record<ProviderId, string>>;

const memory = new Map<ProviderId, string>();
let masterKeyPromise: Promise<CryptoKey> | null = null;

const b64 = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function masterKey(): Promise<CryptoKey> {
  masterKeyPromise ??= (async () => {
    const db = await openDb(DB_NAME, 1, (d) => d.createObjectStore(STORE));
    try {
      const existing = await reqP(db.transaction(STORE).objectStore(STORE).get(MASTER_ID));
      if (existing instanceof CryptoKey) return existing;
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(key, MASTER_ID);
      await txDone(tx);
      return key;
    } finally {
      db.close();
    }
  })().catch((e) => {
    masterKeyPromise = null;
    throw e;
  });
  return masterKeyPromise;
}

async function encrypt(provider: ProviderId, plain: string): Promise<Encrypted> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(provider) },
    await masterKey(),
    new TextEncoder().encode(plain),
  );
  return { iv: b64(iv), ct: b64(ct) };
}

async function decrypt(provider: ProviderId, enc: Encrypted): Promise<string | null> {
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(enc.iv), additionalData: new TextEncoder().encode(provider) },
      await masterKey(),
      unb64(enc.ct),
    );
    return new TextDecoder().decode(pt);
  } catch {
    return null; // tampered, or the keystore was wiped
  }
}

async function readLocal(): Promise<LocalSecrets> {
  return ((await chrome.storage.local.get(LOCAL_KEY))[LOCAL_KEY] as LocalSecrets | undefined) ?? {};
}
async function readSession(): Promise<SessionSecrets> {
  return ((await chrome.storage.session.get(SESSION_KEY))[SESSION_KEY] as SessionSecrets | undefined) ?? {};
}

export function initSecrets(): void {
  // Explicit, even though it is the default: session storage must stay out of reach of content scripts.
  chrome.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
}

export function sanitizeKey(raw: string, minLength = 20): string | null {
  const key = raw.trim();
  // Printable ASCII only, no whitespace; generous length bounds.
  if (key.length < minLength || key.length > 512 || !/^[\x21-\x7e]+$/.test(key)) return null;
  return key;
}

export async function setApiKey(provider: ProviderId, key: string, mode: KeyStorage): Promise<void> {
  await deleteApiKey(provider);
  if (mode === 'session') {
    const s = await readSession();
    s[provider] = key;
    await chrome.storage.session.set({ [SESSION_KEY]: s });
  } else {
    const l = await readLocal();
    l[provider] = await encrypt(provider, key);
    await chrome.storage.local.set({ [LOCAL_KEY]: l });
  }
  memory.set(provider, key);
}

export async function getApiKey(provider: ProviderId): Promise<string | null> {
  const cached = memory.get(provider);
  if (cached) return cached;
  const s = (await readSession())[provider];
  if (s) {
    memory.set(provider, s);
    return s;
  }
  const enc = (await readLocal())[provider];
  if (!enc) return null;
  const key = await decrypt(provider, enc);
  if (key) memory.set(provider, key);
  return key;
}

export async function deleteApiKey(provider: ProviderId): Promise<void> {
  memory.delete(provider);
  const l = await readLocal();
  if (l[provider]) {
    delete l[provider];
    await chrome.storage.local.set({ [LOCAL_KEY]: l });
  }
  const s = await readSession();
  if (s[provider]) {
    delete s[provider];
    await chrome.storage.session.set({ [SESSION_KEY]: s });
  }
}

export async function keyStatus(): Promise<KeyStatus> {
  const out = {} as KeyStatus;
  for (const p of PROVIDERS) {
    const key = await getApiKey(p);
    out[p] = key ? { set: true, hint: key.slice(-4) } : { set: false };
  }
  return out;
}

/** Move every stored key to the given storage mode. */
export async function migrateKeyStorage(mode: KeyStorage): Promise<void> {
  for (const p of PROVIDERS) {
    const key = await getApiKey(p);
    if (key) await setApiKey(p, key, mode);
  }
}
