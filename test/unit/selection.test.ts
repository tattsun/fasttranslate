// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { applyReplace, revert } from '../../src/content/apply';
import { intact, selectionRuns } from '../../src/content/selection';

const $ = (id: string) => document.getElementById(id)!;

/** Range from character `from` of `a` to character `to` of `b` (text nodes, or elements' first text node). */
function rangeOf(a: Node, from: number, b: Node, to: number): Range {
  const text = (n: Node) => (n.nodeType === Node.TEXT_NODE ? n : n.firstChild!);
  const r = document.createRange();
  r.setStart(text(a), from);
  r.setEnd(text(b), to);
  return r;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('selectionRuns', () => {
  it('serializes only the selected part, with markers for links and code inside it', () => {
    document.body.innerHTML = '<p id="p">First sentence. Read <a href="/d">the <b>docs</b></a> before you run <code>npm i</code>. Last one.</p>';
    const p = $('p');
    const r = rangeOf(p.firstChild!, 'First sentence. '.length, p.lastChild!, '. '.length - 1);
    const runs = selectionRuns(r);
    expect(runs.map((x) => x.source)).toEqual(['Read <g0>the <g1>docs</g1></g0> before you run <x2/>.']);
  });

  it('says that a selected heading is one, as page translation does', () => {
    document.body.innerHTML = '<h2 id="h">Fetching data</h2><p id="p">Some text</p>';
    const runs = selectionRuns(rangeOf($('h'), 0, $('p'), 'Some'.length));
    expect(runs.map((x) => [x.source, x.kind])).toEqual([
      ['Fetching data', 'heading'],
      ['Some', undefined],
    ]);
  });

  it('replaces just the selection, keeping the link element, and reverts exactly', () => {
    document.body.innerHTML = '<p id="p">First sentence. Read <a id="a" href="/d">the docs</a> now. Last one.</p>';
    const p = $('p');
    const a = $('a');
    const before = p.innerHTML;
    const [run] = selectionRuns(rangeOf(p.firstChild!, 'First sentence. '.length, p.lastChild!, ' now.'.length));
    expect(run!.source).toBe('Read <g0>the docs</g0> now.');
    const applied = applyReplace(run!, '今すぐ<g0>ドキュメント</g0>を読む。', true)!;
    expect(p.innerHTML).toBe('First sentence. 今すぐ<a id="a" href="/d">ドキュメント</a>を読む。 Last one.');
    expect($('a')).toBe(a);
    revert(applied);
    expect(p.innerHTML).toBe(before);
  });

  it('puts the translation beside a link the selection only partly covers, not inside it', () => {
    document.body.innerHTML = '<p id="p">See <a id="a" href="#">the full docs</a> for details. Next.</p>';
    const p = $('p');
    // "full docs for details." — starts inside the link
    const [run] = selectionRuns(rangeOf($('a'), 'the '.length, p.childNodes[2]!, ' for details.'.length));
    expect(run!.source).toBe('full docs for details.');
    applyReplace(run!, '詳細は完全なドキュメントを参照。', true);
    expect(p.innerHTML).toBe('See <a id="a" href="#">the </a>詳細は完全なドキュメントを参照。 Next.');
  });

  it('writes into the link when the selection is inside it', () => {
    document.body.innerHTML = '<p id="p">Go to <a id="a" href="#">the pricing page</a> now</p>';
    const [run] = selectionRuns(rangeOf($('a'), 4, $('a'), 'the pricing page'.length));
    expect(run!.source).toBe('pricing page');
    applyReplace(run!, '料金ページ', true);
    expect($('p').innerHTML).toBe('Go to <a id="a" href="#">the 料金ページ</a> now');
  });

  it('splits at blocks and keeps code blocks and translate="no" inside the selection as they are', () => {
    document.body.innerHTML = `<div id="root"><p id="p1">One two three.</p><pre id="pre">const x = 1;</pre><p id="nt" translate="no">BrandName</p><p id="p2">Four five six.</p></div>`;
    const runs = selectionRuns(rangeOf($('p1'), 4, $('p2'), 9));
    expect(runs.map((x) => x.source)).toEqual(['two three.', 'Four five']);
    runs.forEach((run, i) => applyReplace(run, `T${i}`, true));
    expect($('root').innerHTML).toBe(
      '<p id="p1">One T0</p><pre id="pre">const x = 1;</pre><p id="nt" translate="no">BrandName</p><p id="p2">T1 six.</p>',
    );
  });

  it('translates text the page marks as not translatable when the selection is entirely inside it', () => {
    // (happy-dom has no user-agent stylesheet, so <pre>'s white-space is set inline)
    document.body.innerHTML = '<p id="nt" translate="no">Keep this brand text</p><pre id="pre" style="white-space: pre">line one\nline two</pre>';
    expect(selectionRuns(rangeOf($('nt'), 5, $('nt'), 9)).map((x) => x.source)).toEqual(['this']);
    expect(selectionRuns(rangeOf($('pre'), 0, $('pre'), 17)).map((x) => x.source)).toEqual(['line one\nline two']);
  });

  it('a triple-click selection (ending at the start of the next block) covers one paragraph', () => {
    document.body.innerHTML = '<p id="p1">Whole <em>paragraph</em> here.</p><p id="p2">Next paragraph.</p>';
    const r = document.createRange();
    r.setStart($('p1'), 0);
    r.setEnd($('p2'), 0);
    const runs = selectionRuns(r);
    expect(runs.map((x) => x.source)).toEqual(['Whole <g0>paragraph</g0> here.']);
  });

  it('a selection of one link needs no markers', () => {
    document.body.innerHTML = '<p id="p">Read <a id="a" href="#">the docs</a>.</p>';
    const r = document.createRange();
    r.selectNode($('a'));
    const [run] = selectionRuns(r);
    expect(run!.source).toBe('the docs');
    applyReplace(run!, 'ドキュメント', true);
    expect($('p').innerHTML).toBe('Read <a id="a" href="#">ドキュメント</a>.');
  });

  it('keeps the whitespace at the edges of the selection', () => {
    document.body.innerHTML = '<p id="p">Hello big world</p>';
    const [run] = selectionRuns(rangeOf($('p'), 5, $('p'), 10));
    expect(run!.source).toBe('big');
    applyReplace(run!, '大きな', true);
    expect($('p').textContent).toBe('Hello 大きな world');
  });

  it('finds nothing in selections without letters or inside the extension UI', () => {
    document.body.innerHTML = '<p id="p">12:30 — 99%</p><ft-ui id="ui">Translating</ft-ui>';
    expect(selectionRuns(rangeOf($('p'), 0, $('p'), 5))).toEqual([]);
    expect(selectionRuns(rangeOf($('ui'), 0, $('ui'), 5))).toEqual([]);
  });

  it('notices when the page changed the selected text in the meantime', () => {
    document.body.innerHTML = '<p id="p">Some selected text</p>';
    const [run] = selectionRuns(rangeOf($('p'), 5, $('p'), 13));
    expect(intact(run!)).toBe(true);
    ($('p').firstChild as Text).data = 'Rewritten by the page';
    expect(intact(run!)).toBe(false);
  });
});
