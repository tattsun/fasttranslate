// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { applyBilingual, applyReplace, parseTagged, plainOf, revert } from '../../src/content/apply';
import { scan } from '../../src/content/segmenter';
import { placePopup, type PopupPlacement } from '../../src/content/ui';
import type { Segment } from '../../src/content/types';

function segmentsOf(html: string): Segment[] {
  document.body.innerHTML = html;
  const out: Segment[] = [];
  const taken = new Set<Text>();
  scan(document.body, {
    isTaken: (t) => taken.has(t),
    onSegment: (s) => {
      s.texts.forEach((t) => taken.add(t));
      out.push(s);
    },
  });
  return out;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('segmenter', () => {
  it('keeps inline formatting as numbered markers and splits at blocks', () => {
    const segs = segmentsOf(`
      <h1>Hello world</h1>
      <p>Read <a href="/docs">the <b>docs</b></a> before you <code>npm install</code>.</p>
      <ul><li><a href="/">Home</a></li><li>About us</li></ul>`);
    expect(segs.map((s) => s.source)).toEqual([
      'Hello world',
      'Read <g0>the <g1>docs</g1></g0> before you <x2/>.',
      'Home', // single wrapper element: no markers needed
      'About us',
    ]);
  });

  it('skips code, pre, inputs, contenteditable and translate=no', () => {
    const segs = segmentsOf(`
      <pre>const x = 1;</pre>
      <div translate="no"><p>Brand Name</p></div>
      <p class="notranslate">Keep me</p>
      <div contenteditable="true"><p>Draft text</p></div>
      <textarea>typed</textarea>
      <p>Translate me</p>`);
    expect(segs.map((s) => s.source)).toEqual(['Translate me']);
  });

  it('ignores runs without letters and escapes markup characters', () => {
    const segs = segmentsOf(`<p>12:30 — 99%</p><p>if a &lt; b &amp;&amp; c</p>`);
    expect(segs.map((s) => s.source)).toEqual(['if a &lt; b &amp;&amp; c']);
  });

  it('tells headings, table headers, terms, captions and phrases from running text', () => {
    const kinds = (html: string) => segmentsOf(html).map((s) => [s.source, s.kind]);
    expect(
      kinds(`
        <h2><a href="#x">Fetching data</a></h2>
        <h3><div>Is it slow? Measure it.</div></h3>
        <div role="heading">Overview</div>
        <p>Fetching data</p>
        <dl><dt>Saturation</dt><dd>How full the service is</dd></dl>
        <details><summary>Show details</summary>Hidden text</details>
        <figure><figcaption>Messages per second</figcaption></figure>`),
    ).toEqual([
      ['Fetching data', 'heading'],
      ['Is it slow? Measure it.', 'heading'],
      ['Overview', 'heading'],
      ['Fetching data', undefined],
      ['Saturation', 'term'],
      ['How full the service is', 'phrase'],
      ['Show details', 'heading'],
      ['Hidden text', undefined],
      ['Messages per second', 'caption'],
    ]);
    expect(kinds('<table><caption>Units</caption><tr><th>Field</th></tr><tr><td>The day of the year</td></tr></table>')).toEqual([
      ['Units', 'caption'],
      ['Field', 'table header'],
      ['The day of the year', 'phrase'],
    ]);
  });

  it('leaves cells, items and captions that hold sentences to be translated as sentences', () => {
    const kind = (item: string) => segmentsOf(`<ul><li>${item}</li></ul>`)[0]!.kind;
    for (const s of ['Every page should be actionable.', 'Is it slow?', 'It is “done.”', 'First one. Then another', 'For example:', '保存します。', '完了しましたか？次へ']) {
      expect(kind(s), s).toBeUndefined();
    }
    for (const s of ['Node.js 24 and later', 'Run <code>npm install</code>', 'version 1.2.3']) expect(kind(s), s).toBe('phrase');
    expect(segmentsOf('<ul><li><p>A paragraph in a list item</p></li></ul>')[0]!.kind).toBeUndefined();
    expect(segmentsOf('<figure><figcaption>Figure 1. How it works.</figcaption></figure>')[0]!.kind).toBeUndefined();
  });

  it('treats inline elements that contain blocks as containers', () => {
    const segs = segmentsOf(`<a href="/x"><div>Card title</div><div>Card body text</div></a>`);
    expect(segs.map((s) => s.source)).toEqual(['Card title', 'Card body text']);
  });

  it('walks open shadow roots', () => {
    document.body.innerHTML = '<my-card></my-card>';
    const host = document.querySelector('my-card')!;
    host.attachShadow({ mode: 'open' }).innerHTML = '<p>Shadow text</p>';
    const out: string[] = [];
    scan(document.body, { isTaken: () => false, onSegment: (s) => out.push(s.source) });
    expect(out).toEqual(['Shadow text']);
  });
});

describe('parseTagged', () => {
  it('parses nested markers and decodes entities', () => {
    expect(parseTagged('a <g0>b <g1>c</g1></g0> &lt;d&gt; <x2/>')).toEqual([
      { k: 't', v: 'a ' },
      { k: 'g', id: 0, c: [{ k: 't', v: 'b ' }, { k: 'g', id: 1, c: [{ k: 't', v: 'c' }] }] },
      { k: 't', v: ' <d> ' },
      { k: 'x', id: 2 },
    ]);
  });

  it('never produces elements from arbitrary HTML in model output', () => {
    const items = parseTagged('<img src=x onerror=alert(1)><script>evil()</script>');
    expect(items).toEqual([{ k: 't', v: '<img src=x onerror=alert(1)><script>evil()</script>' }]);
  });

  it('tolerates unclosed and stray tags', () => {
    expect(plainOf(parseTagged('x <g0>y</g9> z'))).toBe('x y z');
  });
});

describe('applyReplace / revert', () => {
  it('writes translations into the original text nodes without moving elements', () => {
    const [seg] = segmentsOf('<p id="p">Read <a href="/docs" id="a">the <b>docs</b></a> before you <code>npm i</code>.</p>');
    const a = document.getElementById('a')!;
    const before = document.getElementById('p')!.innerHTML;
    const applied = applyReplace(seg!, '<g0><g1>ドキュメント</g1>を</g0>読んでから<x2/>を実行してください。', true);
    expect(applied).not.toBeNull();
    const p = document.getElementById('p')!;
    expect(p.textContent).toBe('ドキュメントを読んでからnpm iを実行してください。');
    expect(p.querySelector('code')!.textContent).toBe('npm i');
    // the very same <a> element is still in the document, with its href
    expect(document.getElementById('a')).toBe(a);
    expect(a.getAttribute('href')).toBe('/docs');
    expect(a.textContent).toBe('ドキュメントを');
    revert(applied!);
    expect(p.innerHTML).toBe(before);
  });

  it('distributes text by marker position', () => {
    const [seg] = segmentsOf('<p id="p">Click <a href="#">here</a> to continue</p>');
    const applied = applyReplace(seg!, '続行するには<g0>ここ</g0>をクリック', true)!;
    expect(document.getElementById('p')!.innerHTML).toBe('続行するには<a href="#">ここ</a>をクリック');
    revert(applied);
    expect(document.getElementById('p')!.innerHTML).toBe('Click <a href="#">here</a> to continue');
  });

  it('inserts a text node when the translation needs text where the source had none', () => {
    const [seg] = segmentsOf('<p id="p"><a href="#">Docs</a> and <a href="#">FAQ</a></p>');
    const applied = applyReplace(seg!, '<g0>文書</g0>と<g1>よくある質問</g1>をご覧ください', true)!;
    expect(document.getElementById('p')!.textContent).toBe('文書とよくある質問をご覧ください');
    expect(applied.inserted).toHaveLength(1);
    revert(applied);
    expect(document.getElementById('p')!.innerHTML).toBe('<a href="#">Docs</a> and <a href="#">FAQ</a>');
  });

  it('never loses text when the model reorders markers', () => {
    const [seg] = segmentsOf('<p id="p">Posted by <a href="#">Alice</a> on <b>Monday</b></p>');
    applyReplace(seg!, '<g1>月曜日</g1>に<g0>アリス</g0>が投稿', true);
    const text = document.getElementById('p')!.textContent!;
    for (const part of ['月曜日', 'に', 'アリス', 'が投稿']) expect(text).toContain(part);
    expect(text).not.toMatch(/Posted|Alice|Monday/);
  });

  it('rejects output with a missing formatting marker in strict mode, accepts it leniently', () => {
    const [seg] = segmentsOf('<p>Click <a href="#">here</a> now</p>');
    expect(applyReplace(seg!, '今すぐここをクリック', true)).toBeNull();
    expect(applyReplace(seg!, '今すぐここをクリック', false)).not.toBeNull();
  });

  it('inserts model text as text, never as markup', () => {
    const [seg] = segmentsOf('<p id="p">Hello</p>');
    applyReplace(seg!, '<img src=x onerror="alert(1)">こんにちは', true);
    const p = document.getElementById('p')!;
    expect(p.querySelector('img')).toBeNull();
    expect(p.textContent).toBe('<img src=x onerror="alert(1)">こんにちは');
  });

  it('leaves text the page changed after we applied', () => {
    const [seg] = segmentsOf('<p id="p">Hello <b>there</b></p>');
    const applied = applyReplace(seg!, 'こんにちは<g0>そこ</g0>', true)!;
    const b = document.querySelector('b')!;
    (b.firstChild as Text).data = 'page update';
    revert(applied);
    expect(document.getElementById('p')!.innerHTML).toBe('Hello <b>page update</b>');
  });
});

describe('applyBilingual', () => {
  it('adds the translation after the original and removes it on revert', () => {
    const [seg] = segmentsOf('<p id="p">This is a fairly long English sentence for testing.</p>');
    const applied = applyBilingual(seg!, 'これはテスト用のかなり長い英文です。', 'ja')!;
    const p = document.getElementById('p')!;
    const tr = p.querySelector('ft-trans')!;
    expect(tr.textContent).toBe('これはテスト用のかなり長い英文です。');
    expect(tr.getAttribute('data-mode')).toBe('block');
    expect(tr.getAttribute('lang')).toBe('ja');
    revert(applied);
    expect(p.innerHTML).toBe('This is a fairly long English sentence for testing.');
  });
});

describe('placePopup', () => {
  const W = 420;
  /** Vertical extent of the popup once it has grown to its max height. */
  const extent = (p: PopupPlacement, vh: number) =>
    p.top !== undefined ? { top: p.top, bottom: p.top + p.maxHeight } : { top: vh - p.bottom! - p.maxHeight, bottom: vh - p.bottom! };

  it('opens below the selection when there is room', () => {
    expect(placePopup({ left: 100, top: 100, bottom: 120 }, W, 1200, 900)).toEqual({ left: 100, top: 128, maxHeight: 360 });
  });

  it('opens above a selection near the bottom, growing upward', () => {
    const p = placePopup({ left: 100, top: 700, bottom: 720 }, W, 1200, 800);
    expect(p).toEqual({ left: 100, bottom: 108, maxHeight: 360 });
    expect(extent(p, 800).bottom).toBe(692); // stays clear of the selection
  });

  it('caps the height to the roomier side when neither side fits a full popup', () => {
    // A tall selection in a short window: 202px free below, 49px above.
    const p = placePopup({ left: 84, top: 65, bottom: 323 }, W, 866, 541);
    expect(p).toEqual({ left: 84, top: 331, maxHeight: 202 });
    expect(extent(p, 541).bottom).toBe(533);
  });

  it('covers the selection, pinned to the bottom, when it leaves no room on either side', () => {
    expect(placePopup({ left: 0, top: 20, bottom: 780 }, W, 1200, 800)).toEqual({ left: 12, bottom: 8, maxHeight: 360 });
  });

  it('keeps the popup inside the viewport horizontally', () => {
    expect(placePopup({ left: 1000, top: 100, bottom: 120 }, W, 1200, 900).left).toBe(1200 - W - 12);
  });

  it('never lets a fully grown popup leave the viewport', () => {
    for (const vh of [300, 541, 760, 1080]) {
      for (let top = -200; top < vh + 200; top += 17) {
        for (const h of [0, 20, 120, 400, 2000]) {
          const p = placePopup({ left: 10, top, bottom: top + h }, W, 1000, vh);
          const e = extent(p, vh);
          expect(e.top, `vh=${vh} top=${top} h=${h}`).toBeGreaterThanOrEqual(8);
          expect(e.bottom, `vh=${vh} top=${top} h=${h}`).toBeLessThanOrEqual(vh - 8);
          expect(p.maxHeight).toBeGreaterThan(0);
        }
      }
    }
  });
});
