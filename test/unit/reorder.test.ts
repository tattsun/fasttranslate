// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { applyReplace, revert } from '../../src/content/apply';
import { scan } from '../../src/content/segmenter';
import { intact, selectionRuns } from '../../src/content/selection';
import { takeOwnMoves } from '../../src/content/siblings';
import type { Applied, Segment } from '../../src/content/types';

const $ = (id: string) => document.getElementById(id)!;

function segmentsOf(html: string): Segment[] {
  document.body.innerHTML = html;
  const out: Segment[] = [];
  scan(document.body, { isTaken: () => false, onSegment: (s) => out.push(s) });
  return out;
}

/** The only segment of `<p id="p">…</p>`. */
function segmentOf(inner: string): Segment {
  const segs = segmentsOf(`<p id="p">${inner}</p>`);
  expect(segs).toHaveLength(1);
  return segs[0]!;
}

function replace(seg: Segment, translation: string, strict = true): Applied {
  const a = applyReplace(seg, translation, strict);
  expect(a).not.toBeNull();
  return a!;
}

/** Every node below `root`, in document order. */
function nodesIn(root: Node): Node[] {
  return Array.from(root.childNodes).flatMap((n) => [n, ...nodesIn(n)]);
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('word order', () => {
  it('moves links and code to where the translation needs them, and back', () => {
    const seg = segmentOf('Call <code>useState</code> inside <a id="a" href="/c">Counter</a>, not <b>outside</b>.');
    const p = $('p');
    const link = $('a');
    let clicks = 0;
    link.addEventListener('click', () => clicks++);
    const html = p.innerHTML;
    const nodes = nodesIn(p);

    const applied = replace(seg, '<g2>外側</g2>ではなく<g1>Counter</g1>の中で<x0/>を呼び出します。');
    expect(p.innerHTML).toBe('<b>外側</b>ではなく<a id="a" href="/c">Counter</a>の中で<code>useState</code>を呼び出します。');
    expect($('a')).toBe(link);
    link.click();
    expect(clicks).toBe(1);

    revert(applied);
    expect(p.innerHTML).toBe(html);
    expect(nodesIn(p)).toEqual(nodes);
    link.click();
    expect(clicks).toBe(2);
  });

  it('reorders at every level of nested formatting', () => {
    const seg = segmentOf('See <a href="#">how <code>A</code> uses <em>B</em></a> or <strong>ask <code>C</code></strong>.');
    const html = $('p').innerHTML;
    expect(seg.source).toBe('See <g0>how <x1/> uses <g2>B</g2></g0> or <g3>ask <x4/></g3>.');
    const applied = replace(seg, '<g3><x4/>に聞く</g3>か、<g0><g2>B</g2>を<x1/>が使う方法</g0>を参照。');
    expect($('p').innerHTML).toBe('<strong><code>C</code>に聞く</strong>か、<a href="#"><em>B</em>を<code>A</code>が使う方法</a>を参照。');
    revert(applied);
    expect($('p').innerHTML).toBe(html);
  });

  it('keeps line breaks, images and comments in the mix', () => {
    const seg = segmentOf('Press <img src="data:," alt=""> then <code>Tab</code>.<br>Use <kbd>Esc</kbd><!-- note --> to leave.<br>Done.');
    const html = $('p').innerHTML;
    const applied = replace(seg, '<x1/>の次に<x0/>を押します。<x4/>終わるには<x3/>を使います。<x2/>完了。');
    // the two line breaks are interchangeable, so they do not trade places
    expect(applied.moves).toHaveLength(1);
    expect($('p').innerHTML.replace('<!-- note -->', '')).toBe(
      '<code>Tab</code>の次に<img src="data:," alt="">を押します。<br>終わるには<kbd>Esc</kbd>を使います。<br>完了。',
    );
    revert(applied);
    expect($('p').innerHTML).toBe(html);
  });

  it('moves nothing when the order is unchanged', () => {
    const seg = segmentOf('Use <code>a</code> and <code>b</code>.');
    takeOwnMoves();
    const applied = replace(seg, '<x0/>と<x1/>を使います。');
    expect(applied.moves).toEqual([]);
    const own = takeOwnMoves();
    expect(nodesIn($('p')).some((n) => own.has(n))).toBe(false);
  });

  it('reports its own moves once, so the page observer can skip them', () => {
    const seg = segmentOf('<code>a</code> of <code>b</code>');
    takeOwnMoves();
    const applied = replace(seg, '<x1/>の<x0/>');
    const own = takeOwnMoves();
    expect(Array.from(document.querySelectorAll('code')).some((n) => own.has(n))).toBe(true);
    expect(takeOwnMoves().has($('p').firstChild!)).toBe(false);
    revert(applied);
    const back = takeOwnMoves();
    expect(Array.from(document.querySelectorAll('code')).some((n) => back.has(n))).toBe(true);
  });

  it('never moves an element across the marks frameworks put around parts they manage', () => {
    for (const mark of ['comment', 'empty text', 'adjacent text']) {
      const seg0 = '<code>a</code> of <a href="#">b</a> in <em>c</em>';
      document.body.innerHTML = `<p id="p">${seg0}</p>`;
      const p = $('p');
      const of = p.childNodes[1] as Text;
      if (mark === 'comment') p.insertBefore(document.createComment('v-if'), of);
      if (mark === 'empty text') p.insertBefore(document.createTextNode(''), of.nextSibling);
      if (mark === 'adjacent text') of.splitText(1);
      const html = p.innerHTML;
      const segs: Segment[] = [];
      scan(document.body, { isTaken: () => false, onSegment: (s) => segs.push(s) });
      const applied = replace(segs[0]!, '<g2>C</g2>の<g1>B</g1>の<x0/>');
      expect(Array.from(p.children, (e) => e.localName), mark).toEqual(['code', 'em', 'a']);
      for (const word of ['C', 'B', 'の']) expect(p.textContent).toContain(word);
      revert(applied);
      expect(p.innerHTML).toBe(html);
    }
  });

  it('uses moveBefore where the browser has it', () => {
    const seg = segmentOf('<code>a</code> of <code>b</code>');
    const calls: Node[] = [];
    const p = $('p') as HTMLElement & { moveBefore?: (n: Node, ref: Node | null) => void };
    p.moveBefore = (n, ref) => {
      calls.push(n);
      p.insertBefore(n, ref);
    };
    replace(seg, '<x1/>の<x0/>');
    expect(p.textContent).toBe('bのa');
    expect(calls.length).toBeGreaterThan(0);
  });
});

describe('markers the model got wrong', () => {
  it('asks again when a link or code is missing, but not for an icon or a line break', () => {
    const seg = segmentOf('Open <a href="#">it</a> with <code>vi</code> <i class="icon"></i><br>now');
    expect(seg.source).toBe('Open <g0>it</g0> with <x1/> <x2/><x3/>now');
    expect(applyReplace(seg, '<x1/>で開く', true)).toBeNull();
    expect(applyReplace(seg, '<g0>それ</g0>を開く', true)).toBeNull();
    expect(applyReplace(seg, '<x1/>で<g0>それ</g0>を今開く', true)).not.toBeNull();
  });

  it('keeps an element that is still missing, behind the one it followed', () => {
    const seg = segmentOf('Set <code>a</code>, <code>b</code> and <code>c</code>.');
    const html = $('p').innerHTML;
    const applied = replace(seg, '<x2/>と<x0/>を設定します。', false);
    expect($('p').textContent).toBe('cとaを設定します。b');
    revert(applied);
    expect($('p').innerHTML).toBe(html);
  });

  it('does not leave the original words of dropped emphasis in the translation', () => {
    const seg = segmentOf('It is <em>very</em> <a href="#">fast</a>.');
    const html = $('p').innerHTML;
    const applied = replace(seg, 'とても高速です。', false);
    expect($('p').textContent).toBe('とても高速です。fast'); // the link stays usable
    revert(applied);
    expect($('p').innerHTML).toBe(html);
  });

  it('writes code as text where the translation mentions it again', () => {
    const seg = segmentOf('Call <code>f()</code> before <input value="secret"> it returns.');
    replace(seg, '<x0/>を呼び、<x1/>へ。<x0/>は<x1/>戻ります。');
    expect($('p').innerHTML).toBe('<code>f()</code>を呼び、<input value="secret">へ。f()は戻ります。');
  });

  it('stretches formatting over items that were written next to it', () => {
    const seg = segmentOf('<b>Unless <code>a</code> or <code>b</code></b> change, <code>c</code> stays.');
    const html = $('p').innerHTML;
    const answer = '<x3/>は、<x2/>か<g0><x1/></g0>が変わるまで同じです。';
    expect(applyReplace(seg, answer, true)).toBeNull(); // asked again first
    const applied = replace(seg, answer, false);
    expect($('p').innerHTML).toBe('<code>c</code>は、<b><code>b</code>か<code>a</code></b>が変わるまで同じです。');
    revert(applied);
    expect($('p').innerHTML).toBe(html);
  });

  it('writes code as text where its element cannot go', () => {
    const seg = segmentOf('<b>Set <code>a</code></b> in <a href="#">file</a> first.');
    replace(seg, 'まず<g2>ファイル</g2>で<g0>設定</g0>、<g2>次に</g2><x1/>。', false);
    // the element stays in the bold text it belongs to
    expect($('p').innerHTML).toBe('まず<a href="#">ファイル</a>で<b>設定<code>a</code></b>、次にa。');
  });

  it('keeps the words of repeated, misplaced and unknown markers', () => {
    const seg = segmentOf('A <b>bold <i>word</i></b> here');
    replace(seg, '<g0>太字</g0>の<g1>単語</g1><g0>二度</g0><g7>不明</g7>', false);
    for (const part of ['太字', '単語', '二度', '不明']) expect($('p').textContent).toContain(part);
  });

  it('reads markers the model escaped', () => {
    const seg = segmentOf('Map <code>port</code> to <code>targetPort</code>');
    replace(seg, '&lt;x0/&gt;を<x1/>に対応付け、&lt;b&gt;は残す');
    expect($('p').textContent).toBe('portをtargetPortに対応付け、<b>は残す');
  });
});

describe('what is sent', () => {
  it('never includes form fields, editable areas, untranslatable items or code', () => {
    const secrets = [
      '<select><option>SECRET-OPTION</option></select>',
      '<textarea>SECRET-DRAFT</textarea>',
      '<input value="SECRET-VALUE">',
      '<span contenteditable="true">SECRET-EDIT</span>',
      '<span translate="no">SECRET-NO</span>',
      '<a href="#" class="notranslate">SECRET-CLASS</a>',
      '<code>SECRET-CODE</code>',
      '<code translate="no">SECRET-CODE-NO</code>',
      '<kbd>SECRET-KEY</kbd>',
      '<math><mi>SECRET-MATH</mi></math>',
      '<svg><title>SECRET-SVG</title></svg>',
      '<a href="#"><code>SECRET-LINKED</code></a>',
      '<label><textarea>SECRET-LABELLED</textarea></label>',
    ];
    for (const html of [secrets.join(' and '), `<b>bold ${secrets.join(' text ')}</b>`]) {
      const seg = segmentOf(`Before ${html} after`);
      expect(seg.source).not.toContain('SECRET');
      expect(seg.plain).not.toContain('SECRET');
      expect(seg.source.match(/<x\d+\/>/g)).toHaveLength(secrets.length);

      const r = document.createRange();
      r.selectNodeContents($('p'));
      expect(selectionRuns(r).map((run) => run.source)).toEqual([seg.source]);
    }
  });

  it('leaves out icons and line breaks at the ends, keeping them in place', () => {
    const seg = segmentOf('<svg></svg> <code>data</code> and <code>error</code> are <i class="icon"></i> refs.<br><img src="data:,">');
    expect(seg.source).toBe('<x0/> and <x1/> are <x2/> refs.');
    const html = $('p').innerHTML;
    const applied = replace(seg, '<x1/>と<x0/>は<x2/>refです。');
    expect($('p').innerHTML).toBe('<svg></svg> <code>error</code>と<code>data</code>は<i class="icon"></i>refです。<br><img src="data:,">');
    revert(applied);
    expect($('p').innerHTML).toBe(html);
    expect(segmentOf('<a href="#"><svg></svg>Read the <b>docs</b></a> <i class="arrow"></i>').source).toBe('Read the <g0>docs</g0>');
  });

  it('numbers markers from 0 after a wrapping link, and treats a link around code as one item', () => {
    const seg = segmentOf('<a href="#">The <b>big</b> guide</a>');
    expect(seg.source).toBe('The <g0>big</g0> guide');
    expect(segmentOf('See <a href="#"><code>fetch()</code></a> for <em>more</em>').source).toBe('See <x0/> for <g1>more</g1>');
  });
});

describe('undo after the page changed the paragraph', () => {
  /** [slot] <code>A</code> [slot] <code>B</code> [slot], translated with A and B swapped. */
  function swapped() {
    const seg = segmentOf('use <code id="A">A</code> with <code id="B">B</code> now');
    const [t0, , t1, , t2] = Array.from($('p').childNodes) as Text[];
    const applied = replace(seg, '今<x1/>で<x0/>を使う');
    expect($('p').textContent).toBe('今BでAを使う');
    return { p: $('p'), A: $('A'), B: $('B'), t0: t0!, t1: t1!, t2: t2!, applied };
  }
  const node = (text: string) => Object.assign(document.createElement('i'), { textContent: text });

  it('keeps a node inserted before one of ours next to it, as frameworks do', () => {
    const { p, A, B, applied } = swapped();
    p.insertBefore(node('[a]'), A);
    p.insertBefore(node('[b]'), B);
    revert(applied);
    expect(p.textContent).toBe('use [a]A with [b]B now');
  });

  it('keeps nodes added at the ends at the ends', () => {
    const { p, applied } = swapped();
    p.append(node('[end]'));
    p.prepend(node('[start]'));
    revert(applied);
    expect(p.textContent).toBe('[start]use A with B now[end]');
  });

  it('puts a replacement where the node it replaced belongs', () => {
    const { p, A, applied } = swapped();
    A.replaceWith(node('[a2]'));
    revert(applied);
    expect(p.textContent).toBe('use [a2] with B now');
  });

  it('does not bring back what the page removed', () => {
    const { p, B, t1, applied } = swapped();
    B.remove();
    t1.remove();
    revert(applied);
    expect(p.textContent).toBe('use A now');
  });

  it('survives the paragraph being emptied, refilled or taken apart', () => {
    for (const change of [
      (p: Element) => p.replaceChildren(),
      (p: Element) => (p.textContent = 'new text'),
      (p: Element) => p.remove(),
      (p: Element) => $('A').append(...Array.from(p.childNodes).filter((n) => n !== $('A'))),
    ]) {
      const { p, applied } = swapped();
      change(p);
      const text = p.textContent;
      expect(() => revert(applied)).not.toThrow();
      if (text === 'new text' || text === '') expect(p.textContent).toBe(text);
    }
  });

  it('keeps the order of a list the page sorted, given what it moved', () => {
    const seg = segmentOf('of <code id="A">A</code>, <code id="B">B</code>, <code id="C">C</code> in <a id="L" href="#">list</a>');
    const p = $('p');
    const [, A, commaA, B, commaB, C, inText] = Array.from(p.childNodes) as Node[] as [Node, Node, Node, Node, Node, Node, Node];
    const applied = replace(seg, '<g3>一覧</g3>の<x0/>、<x1/>、<x2/>');
    expect(p.textContent).toBe('一覧のA、B、C');
    // A framework reverses A, B, C: C stays, the others go before what follows the list in its own order.
    const moved = [commaB, B, commaA, A];
    for (const n of moved) p.insertBefore(n, inText);
    revert(applied, new Set(moved));
    expect(p.textContent).toBe('of C, B, A in list');
    expect(p.lastElementChild).toBe($('L'));
    expect(C.nextSibling).toBe(commaB);
  });

  it('leaves an order the page chose itself', () => {
    const { p, A, B, t0, applied } = swapped();
    p.insertBefore(A, t0);
    p.insertBefore(B, t0);
    revert(applied);
    expect(Array.from(p.children)).toEqual([A, B]);
    expect(p.textContent).toBe('ABuse  with  now');
  });

  it('never throws or loses a page node, whatever the structure, the answer and the changes', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const pick = <T,>(list: readonly T[]): T => list[rnd(list.length)]!;
    const inline = (depth: number): string =>
      Array.from({ length: 1 + rnd(5) }, () => {
        const kind = rnd(depth ? 6 : 4);
        if (kind === 0) return `<code>c${rnd(9)}</code>`;
        if (kind === 1) return pick(['<br>', '<img>', '<!--c-->', '<i class="icon"></i>', '<input>']);
        if (kind < 4) return pick([' word ', 'and', ' of the ', '. ']);
        return `<${kind === 4 ? 'a' : 'em'}>${inline(depth - 1)}</${kind === 4 ? 'a' : 'em'}>`;
      }).join('');
    /** The source's own markers in a random order, some lost and some repeated. */
    const answer = (source: string): string => {
      const parts = source.split(/(<x\d+\/>|<\/?g\d+>)/).filter((s) => rnd(12) > 0);
      if (rnd(8) === 0) parts.push(pick(parts) ?? '');
      for (let i = parts.length - 1; i > 0; i--) if (rnd(2)) [parts[i], parts[i - 1]] = [parts[i - 1]!, parts[i]!];
      return parts.join('訳');
    };
    for (let round = 0; round < 1500; round++) {
      const segs = segmentsOf(`<p id="p">Start ${inline(2)}</p>`);
      const p = $('p');
      const html = p.innerHTML;
      const nodes = nodesIn(p);
      const applied = segs.map((s) => replace(s, answer(s.source), false));
      const kept = new Set(nodesIn(p));
      expect(nodes.every((n) => kept.has(n)), `round ${round}: ${html}`).toBe(true);

      if (round % 2) {
        // The page edits the paragraph before we undo.
        const gone = new Set<Node>();
        const added: Node[] = [];
        for (let i = 0; i < 3; i++) {
          const parents = [p, ...Array.from(p.querySelectorAll('a,em'))];
          const parent = pick(parents);
          const child = parent.childNodes[rnd(parent.childNodes.length + 1)] ?? null;
          if (rnd(2) && child) {
            for (const n of [child, ...nodesIn(child)]) gone.add(n);
            child.remove();
          } else {
            const n = node(`+${i}`);
            added.push(n, n.firstChild!);
            parent.insertBefore(n, child);
          }
        }
        for (const a of applied.reverse()) revert(a);
        const now = new Set(nodesIn(p));
        const expected = [...nodes, ...added].filter((n) => !gone.has(n));
        expect(expected.every((n) => now.has(n)), `round ${round}: ${html}`).toBe(true);
        expect(now.size, `round ${round}: ${html}`).toBe(expected.length);
      } else {
        for (const a of applied.reverse()) revert(a);
        expect(p.innerHTML, `round ${round}`).toBe(html);
        expect(nodesIn(p)).toEqual(nodes);
      }
    }
  });
});

