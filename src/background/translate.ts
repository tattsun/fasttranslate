import { findLanguage } from '../shared/languages';
import type { SourceText } from '../shared/messages';
import { NO_REGISTER, registerFor } from '../shared/registers';
import type { Settings } from '../shared/settings';
import * as cache from './cache';
import { JsonObjectStream } from './jsonl';
import {
  maxTokensFor,
  pagePrompt,
  pageUserMessage,
  preferencesBlock,
  preferencesFor,
  preferencesFrom,
  preferencesKey,
  PROMPT_VERSION,
  registerRule,
  selectionPrompt,
} from './prompt';
import { AbortedError, streamCompletion, TranslateError } from './providers';
import { getApiKey } from './secrets';
import { recordRequest, recordSegments } from './usage';

/** Global cap on simultaneous API requests across all tabs (per-tab limits live in the content script). */
class Semaphore {
  private active = 0;
  private waiters: Array<() => void> = [];
  constructor(private readonly max: number) {}

  async acquire(signal: AbortSignal): Promise<() => void> {
    if (signal.aborted) throw new AbortedError();
    if (this.active >= this.max) {
      await new Promise<void>((resolve, reject) => {
        const go = () => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        };
        const onAbort = () => {
          this.waiters = this.waiters.filter((w) => w !== go);
          reject(new AbortedError());
        };
        this.waiters.push(go);
        signal.addEventListener('abort', onAbort, { once: true });
      });
    }
    this.active++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active--;
      this.waiters.shift()?.();
    };
  }
}

const semaphore = new Semaphore(10);

export interface BatchContext {
  settings: Settings;
  signal: AbortSignal;
  /** false for incognito tabs: never write the cache to disk. */
  persist: boolean;
  /** Skip cache reads (used when re-requesting a segment whose markup came back broken). */
  fresh: boolean;
  onResult: (index: number, text: string) => void;
}

function plausible(src: string, out: string): boolean {
  if (!out.trim()) return !src.trim();
  return out.length <= src.length * 8 + 200;
}

/** Resolve what a request needs for the selected engine, or explain what is missing. */
async function endpoint(settings: Settings): Promise<{ apiKey: string; model: string; baseURL?: string; cacheScope: string }> {
  const provider = settings.provider;
  const model = settings.models[provider];
  const key = await getApiKey(provider);
  if (provider === 'custom') {
    if (!settings.customBaseUrl || !model) throw new TranslateError('bad_request', 'Set the base URL and model of the custom endpoint first.');
    return { apiKey: key ?? '', model, baseURL: settings.customBaseUrl, cacheScope: `${provider}|${settings.customBaseUrl}` };
  }
  if (!key) throw new TranslateError('no_key', 'API key is not set.');
  return { apiKey: key, model, cacheScope: provider };
}

/**
 * Translate a batch of segments. Results are delivered through ctx.onResult as
 * soon as each one is complete (cache hits immediately, the rest while the
 * response streams). Resolves with the indices that got no translation.
 */
export async function translateBatch(segs: readonly SourceText[], ctx: BatchContext): Promise<number[]> {
  const { settings } = ctx;
  const provider = settings.provider;
  const lang = findLanguage(settings.targetLang);
  const { apiKey, model, baseURL, cacheScope } = await endpoint(settings);

  const prefs = preferencesFrom(settings);
  const register = registerFor(lang.code, settings.registers);
  // Left out when unset, so languages without a sentence-style choice keep their cache keys.
  const registerPart = register === NO_REGISTER ? [] : [`register=${register}`];
  const done = new Array<boolean>(segs.length).fill(false);
  const keys = settings.cacheEnabled
    ? await Promise.all(
        segs.map(({ text, kind }) => {
          // Only the preferences that can affect this segment are part of its key, so editing
          // the glossary re-translates just the text that contains the edited terms.
          const variant = preferencesKey(preferencesFor(prefs, [text]));
          // Titles and phrases have entries of their own (see textKey); running text keeps the keys it had.
          const form = kind ? ['title'] : [];
          return cache.cacheKey(cacheScope, model, lang.code, PROMPT_VERSION, text, ...form, ...registerPart, ...(variant ? [variant] : []));
        }),
      )
    : null;

  if (keys && !ctx.fresh) {
    const hits = await cache.getMany(keys);
    hits.forEach((hit, i) => {
      if (hit !== undefined) {
        done[i] = true;
        ctx.onResult(i, hit);
      }
    });
  }

  const todo = segs.map((_, i) => i).filter((i) => !done[i]);
  recordSegments(segs.length - todo.length, 0);
  if (!todo.length) return [];

  const release = await semaphore.acquire(ctx.signal);
  try {
    const sub = todo.map((i) => segs[i]!);
    const texts = sub.map((s) => s.text);
    const parser = new JsonObjectStream((k, text) => {
      const idx = todo[k];
      if (idx === undefined || done[idx] || !plausible(segs[idx]!.text, text)) return;
      done[idx] = true;
      ctx.onResult(idx, text);
      if (keys) cache.put(keys[idx]!, text, ctx.persist);
    });
    const result = await streamCompletion(provider, {
      model,
      apiKey,
      baseURL,
      system: pagePrompt(
        lang.name,
        preferencesBlock(preferencesFor(prefs, texts), lang.name),
        registerRule(lang.code, register),
        sub.some((s) => s.kind),
      ),
      user: pageUserMessage(sub),
      maxTokens: maxTokensFor(texts),
      signal: ctx.signal,
      onText: (d) => parser.push(d),
    });
    recordRequest(provider, model, result.inputTokens, result.outputTokens);
  } finally {
    release();
  }
  const missing = todo.filter((i) => !done[i]);
  recordSegments(0, todo.length - missing.length);
  return missing;
}

export async function translateSelection(
  text: string,
  settings: Settings,
  signal: AbortSignal,
  onDelta: (d: string) => void,
): Promise<void> {
  const { apiKey, model, baseURL } = await endpoint(settings);
  const lang = findLanguage(settings.targetLang);
  const prefs = preferencesFor(preferencesFrom(settings), [text]);
  const release = await semaphore.acquire(signal);
  try {
    const result = await streamCompletion(settings.provider, {
      model,
      apiKey,
      baseURL,
      system: selectionPrompt(lang.name, preferencesBlock(prefs, lang.name), registerRule(lang.code, registerFor(lang.code, settings.registers))),
      user: text,
      maxTokens: Math.min(16_000, Math.ceil(text.length * 1.6) + 256),
      signal,
      onText: onDelta,
    });
    recordRequest(settings.provider, model, result.inputTokens, result.outputTokens);
  } finally {
    release();
  }
}

/** Minimal round trip used by the "Test" button in the options page. */
export async function testProvider(settings: Settings): Promise<{ sample: string; ms: number }> {
  const started = performance.now();
  let sample = '';
  const missing = await translateBatch([{ text: 'Hello, world! <g0>Fast</g0> translation is ready.' }], {
    settings: { ...settings, cacheEnabled: false },
    signal: AbortSignal.timeout(settings.provider === 'custom' ? 120_000 : 30_000),
    persist: false,
    fresh: true,
    onResult: (_i, t) => (sample = t),
  });
  if (missing.length) throw new TranslateError('unknown', 'The model answered, but not in the expected format.');
  return { sample: sample.replace(/<\/?[gx]\d+\/?>/g, ''), ms: Math.round(performance.now() - started) };
}
