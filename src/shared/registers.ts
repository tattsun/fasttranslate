/**
 * Sentence styles (politeness registers) for target languages where every sentence has to
 * pick one: Japanese です・ます vs だ・である, Korean 합니다 / 해요 / 한다. A page is translated
 * in many independent requests, so leaving the choice to the model mixes styles on long pages.
 * The prompt wording for each style lives in background/prompt.ts.
 */

/** Ask for no particular style: the model (or the user's custom instructions) decides. */
export const NO_REGISTER = 'none';

export interface RegisterChoice {
  id: string;
  /** Native name of the style, shown as is in every UI language. */
  label: string;
}

export const REGISTERS: Readonly<Record<string, { default: string; options: readonly RegisterChoice[] }>> = {
  ja: {
    default: 'polite',
    options: [
      { id: 'polite', label: 'です・ます調' },
      { id: 'plain', label: 'だ・である調' },
    ],
  },
  ko: {
    default: 'formal',
    options: [
      { id: 'formal', label: '합니다체' },
      { id: 'polite', label: '해요체' },
      { id: 'plain', label: '한다체' },
    ],
  },
};

/** The styles to choose from for `lang`, or undefined if the language has no such choice. */
export function registersOf(lang: string): (typeof REGISTERS)[string] | undefined {
  return Object.hasOwn(REGISTERS, lang) ? REGISTERS[lang] : undefined;
}

export function isRegister(lang: string, id: unknown): id is string {
  const r = registersOf(lang);
  return !!r && (id === NO_REGISTER || r.options.some((o) => o.id === id));
}

/** The style to ask for when translating into `lang`; NO_REGISTER for languages without a choice. */
export function registerFor(lang: string, chosen: Readonly<Record<string, string>>): string {
  const r = registersOf(lang);
  if (!r) return NO_REGISTER;
  const c = Object.hasOwn(chosen, lang) ? chosen[lang] : undefined;
  return isRegister(lang, c) ? c : r.default;
}
