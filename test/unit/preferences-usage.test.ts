import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  pagePrompt,
  preferencesBlock,
  preferencesFor,
  preferencesFrom,
  preferencesKey,
  registerRule,
  selectionPrompt,
} from '../../src/background/prompt';
import { parseGlossary, relevantEntries } from '../../src/shared/glossary';
import { costOf, priceOf } from '../../src/shared/pricing';
import { NO_REGISTER, registerFor } from '../../src/shared/registers';
import { normalizeSettings } from '../../src/shared/settings';
import { formatUsd, monthKey, normalizeUsage, summarize, USAGE_KEY } from '../../src/shared/usage';

describe('glossary', () => {
  it('parses fixed translations, keep-as-is terms, comments and separators', () => {
    const g = parseGlossary(
      ['# product names', 'Kubernetes', 'pull request = プルリクエスト', 'sign in => ログイン', 'merge → マージ', 'tab\tタブ', '  ', 'a = b = c'].join('\n'),
    );
    expect(g).toEqual([
      { src: 'Kubernetes', dst: '' },
      { src: 'pull request', dst: 'プルリクエスト' },
      { src: 'sign in', dst: 'ログイン' },
      { src: 'merge', dst: 'マージ' },
      { src: 'tab', dst: 'タブ' },
      { src: 'a', dst: 'b = c' },
    ]);
  });

  it('ignores duplicates (case-insensitive) and entries without a source term', () => {
    expect(parseGlossary('Foo = 1\nfoo = 2\n= nothing')).toEqual([{ src: 'Foo', dst: '1' }]);
  });

  it('keeps only entries that occur in the text, ignoring markup tokens and escapes', () => {
    const g = parseGlossary('pull request = PR\nAT&T\nKubernetes\nDocker');
    const hits = relevantEntries(g, ['Open a <g0>pull</g0> Request', 'Call AT&amp;T today', 'kubernetes rocks']);
    expect(hits.map((e) => e.src)).toEqual(['pull request', 'AT&T', 'Kubernetes']);
  });
});

describe('translation preferences', () => {
  const prefs = preferencesFrom({ customInstructions: '  Use a casual tone.  ', glossary: 'Kubernetes\npull request = プルリクエスト' });

  it('adds nothing to the prompts when no preferences are set', () => {
    const none = preferencesFrom({ customInstructions: ' ', glossary: '' });
    expect(preferencesBlock(none, 'Japanese')).toBe('');
    expect(preferencesKey(none)).toBe('');
    expect(pagePrompt('Japanese', preferencesBlock(none, 'Japanese'))).toBe(pagePrompt('Japanese'));
  });

  it('sends only the glossary terms that occur in the batch', () => {
    const block = preferencesBlock(preferencesFor(prefs, ['Send a pull request']), 'Japanese');
    expect(block).toContain('"pull request" → "プルリクエスト"');
    expect(block).not.toContain('Kubernetes');
    expect(block).toContain('Use a casual tone.');
    expect(pagePrompt('Japanese', block).endsWith(block)).toBe(true);
    expect(selectionPrompt('Japanese', block).endsWith(block)).toBe(true);
  });

  it('marks keep-as-is terms and keeps the output-format rules authoritative', () => {
    const block = preferencesBlock(preferencesFor(prefs, ['Kubernetes 1.40']), 'Japanese');
    expect(block).toContain('"Kubernetes" → keep unchanged');
    expect(block).toContain('never change the required output format');
  });

  it('gives each segment a cache variant that depends only on what applies to it', () => {
    const glossaryOnly = preferencesFrom({ customInstructions: '', glossary: 'Kubernetes' });
    expect(preferencesKey(preferencesFor(glossaryOnly, ['Hello world']))).toBe('');
    expect(preferencesKey(preferencesFor(glossaryOnly, ['Kubernetes'])).length).toBeGreaterThan(0);
    const edited = preferencesFrom({ customInstructions: '', glossary: 'Kubernetes = K8s' });
    expect(preferencesKey(preferencesFor(edited, ['Kubernetes']))).not.toBe(preferencesKey(preferencesFor(glossaryOnly, ['Kubernetes'])));
  });

  it('bounds stored preferences', () => {
    const s = normalizeSettings({ customInstructions: 'x'.repeat(5000), glossary: 42 });
    expect(s.customInstructions.length).toBe(2000);
    expect(s.glossary).toBe('');
  });
});

