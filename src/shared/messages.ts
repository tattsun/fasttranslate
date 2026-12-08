import type { ProviderId, KeyStorage } from './settings';

export const PORT_TRANSLATE = 'ft-translate';
export const PORT_SELECTION = 'ft-selection';

export type ErrorCode =
  | 'no_key'
  | 'auth'
  | 'rate_limit'
  | 'network'
  | 'refusal'
  | 'bad_request'
  | 'overloaded'
  | 'unknown';

/** Errors after which retrying with the same settings is pointless. */
export const FATAL_ERRORS: ReadonlySet<ErrorCode> = new Set(['no_key', 'auth', 'bad_request', 'refusal']);

// ---- Content script <-> service worker (long-lived port) ----
export type PortRequest =
  | { t: 'batch'; id: number; segs: string[]; fresh?: boolean }
  | { t: 'cancel'; id: number };

export type PortResponse =
  | { t: 'res'; id: number; i: number; text: string }
  | { t: 'end'; id: number; missing: number[] }
  | { t: 'err'; id: number; code: ErrorCode; message: string };

export type SelectionRequest = { t: 'sel'; text: string };
export type SelectionResponse =
  | { t: 'delta'; text: string }
  | { t: 'done' }
  | { t: 'err'; code: ErrorCode; message: string };

// ---- Messages to the content script (chrome.tabs.sendMessage) ----
export type TabMessage =
  | { t: 'ping' }
  | { t: 'start' }
  | { t: 'stop' }
  | { t: 'toggle' }
  | { t: 'status' }
  /** `text`: the selection as Chrome saw it (context menu), used when the page has none. `replace`: write the translation over the selection instead of showing a popup. */
  | { t: 'selection'; text?: string; replace?: boolean };

export interface TabStatus {
  active: boolean;
  total: number;
  done: number;
  pending: number;
  failed: number;
  error?: { code: ErrorCode; message: string } | undefined;
}

// ---- One-off messages to the service worker (chrome.runtime.sendMessage) ----
export type RuntimeRequest =
  // available to content scripts
  | { t: 'openOptions' }
  // extension pages only (privileged)
  | { t: 'toggleTab'; tabId: number; action: 'toggle' | 'start' | 'stop' }
  | { t: 'tabStatus'; tabId: number }
  | { t: 'setKey'; provider: ProviderId; key: string }
  | { t: 'deleteKey'; provider: ProviderId }
  | { t: 'keyStatus' }
  | { t: 'testKey'; provider: ProviderId }
  | { t: 'setKeyStorage'; mode: KeyStorage }
  | { t: 'clearCache' }
  | { t: 'cacheStats' }
  | { t: 'resetUsage' }
  | { t: 'syncAutoTranslate' };

export interface KeyInfo {
  set: boolean;
  /** Last 4 characters only, for recognition. */
  hint?: string;
}
export type KeyStatus = Record<ProviderId, KeyInfo>;

export type RuntimeResponse<T = unknown> = { ok: true; data: T } | { ok: false; code: ErrorCode | 'forbidden' | 'restricted'; message: string };
