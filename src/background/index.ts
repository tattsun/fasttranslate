import {
  PORT_SELECTION,
  PORT_TRANSLATE,
  TEXT_KINDS,
  type PortRequest,
  type PortResponse,
  type RuntimeRequest,
  type RuntimeResponse,
  type SelectionRequest,
  type SelectionResponse,
  type TabMessage,
  type TabStatus,
} from '../shared/messages';
import { defaultSettings, getSettings, onSettingsChanged, PROVIDERS, updateSettings, type Settings } from '../shared/settings';
import * as cache from './cache';
import { AbortedError, TranslateError } from './providers';
import { deleteApiKey, initSecrets, keyStatus, migrateKeyStorage, sanitizeKey, setApiKey } from './secrets';
import { testProvider, translateBatch, translateSelection } from './translate';
import { resetUsage } from './usage';

declare const __FT_TEST__: boolean;

initSecrets();

// ---------- settings (memoized; storage is the source of truth) ----------

let settingsP: Promise<Settings> | null = null;
const currentSettings = () => (settingsP ??= getSettings());

onSettingsChanged((next, prev) => {
  settingsP = Promise.resolve(next);
  if (
    next.autoAllForeign !== prev.autoAllForeign ||
    next.autoTranslateSites.join() !== prev.autoTranslateSites.join() ||
    next.neverTranslateSites.join() !== prev.neverTranslateSites.join()
  ) {
    void syncAutoTranslate();
  }
});

// ---------- install / startup ----------

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  const got = await chrome.storage.local.get('settings');
  if (!got['settings']) await chrome.storage.local.set({ settings: defaultSettings() });
  // Nothing works until an engine is set up, so a fresh install starts on the settings page.
  if (reason === chrome.runtime.OnInstalledReason.INSTALL) void chrome.runtime.openOptionsPage();
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'ft-page', title: chrome.i18n.getMessage('menuTranslatePage'), contexts: ['page'] });
    chrome.contextMenus.create({ id: 'ft-selection', title: chrome.i18n.getMessage('menuTranslateSelection'), contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'ft-selection-replace', title: chrome.i18n.getMessage('menuReplaceSelection'), contexts: ['selection'] });
  });
  await syncAutoTranslate();
  void cache.prune();
});

chrome.runtime.onStartup.addListener(() => {
  void cache.prune();
  void syncAutoTranslate();
});

chrome.permissions.onRemoved.addListener(() => void syncAutoTranslate());

// ---------- automatic translation (least privilege: only origins the user granted) ----------

const AUTO_SCRIPT_ID = 'ft-auto';
const HOST_RE = /^(\*\.)?[a-z0-9.-]+$/i;

async function syncAutoTranslate(): Promise<void> {
  const s = await currentSettings();
  const matches: string[] = [];
  if (s.autoAllForeign && (await chrome.permissions.contains({ origins: ['*://*/*'] }))) {
    matches.push('*://*/*');
  } else {
    for (const origin of s.autoTranslateSites) {
      const pattern = `${origin}/*`;
      try {
        if (await chrome.permissions.contains({ origins: [pattern] })) matches.push(pattern);
      } catch {
        /* malformed entry */
      }
    }
  }
  const excludeMatches = s.neverTranslateSites
    .filter((h) => HOST_RE.test(h))
    .flatMap((h) => {
      const host = h.replace(/^\*\./, '');
      return [`*://${host}/*`, `*://*.${host}/*`];
    });
  await chrome.scripting.unregisterContentScripts({ ids: [AUTO_SCRIPT_ID] }).catch(() => {});
  if (!matches.length) return;
  await chrome.scripting
    .registerContentScripts([
      {
        id: AUTO_SCRIPT_ID,
        matches,
        ...(excludeMatches.length ? { excludeMatches } : {}),
        js: ['content.js'],
        css: ['content.css'],
        runAt: 'document_idle',
        allFrames: false,
        persistAcrossSessions: true,
      },
    ])
    .catch((e) => console.warn('registerContentScripts failed', e));
}

// ---------- injecting into the current tab (activeTab) ----------

