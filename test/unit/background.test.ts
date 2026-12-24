import { describe, expect, it } from 'vitest';
import { JsonObjectStream } from '../../src/background/jsonl';
import { ThinkFilter } from '../../src/background/providers/compat';
import { maxTokensFor, pagePrompt, pageUserMessage } from '../../src/background/prompt';
import { scriptVerdict } from '../../src/content/lang';
import { textKey } from '../../src/shared/messages';
import { hostMatches, normalizeSettings } from '../../src/shared/settings';

function collect(chunks: string[]): Array<[number, string]> {
  const out: Array<[number, string]> = [];
  const p = new JsonObjectStream((i, t) => out.push([i, t]));
  for (const c of chunks) p.push(c);
  return out;
}

describe('JsonObjectStream', () => {
  it('emits each object as soon as it closes, across arbitrary chunk boundaries', () => {
    const text = '{"i":0,"t":"こんにちは"}\n{"i":1,"t":"a \\"quoted\\" {brace}"}\n{"i":2,"t":"x"}';
    for (let size = 1; size < 12; size++) {
      const chunks: string[] = [];
      for (let k = 0; k < text.length; k += size) chunks.push(text.slice(k, k + size));
      expect(collect(chunks)).toEqual([
        [0, 'こんにちは'],
        [1, 'a "quoted" {brace}'],
        [2, 'x'],
      ]);
    }
  });

  it('tolerates code fences, arrays, prose and malformed objects', () => {
    expect(collect(['Sure!\n```json\n[{"i":0,"t":"A"},', '{"i":"1","t":"B"}, {"i":2,"t":3}, {bad json}]\n```'])).toEqual([
      [0, 'A'],
      [1, 'B'],
    ]);
  });
});

describe('ThinkFilter', () => {
  it('drops <think> sections even when tags are split across chunks', () => {
    const input = 'a<think>hidden {"i":0,"t":"x"} stuff</think>b{"i":1}<thi' + 'nk>more</th' + 'ink>c';
    for (let size = 1; size < 10; size++) {
      let out = '';
      const f = new ThinkFilter((s) => (out += s));
      for (let k = 0; k < input.length; k += size) f.push(input.slice(k, k + size));
      f.flush();
      expect(out).toBe('ab{"i":1}c');
    }
  });
  it('passes through text that merely starts like a tag', () => {
    let out = '';
    const f = new ThinkFilter((s) => (out += s));
    f.push('x <thin');
    f.push('g> y');
    f.flush();
    expect(out).toBe('x <thing> y');
  });
});

describe('prompt helpers', () => {
  it('serializes segments as JSON lines that survive any content', () => {
    const msg = pageUserMessage([{ text: 'line\nbreak' }, { text: 'quote " and \\' }]);
    expect(msg.split('\n').map((l) => JSON.parse(l))).toEqual([
      { i: 0, t: 'line\nbreak' },
      { i: 1, t: 'quote " and \\' },
    ]);
  });
  it('says what a line is on the page, and explains that only when a line needs it', () => {
    expect(pageUserMessage([{ text: 'Fetching data', kind: 'heading' }, { text: 'Data is fetched.' }])).toBe(
      '{"i":0,"k":"heading","t":"Fetching data"}\n{"i":1,"t":"Data is fetched."}',
    );
    expect(pagePrompt('Japanese', '', '', true)).toContain('the way titles are written in Japanese');
    expect(pagePrompt('Japanese')).not.toContain('"k"');
    expect(pagePrompt('Japanese', '', '', true).replace(/ "k", when present.*/, '')).toBe(pagePrompt('Japanese'));
  });
  it('shares a translation between titles and phrases, but not with running text', () => {
    const text = 'Fetching data';
    expect(textKey({ text, kind: 'heading' })).toBe(textKey({ text, kind: 'phrase' }));
    expect(textKey({ text, kind: 'heading' })).not.toBe(textKey({ text }));
  });
  it('bounds max_tokens', () => {
    expect(maxTokensFor(['hi'])).toBeGreaterThanOrEqual(512);
    expect(maxTokensFor(['x'.repeat(100_000)])).toBe(16_000);
  });
});

describe('scriptVerdict', () => {
  it('recognizes text already in the target language', () => {
    expect(scriptVerdict('これは日本語です', 'ja')).toBe(true);
    expect(scriptVerdict('This is English', 'ja')).toBe(false);
    expect(scriptVerdict('設定', 'ja')).toBeNull(); // kanji only: could be Chinese
    expect(scriptVerdict('안녕하세요', 'ko')).toBe(true);
    expect(scriptVerdict('Hello there', 'en')).toBeNull(); // Latin: needs language ID
    expect(scriptVerdict('こんにちは', 'en')).toBe(false);
    expect(scriptVerdict('12345', 'ja')).toBe(true); // nothing to translate
  });
});

describe('settings', () => {
  it('normalizes untrusted stored values', () => {
    const s = normalizeSettings({ provider: 'evil', concurrency: 999, models: { anthropic: 'bad model id with spaces' } });
    expect(s.provider).toBe('anthropic');
    expect(s.concurrency).toBe(8);
    expect(s.models.anthropic).toBe('claude-haiku-5-5');
    expect(s.models.openai).toBe('gpt-6-luna');
  });
  it('matches hostnames including subdomains', () => {
    expect(hostMatches('www.mybank.com', ['mybank.com'])).toBe(true);
    expect(hostMatches('notmybank.com', ['mybank.com'])).toBe(false);
  });
});