describe('replacing a selection', () => {
  function rangeOf(a: Node, from: number, b: Node, to: number): Range {
    const r = document.createRange();
    r.setStart(a, from);
    r.setEnd(b, to);
    return r;
  }

  it('moves only what is selected', () => {
    document.body.innerHTML = '<p id="p">First <code>x</code>. Pass <code>a</code> to <a href="#">b</a> now. <b>Last</b> one.</p>';
    const p = $('p');
    const html = p.innerHTML;
    const [run] = selectionRuns(rangeOf(p.childNodes[2]!, 2, p.childNodes[6]!, 5));
    expect(run!.source).toBe('Pass <x0/> to <g1>b</g1> now.');
    const applied = applyReplace(run!, '今<g1>b</g1>に<x0/>を渡します。', true)!;
    expect(p.innerHTML).toBe('First <code>x</code>. 今<a href="#">b</a>に<code>a</code>を渡します。 <b>Last</b> one.');
    revert(applied);
    expect(p.innerHTML).toBe(html);
  });

  it('does not move code out of a link that is only partly selected', () => {
    document.body.innerHTML = '<p id="p">See <a id="a" href="#">the full <code>A</code> guide</a> for <code>B</code> and <code>C</code>.</p>';
    const p = $('p');
    const html = p.innerHTML;
    const [run] = selectionRuns(rangeOf($('a').firstChild!, 4, p.lastChild!, 1));
    expect(run!.source).toBe('full <x0/> guide for <x1/> and <x2/>.');
    const applied = applyReplace(run!, '<x2/>と<x1/>については<x0/>の完全ガイド。', true)!;
    expect($('a').querySelectorAll('code')).toHaveLength(1);
    expect(Array.from(p.querySelectorAll('code'), (e) => e.textContent)).toEqual(['A', 'C', 'B']);
    for (const part of ['と', 'については', 'の完全ガイド。']) expect(p.textContent).toContain(part);
    revert(applied);
    expect(p.innerHTML).toBe(html);
  });

  it('notices when the page reordered or removed selected elements in the meantime', () => {
    document.body.innerHTML = '<p id="p">Pass <code id="a">a</code> to <code id="b">b</code> now</p>';
    const r = document.createRange();
    r.selectNodeContents($('p'));
    const [run] = selectionRuns(r);
    expect(intact(run!)).toBe(true);
    $('p').insertBefore($('b'), $('a'));
    expect(intact(run!)).toBe(false);
  });
});