async function ensureInjected(tabId: number): Promise<boolean> {
  try {
    const r = (await chrome.tabs.sendMessage(tabId, { t: 'ping' } satisfies TabMessage, { frameId: 0 })) as { ok?: boolean } | undefined;
    if (r?.ok) return false;
  } catch {
    /* not injected yet */
  }
  await chrome.scripting.insertCSS({ target: { tabId }, files: ['content.css'] });
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  return true;
}

async function runOnTab(tabId: number, message: TabMessage): Promise<unknown> {
  const fresh = await ensureInjected(tabId);
  const m: TabMessage = fresh && message.t === 'toggle' ? { t: 'start' } : message;
  return chrome.tabs.sendMessage(tabId, m, { frameId: 0 });
}

async function activeTabId(): Promise<number | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab?.id;
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  const tabId = tab?.id ?? (await activeTabId());
  if (tabId === undefined) return;
  try {
    if (command === 'toggle-translation') await runOnTab(tabId, { t: 'toggle' });
    else if (command === 'translate-selection') await runOnTab(tabId, { t: 'selection' });
    else if (command === 'translate-selection-replace') await runOnTab(tabId, { t: 'selection', replace: true });
  } catch {
    /* restricted page (chrome://, Web Store…) */
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (tab?.id === undefined) return;
  try {
    if (info.menuItemId === 'ft-page') await runOnTab(tab.id, { t: 'toggle' });
    else if (info.menuItemId === 'ft-selection') await runOnTab(tab.id, { t: 'selection', text: info.selectionText ?? '' });
    else if (info.menuItemId === 'ft-selection-replace')
      await runOnTab(tab.id, { t: 'selection', text: info.selectionText ?? '', replace: true });
  } catch {
    /* restricted page */
  }
});

// ---------- one-off messages ----------

const EXT_ORIGIN = new URL(chrome.runtime.getURL('')).origin;

/** Extension pages (popup/options) only — never content scripts or other extensions. */
function isTrusted(sender: chrome.runtime.MessageSender): boolean {
  return sender.id === chrome.runtime.id && (sender.origin === EXT_ORIGIN || (sender.url ?? '').startsWith(EXT_ORIGIN + '/'));
}

function fail(code: Extract<RuntimeResponse, { ok: false }>['code'], message: string): RuntimeResponse {
  return { ok: false, code, message };
}

async function handle(req: RuntimeRequest, sender: chrome.runtime.MessageSender): Promise<RuntimeResponse> {
  if (req.t === 'openOptions') {
    await chrome.runtime.openOptionsPage();
    return { ok: true, data: null };
  }
  if (!isTrusted(sender)) return fail('forbidden', 'Not allowed from this context.');

  switch (req.t) {
    case 'toggleTab': {
      try {
        const status = await runOnTab(req.tabId, { t: req.action });
        return { ok: true, data: status };
      } catch (e) {
        return fail('restricted', String((e as Error).message ?? e));
      }
    }
    case 'tabStatus': {
      try {
        const status = (await chrome.tabs.sendMessage(req.tabId, { t: 'status' } satisfies TabMessage, { frameId: 0 })) as TabStatus;
        return { ok: true, data: status };
      } catch {
        return { ok: true, data: null };
      }
    }
    case 'setKey': {
      const info = PROVIDERS[req.provider];
      if (!info) return fail('bad_request', 'Unknown provider');
      const key = sanitizeKey(String(req.key ?? ''), req.provider === 'custom' ? 1 : 20);
      if (!key) return fail('bad_request', 'invalid_key_format');
      if (!key.startsWith(info.keyPrefix) || (req.provider === 'openai' && key.startsWith('sk-ant-')))
        return fail('bad_request', 'wrong_provider');
      await setApiKey(req.provider, key, (await currentSettings()).keyStorage);
      return { ok: true, data: await keyStatus() };
    }
    case 'deleteKey':
      await deleteApiKey(req.provider);
      return { ok: true, data: await keyStatus() };
    case 'keyStatus':
      return { ok: true, data: await keyStatus() };
    case 'testKey': {
      const s = await currentSettings();
      try {
        return { ok: true, data: await testProvider({ ...s, provider: req.provider }) };
      } catch (e) {
        if (e instanceof TranslateError) return fail(e.code, e.message);
        return fail('unknown', String((e as Error).message ?? e));
      }
    }
    case 'setKeyStorage':
      await updateSettings({ keyStorage: req.mode });
      await migrateKeyStorage(req.mode);
      return { ok: true, data: await keyStatus() };
    case 'clearCache':
      await cache.clear();
      return { ok: true, data: 0 };
    case 'cacheStats':
      return { ok: true, data: await cache.count() };
    case 'resetUsage':
      await resetUsage();
      return { ok: true, data: null };
    case 'syncAutoTranslate':
      await syncAutoTranslate();
      return { ok: true, data: null };
  }
  return fail('bad_request', 'Unknown request');
}

