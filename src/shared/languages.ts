export interface Language {
  /** BCP-47 code used in settings and on translated elements (`lang` attr). */
  code: string;
  /** English name, used inside the prompt. */
  name: string;
  /** Native name, shown in the UI. */
  native: string;
}

export const LANGUAGES: readonly Language[] = [
  { code: 'ja', name: 'Japanese', native: '日本語' },
  { code: 'en', name: 'English', native: 'English' },
  { code: 'zh-CN', name: 'Simplified Chinese', native: '简体中文' },
  { code: 'zh-TW', name: 'Traditional Chinese', native: '繁體中文' },
  { code: 'ko', name: 'Korean', native: '한국어' },
  { code: 'es', name: 'Spanish', native: 'Español' },
  { code: 'fr', name: 'French', native: 'Français' },
  { code: 'de', name: 'German', native: 'Deutsch' },
  { code: 'it', name: 'Italian', native: 'Italiano' },
  { code: 'pt-BR', name: 'Brazilian Portuguese', native: 'Português (Brasil)' },
  { code: 'ru', name: 'Russian', native: 'Русский' },
  { code: 'uk', name: 'Ukrainian', native: 'Українська' },
  { code: 'vi', name: 'Vietnamese', native: 'Tiếng Việt' },
  { code: 'th', name: 'Thai', native: 'ไทย' },
  { code: 'id', name: 'Indonesian', native: 'Bahasa Indonesia' },
  { code: 'tr', name: 'Turkish', native: 'Türkçe' },
  { code: 'pl', name: 'Polish', native: 'Polski' },
  { code: 'nl', name: 'Dutch', native: 'Nederlands' },
  { code: 'ar', name: 'Arabic', native: 'العربية' },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी' },
];

export function findLanguage(code: string): Language {
  return LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[1]!;
}

/** Map a browser UI locale (e.g. "ja", "pt-BR", "zh-TW") to a supported target. */
export function languageFromLocale(locale: string): string {
  const exact = LANGUAGES.find((l) => l.code.toLowerCase() === locale.toLowerCase());
  if (exact) return exact.code;
  const primary = locale.split(/[-_]/)[0]!.toLowerCase();
  if (primary === 'zh') return /tw|hk|mo|hant/i.test(locale) ? 'zh-TW' : 'zh-CN';
  if (primary === 'pt') return 'pt-BR';
  return LANGUAGES.find((l) => l.code === primary)?.code ?? 'en';
}

export function primaryTag(code: string): string {
  return code.split(/[-_]/)[0]!.toLowerCase();
}