describe('sentence style', () => {
  it('defaults to the polite style for Japanese and Korean, and to none elsewhere', () => {
    expect(registerFor('ja', {})).toBe('polite');
    expect(registerFor('ko', {})).toBe('formal');
    expect(registerFor('en', {})).toBe(NO_REGISTER);
    expect(registerFor('fr', { fr: 'plain' })).toBe(NO_REGISTER);
  });

  it('uses the stored choice, including "none", and ignores invalid ones', () => {
    expect(registerFor('ja', { ja: 'plain' })).toBe('plain');
    expect(registerFor('ja', { ja: NO_REGISTER })).toBe(NO_REGISTER);
    expect(registerFor('ja', { ja: 'formal' })).toBe('polite'); // a Korean style
    expect(registerFor('ko', { ja: 'plain' })).toBe('formal');
  });

  it('keeps only valid choices in stored settings', () => {
    const raw = JSON.parse('{"registers": {"ja": "plain", "ko": "nope", "en": "plain", "__proto__": "plain", "toString": "none"}}');
    expect(normalizeSettings(raw).registers).toEqual({ ja: 'plain' });
    expect(normalizeSettings({ registers: 'ja' }).registers).toEqual({});
    expect(normalizeSettings({}).registers).toEqual({});
  });

  it('pins the style in both prompts, and adds nothing when there is none', () => {
    const ja = registerRule('ja', 'polite');
    expect(ja).toContain('です/ます');
    expect(registerRule('ja', 'plain')).toContain('だ/である');
    expect(registerRule('ko', 'polite')).toContain('해요');
    expect(registerRule('ja', NO_REGISTER)).toBe('');
    expect(registerRule('en', NO_REGISTER)).toBe('');
    expect(pagePrompt('Japanese', '', '')).toBe(pagePrompt('Japanese'));

    const block = preferencesBlock(preferencesFrom({ customInstructions: 'Be brief.', glossary: '' }), 'Japanese');
    const page = pagePrompt('Japanese', block, ja);
    expect(page).toContain(`- ${ja}`);
    expect(page).toContain('never switch styles between lines');
    expect(page.endsWith(block)).toBe(true);
    const selection = selectionPrompt('Japanese', block, ja);
    expect(selection).toContain(ja);
    expect(selection).not.toContain('separate requests');
    expect(selection.endsWith(block)).toBe(true);
  });
});

describe('pricing', () => {
  it('knows the default models and snapshot / router names', () => {
    expect(priceOf('claude-haiku-5-5')).toEqual([0.1, 0.5]);
    expect(priceOf('gpt-6-luna')).toEqual([0.1, 0.5]);
    expect(priceOf('claude-haiku-4-5-20251001')).toEqual([1, 5]);
    expect(priceOf('gpt-4o-2024-08-06')).toEqual([2.5, 10]);
    expect(priceOf('gpt-4o-mini')).toEqual([0.15, 0.6]);
    expect(priceOf('anthropic/claude-sonnet-5-5')).toEqual([2, 10]);
    expect(priceOf('gemma3:12b')).toBeNull();
    expect(priceOf('claude-opus-5-6')).toEqual([4, 20]);
    expect(priceOf('claude-sonnet-5-6')).toEqual([2, 10]);
    expect(priceOf('claude-opus-9')).toBeNull(); // unknown future model: no guess
  });
  it('computes cost per million tokens', () => {
    expect(costOf('claude-sonnet-5-5', 1_000_000, 100_000)).toBeCloseTo(3);
    expect(costOf('local-model', 10, 10)).toBeNull();
  });
});