chrome.runtime.onMessage.addListener((req: RuntimeRequest, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !req || typeof req !== 'object') return;
  handle(req, sender).then(sendResponse, (e) => sendResponse(fail('unknown', String((e as Error)?.message ?? e))));
  return true;
});

// ---------- streaming ports from content scripts ----------

const MAX_SEGS = 100;
const MAX_SEG_CHARS = 12_000;
const MAX_BATCH_CHARS = 40_000;

function validBatch(m: PortRequest): m is Extract<PortRequest, { t: 'batch' }> {
  if (m.t !== 'batch' || !Number.isInteger(m.id) || !Array.isArray(m.segs)) return false;
  if (!m.segs.length || m.segs.length > MAX_SEGS) return false;
  let total = 0;
  for (const s of m.segs) {
    if (typeof s?.text !== 'string' || s.text.length > MAX_SEG_CHARS) return false;
    if (s.kind !== undefined && !TEXT_KINDS.includes(s.kind)) return false;
    total += s.text.length;
  }
  return total <= MAX_BATCH_CHARS;
}

function errorPayload(e: unknown): { code: TranslateError['code']; message: string } {
  if (e instanceof TranslateError) return { code: e.code, message: e.message };
  return { code: 'unknown', message: String((e as Error)?.message ?? e) };
}

function onTranslatePort(port: chrome.runtime.Port): void {
  const controllers = new Map<number, AbortController>();
  const persist = !port.sender?.tab?.incognito;
  let closed = false;
  port.onDisconnect.addListener(() => {
    closed = true;
    for (const c of controllers.values()) c.abort();
    controllers.clear();
  });
  const post = (m: PortResponse) => {
    if (closed) return;
    try {
      port.postMessage(m);
    } catch {
      closed = true;
    }
  };
  port.onMessage.addListener(async (m: PortRequest) => {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'cancel') {
      controllers.get(m.id)?.abort();
      return;
    }
    if (!validBatch(m)) return;
    const ac = new AbortController();
    controllers.set(m.id, ac);
    try {
      const missing = await translateBatch(m.segs, {
        settings: await currentSettings(),
        signal: ac.signal,
        persist,
        fresh: m.fresh === true,
        onResult: (i, text) => post({ t: 'res', id: m.id, i, text }),
      });
      post({ t: 'end', id: m.id, missing });
    } catch (e) {
      if (!(e instanceof AbortedError) && !ac.signal.aborted) post({ t: 'err', id: m.id, ...errorPayload(e) });
    } finally {
      controllers.delete(m.id);
    }
  });
}

function onSelectionPort(port: chrome.runtime.Port): void {
  const ac = new AbortController();
  let closed = false;
  port.onDisconnect.addListener(() => {
    closed = true;
    ac.abort();
  });
  const post = (m: SelectionResponse) => {
    if (!closed) port.postMessage(m);
  };
  port.onMessage.addListener(async (m: SelectionRequest) => {
    if (m?.t !== 'sel' || typeof m.text !== 'string' || !m.text.trim() || m.text.length > 6000) return;
    try {
      await translateSelection(m.text, await currentSettings(), ac.signal, (d) => post({ t: 'delta', text: d }));
      post({ t: 'done' });
    } catch (e) {
      if (!(e instanceof AbortedError) && !ac.signal.aborted) post({ t: 'err', ...errorPayload(e) });
    }
  });
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.sender?.id !== chrome.runtime.id) {
    port.disconnect();
    return;
  }
  if (port.name === PORT_TRANSLATE) onTranslatePort(port);
  else if (port.name === PORT_SELECTION) onSelectionPort(port);
  else port.disconnect();
});

// Test builds only: lets the e2e harness drive the extension without clicking browser chrome.
if (__FT_TEST__) {
  (globalThis as Record<string, unknown>)['__ft'] = { runOnTab, syncAutoTranslate };
}
