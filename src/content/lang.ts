/**
 * "Is this text already in the target language?" — decided locally so that
 * nothing already readable is sent to the API. Script statistics answer most
 * cases instantly; Chrome's built-in language detector (CLD) settles the rest.
 */
import { primaryTag } from '../shared/languages';

const SCRIPTS = {
  kana: /[぀-ヿㇰ-ㇿｦ-ﾟ]/gu,
  han: /\p{Script=Han}/gu,
  hangul: /\p{Script=Hangul}/gu,
  cyrillic: /\p{Script=Cyrillic}/gu,
  arabic: /\p{Script=Arabic}/gu,
  thai: /\p{Script=Thai}/gu,
  devanagari: /\p{Script=Devanagari}/gu,
  latin: /\p{Script=Latin}/gu,
  letter: /\p{L}/gu,
};

const count = (s: string, re: RegExp) => s.match(re)?.length ?? 0;

/** true = already target, false = needs translation, null = can't tell from the script alone. */
export function scriptVerdict(text: string, target: string): boolean | null {
  const letters = count(text, SCRIPTS.letter);
  if (!letters) return true;
  const ratio = (re: RegExp) => count(text, re) / letters;
  switch (primaryTag(target)) {
    case 'ja': {
      if (count(text, SCRIPTS.kana) > 0) return true;
      const han = ratio(SCRIPTS.han);
      if (han > 0.5) return null; // kanji-only: Japanese or Chinese
      return false;
    }
    case 'zh': {
      if (count(text, SCRIPTS.kana) > 0) return false;
      const han = ratio(SCRIPTS.han);
      return han > 0.5 ? true : false;
    }
    case 'ko':
      return ratio(SCRIPTS.hangul) > 0.3;
    case 'ru':
    case 'uk':
      return ratio(SCRIPTS.cyrillic) > 0.5 ? (text.length < 40 ? true : null) : false;
    case 'ar':
      return ratio(SCRIPTS.arabic) > 0.5;
    case 'th':
      return ratio(SCRIPTS.thai) > 0.5;
    case 'hi':
      return ratio(SCRIPTS.devanagari) > 0.5;
    default:
      // Latin-script targets: non-Latin text definitely needs translating.
      return ratio(SCRIPTS.latin) < 0.5 ? false : null;
  }
}

export async function detect(text: string): Promise<string | null> {
  try {
    const r = await chrome.i18n.detectLanguage(text);
    const top = r.languages[0];
    if (!r.isReliable || !top || top.percentage < 70) return null;
    return top.language;
  } catch {
    return null;
  }
}

function sameLang(detected: string, target: string): boolean {
  const d = detected.toLowerCase();
  const t = target.toLowerCase();
  if (primaryTag(d) !== primaryTag(t)) return false;
  // zh-TW vs zh-CN etc. count as different only when both sides are explicit.
  return !(d.includes('-') && t.includes('-') && d !== t);
}

export interface LangContext {
  target: string;
  /** Page as a whole is already in the target language (decides short ambiguous strings). */
  pageIsTarget: boolean;
}

export async function isAlreadyTarget(text: string, ctx: LangContext): Promise<boolean> {
  const v = scriptVerdict(text, ctx.target);
  if (v !== null) return v;
  if (text.length < 24) return ctx.pageIsTarget;
  const d = await detect(text);
  return d ? sameLang(d, ctx.target) : ctx.pageIsTarget;
}

/** Decide whether the page as a whole is already in the target language. */
export async function pageIsInTarget(target: string): Promise<boolean> {
  const declared = document.documentElement.lang;
  const sample = (document.body?.innerText ?? '').slice(0, 3000);
  const d = sample.length > 40 ? await detect(sample) : null;
  if (d) return sameLang(d, target);
  if (declared) return sameLang(declared, target);
  const v = scriptVerdict(sample, target);
  return v === true;
}
