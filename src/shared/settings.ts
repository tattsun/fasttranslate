import { languageFromLocale } from './languages';
import { isRegister } from './registers';

export type ProviderId = 'anthropic' | 'openai' | 'custom';
export type DisplayMode = 'replace' | 'bilingual';
export type KeyStorage = 'persistent' | 'session';

/**
 * Non-secret settings. Stored in chrome.storage.local and readable by the
 * content script. API keys are NEVER stored here — see background/secrets.ts.
 */
export interface Settings {
  provider: ProviderId;
  models: Record<ProviderId, string>;
  /** Base URL of a self-hosted / third-party OpenAI-compatible API (Ollama, LM Studio, vLLM, OpenRouter…). */
  customBaseUrl: string;
  targetLang: string;
  displayMode: DisplayMode;
  /** Parallel API requests per tab. */
  concurrency: number;
  cacheEnabled: boolean;
  keyStorage: KeyStorage;
  /** Origins (e.g. "https://example.com") that are translated automatically. */
  autoTranslateSites: string[];
  /** Hostnames that are never translated automatically. */
  neverTranslateSites: string[];
  /** Automatically translate every page whose language differs from targetLang. */
  autoAllForeign: boolean;
  showPill: boolean;
  /** Free-form guidance for the translator (tone, domain…), written by the user. */
  customInstructions: string;
  /** One entry per line: "term = translation", or just "term" to keep it untranslated. See shared/glossary.ts. */
  glossary: string;
  /** Sentence style per target language code (see shared/registers.ts); languages not listed use the default. */
  registers: Record<string, string>;
}

export const MAX_INSTRUCTIONS = 2000;
export const MAX_GLOSSARY = 10_000;

export const PROVIDERS: Record<
  ProviderId,
  { label: string; short: string; defaultModel: string; models: string[]; keyPrefix: string; keyRequired: boolean; consoleUrl: string }
> = {
  anthropic: {
    label: 'Anthropic (Claude)',
    short: 'Claude',
    keyRequired: true,
    defaultModel: 'claude-haiku-5-5',
    models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
    keyPrefix: 'sk-ant-',
    consoleUrl: 'https://platform.claude.com/settings/keys',
  },
  openai: {
    label: 'OpenAI (ChatGPT)',
    short: 'OpenAI',
    keyRequired: true,
    defaultModel: 'gpt-6-luna',
    models: ['gpt-6-luna', 'gpt-5.6-luna', 'gpt-6-sol'],
    keyPrefix: 'sk-',
    consoleUrl: 'https://platform.openai.com/api-keys',
  },
  custom: {
    label: 'OpenAI-compatible / Local LLM',
    short: 'Custom',
    keyRequired: false,
    defaultModel: '',
    models: ['gemma3:12b', 'qwen3:8b', 'llama3.2', 'mistral-small3.2'],
    keyPrefix: '',
    consoleUrl: '',
  },
};

/** Common OpenAI-compatible endpoints, offered as suggestions. */
export const CUSTOM_ENDPOINT_PRESETS: Array<{ label: string; url: string }> = [
  { label: 'Ollama', url: 'http://localhost:11434/v1' },
  { label: 'LM Studio', url: 'http://localhost:1234/v1' },
  { label: 'llama.cpp server', url: 'http://localhost:8080/v1' },
  { label: 'vLLM', url: 'http://localhost:8000/v1' },
  { label: 'OpenRouter', url: 'https://openrouter.ai/api/v1' },
  { label: 'Groq', url: 'https://api.groq.com/openai/v1' },
  { label: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai' },
];

/** Accepts http(s) URLs without credentials, query or fragment; returns it without a trailing slash. */
export function normalizeBaseUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.search || u.hash) return null;
    return u.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/** Plain-http endpoints that are not on this machine send page text unencrypted. */
export function isInsecureRemote(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

/** Host permission pattern for exactly this endpoint's origin (scheme, host and port). */
export function originPattern(url: string): string {
  return `${new URL(url).origin}/*`;
}

export const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:\-/@]{0,127}$/;

export function defaultSettings(): Settings {
  let locale = 'en';
  try {
    locale = chrome.i18n.getUILanguage();
  } catch {
    /* not in an extension context (tests) */
  }
  return {
    provider: 'anthropic',
    models: { anthropic: PROVIDERS.anthropic.defaultModel, openai: PROVIDERS.openai.defaultModel, custom: '' },
    customBaseUrl: '',
    targetLang: languageFromLocale(locale),
    displayMode: 'replace',
    concurrency: 6,
    cacheEnabled: true,
    keyStorage: 'persistent',
    autoTranslateSites: [],
    neverTranslateSites: [],
    autoAllForeign: false,
    showPill: true,
    customInstructions: '',
    glossary: '',
    registers: {},
  };
}

const KEY = 'settings';

export function normalizeSettings(raw: unknown): Settings {
  const d = defaultSettings();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<Settings>;
  const str = (v: unknown, fb: string) => (typeof v === 'string' && v ? v : fb);
  const strArr = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const model = (v: unknown, fb: string) => (typeof v === 'string' && MODEL_ID_RE.test(v) ? v : fb);
  return {
    provider: r.provider === 'openai' || r.provider === 'custom' ? r.provider : 'anthropic',
    models: {
      anthropic: model(r.models?.anthropic, d.models.anthropic),
      openai: model(r.models?.openai, d.models.openai),
      custom: model(r.models?.custom, ''),
    },
    customBaseUrl: typeof r.customBaseUrl === 'string' ? (normalizeBaseUrl(r.customBaseUrl) ?? '') : '',
    targetLang: str(r.targetLang, d.targetLang),
    displayMode: r.displayMode === 'bilingual' ? 'bilingual' : 'replace',
    concurrency: Math.min(8, Math.max(1, Math.round(Number(r.concurrency) || d.concurrency))),
    cacheEnabled: r.cacheEnabled !== false,
    keyStorage: r.keyStorage === 'session' ? 'session' : 'persistent',
    autoTranslateSites: strArr(r.autoTranslateSites),
    neverTranslateSites: strArr(r.neverTranslateSites),
    autoAllForeign: r.autoAllForeign === true,
    showPill: r.showPill !== false,
    customInstructions: typeof r.customInstructions === 'string' ? r.customInstructions.slice(0, MAX_INSTRUCTIONS) : '',
    glossary: typeof r.glossary === 'string' ? r.glossary.slice(0, MAX_GLOSSARY) : '',
    registers:
      r.registers && typeof r.registers === 'object'
        ? Object.fromEntries(Object.entries(r.registers).filter(([lang, id]) => isRegister(lang, id)))
        : {},
  };
}

export async function getSettings(): Promise<Settings> {
  const got = await chrome.storage.local.get(KEY);
  return normalizeSettings(got[KEY]);
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = normalizeSettings({ ...(await getSettings()), ...patch });
  await chrome.storage.local.set({ [KEY]: next });
  return next;
}

export function onSettingsChanged(cb: (s: Settings, prev: Settings) => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[KEY]) return;
    cb(normalizeSettings(changes[KEY].newValue), normalizeSettings(changes[KEY].oldValue));
  });
}

/** "https://www.example.com/path" -> "www.example.com" matches "example.com" rules too. */
export function hostMatches(hostname: string, rules: string[]): boolean {
  const h = hostname.toLowerCase();
  return rules.some((r) => {
    const rule = r.toLowerCase().replace(/^\*\./, '');
    return h === rule || h.endsWith('.' + rule);
  });
}