describe('usage summaries', () => {
  it('normalizes untrusted stored data', () => {
    const u = normalizeUsage({ months: { '2026-12': { models: { 'anthropic|claude-haiku-5-5': { req: 2, in: -5, out: '7' } }, cached: 3 }, bad: {} } });
    expect(u).toEqual({ months: { '2026-12': { models: { 'anthropic|claude-haiku-5-5': { req: 2, in: 0, out: 0 } }, cached: 3, translated: 0 } } });
  });
  it('totals priced and unpriced models separately', () => {
    const s = summarize({
      models: {
        'anthropic|claude-sonnet-5-5': { req: 3, in: 1_000_000, out: 100_000 },
        'custom|gemma3:12b': { req: 2, in: 500, out: 500 },
      },
      cached: 0,
      translated: 0,
    });
    expect(s).toMatchObject({ req: 5, tokens: 1_101_000, priced: true, unpriced: true });
    expect(s.cost).toBeCloseTo(3);
  });
  it('formats small amounts', () => {
    expect(formatUsd(0.001, 'en')).toBe('<$0.01');
    expect(formatUsd(1.234, 'en')).toBe('$1.23');
  });
});

describe('usage recording (service worker)', () => {
  let store: Record<string, unknown>;
  let writes = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    store = {};
    writes = 0;
    (globalThis as Record<string, unknown>)['chrome'] = {
      storage: {
        local: {
          get: async (k: string) => (k in store ? { [k]: structuredClone(store[k]) } : {}),
          set: async (o: Record<string, unknown>) => {
            writes++;
            Object.assign(store, structuredClone(o));
          },
          remove: async (k: string) => void delete store[k],
        },
      },
    };
  });
  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as Record<string, unknown>)['chrome'];
  });

  it('batches updates into one write and adds to what is stored', async () => {
    const usage = await import('../../src/background/usage');
    const month = monthKey();
    store[USAGE_KEY] = { months: { [month]: { models: { 'anthropic|claude-haiku-5-5': { req: 1, in: 100, out: 50 } }, cached: 1, translated: 1 } } };
    usage.recordRequest('anthropic', 'claude-haiku-5-5', 10, 5);
    usage.recordRequest('anthropic', 'claude-haiku-5-5', 10, 5);
    usage.recordRequest('openai', 'gpt-6-luna', 7, 3);
    usage.recordSegments(4, 6);
    await vi.advanceTimersByTimeAsync(1100);
    expect(writes).toBe(1);
    expect(normalizeUsage(store[USAGE_KEY]).months[month]).toEqual({
      models: {
        'anthropic|claude-haiku-5-5': { req: 3, in: 120, out: 60 },
        'openai|gpt-6-luna': { req: 1, in: 7, out: 3 },
      },
      cached: 5,
      translated: 7,
    });
  });

  it('keeps only the most recent months', async () => {
    const usage = await import('../../src/background/usage');
    const months: Record<string, unknown> = {};
    for (let y = 2001; y <= 2020; y++) months[`${y}-01`] = { models: {}, cached: 1, translated: 0 };
    store[USAGE_KEY] = { months };
    usage.recordSegments(1, 0);
    await vi.advanceTimersByTimeAsync(1100);
    const kept = Object.keys(normalizeUsage(store[USAGE_KEY]).months).sort();
    expect(kept.length).toBe(13);
    expect(kept.at(-1)).toBe(monthKey());
  });

  it('reset drops pending and stored counts', async () => {
    const usage = await import('../../src/background/usage');
    store[USAGE_KEY] = { months: { [monthKey()]: { models: {}, cached: 9, translated: 9 } } };
    usage.recordSegments(1, 1);
    await usage.resetUsage();
    await vi.advanceTimersByTimeAsync(1100);
    expect(store[USAGE_KEY]).toBeUndefined();
  });
});
