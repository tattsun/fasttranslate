/**
 * Writing translations back into the page.
 *
 * Model output is NEVER parsed as HTML. It is tokenized for our own <gN>/<xN/>
 * markers only; everything else is literal text that ends up in Text nodes.
 */
import { isCode, isDecoration, isEmphasis, Kind, kindOf } from './dom';
import { canSwap, reorder, restoreOrder } from './siblings';
import type { Applied, Clip, PContainer, PElem, Segment } from './types';

export type TItem = { k: 't'; v: string } | { k: 'g'; id: number; c: TItem[] } | { k: 'x'; id: number };

/** Last value this extension wrote into a text node — lets the MutationObserver ignore our own writes. */
export const lastWrite = new WeakMap<Text, string>();
/** Nodes this extension inserted into the page. */
export const ourNodes = new WeakSet<Node>();

const TAG_RE = /<\s*(\/?)\s*([gx])(\d{1,5})\s*(\/?)\s*>/gi;
/** A marker the model escaped like the text around it. */
const ESCAPED_TAG_RE = /&lt;(\/?[gx]\d{1,5}\/?)&gt;/gi;
const ENTITY_RE = /&(lt|gt|amp|quot|apos|nbsp|#39|#x[0-9a-f]{1,6}|#\d{1,7});/gi;
const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(ENTITY_RE, (m, name: string) => {
    const lower = name.toLowerCase();
    if (NAMED[lower] !== undefined) return NAMED[lower]!;
    const code = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
}

export function parseTagged(s: string): TItem[] {
  const root: TItem[] = [];
  const stack: Array<{ id: number; c: TItem[] }> = [{ id: -1, c: root }];
  const top = () => stack[stack.length - 1]!.c;
  const text = (raw: string) => {
    if (!raw) return;
    const c = top();
    const prev = c[c.length - 1];
    const v = decodeEntities(raw);
    if (prev?.k === 't') prev.v += v;
    else c.push({ k: 't', v });
  };
  s = s.replace(ESCAPED_TAG_RE, '<$1>');
  let last = 0;
  TAG_RE.lastIndex = 0;
  for (let m = TAG_RE.exec(s); m; m = TAG_RE.exec(s)) {
    text(s.slice(last, m.index));
    last = TAG_RE.lastIndex;
    const close = m[1] === '/';
    const kind = m[2]!.toLowerCase();
    const id = Number(m[3]);
    const selfClose = m[4] === '/';
    if (kind === 'x') {
      if (!close) top().push({ k: 'x', id });
      continue;
    }
    if (close) {
      let idx = -1;
      for (let i = stack.length - 1; i > 0; i--) if (stack[i]!.id === id) { idx = i; break; }
      if (idx > 0) stack.length = idx; // also closes anything left open inside it
      continue;
    }
    const node: TItem = { k: 'g', id, c: [] };
    top().push(node);
    if (!selfClose) stack.push({ id, c: node.c });
  }
  text(s.slice(last));
  return root;
}

/** Text content of parsed output; x placeholders are rendered through `x` (default: dropped). */
export function plainOf(items: TItem[], x: (id: number) => string = () => ''): string {
  let out = '';
  for (const it of items) {
    if (it.k === 't') out += it.v;
    else if (it.k === 'g') out += plainOf(it.c, x);
    else out += x(it.id);
  }
  return out;
}

/** What applyReplace writes into: a page segment, or the selected part of a block (see selection.ts). */
export interface ReplaceTarget {
  root: PContainer;
  elems: PElem[];
  texts: Text[];
  /** Text nodes only partly selected: just data[start, end) is translated and rewritten. */
  clips?: ReadonlyMap<Text, Clip>;
  /** Text inside a partly selected link or other formatting: gets its slot's text only when the slot has no other node. */
  nested?: ReadonlySet<Text>;
}

/** The part of `t` a target translates. */
export function textOf(t: Text, clips?: ReadonlyMap<Text, Clip>): string {
  const c = clips?.get(t);
  return c ? t.data.slice(c.start, c.end) : t.data;
}

function newApplied(texts: Text[]): Applied {
  const originals = new Map<Text, string>();
  for (const t of texts) originals.set(t, t.data);
  return { originals, written: new Map(), inserted: [], moves: [], extra: null };
}

function write(a: Applied, t: Text, v: string): void {
  if (t.data === v) return;
  t.data = v;
  a.written.set(t, v);
  lastWrite.set(t, v);
}

/** @param order the container's elements in the order they are in now */
function insertAt(c: PContainer, order: PElem[], slot: number, node: Text): boolean {
  let parent: Node | null;
  let before: Node | null;
  if (slot < order.length) {
    before = order[slot]!.el;
    parent = before.parentNode;
  } else if (order.length) {
    const ref = order[order.length - 1]!.el;
    parent = ref.parentNode;
    before = ref.nextSibling;
  } else {
    parent = c.el;
    before = null;
  }
  if (!parent) return false;
  parent.insertBefore(node, before);
  return true;
}

/** What a container holds in the translation. */
interface Content {
  /** Text before the first element. */
  lead: string;
  /** Its elements in the translation's order, each with the text that follows it. */
  items: { pe: PElem; tail: string }[];
}

/** Splits a container's elements into groups that can trade places among themselves. */
function groupsOf(c: PContainer): PElem[][] {
  const groups: PElem[][] = [];
  for (const pe of c.elems) {
    const prev = c.elems[pe.pos - 1];
    // Not siblings: a selection that starts or ends inside a link puts children of two parents in one container.
    if (prev && canSwap(prev.el, pe.el)) groups[groups.length - 1]!.push(pe);
    else groups.push([pe]);
  }
  return groups;
}

/** Orders a container's elements as in the translation, as far as they can be moved, and moves them. */
function moveElems(a: Applied, c: PContainer, items: Content['items']): PElem[] {
  // Line breaks look alike: whichever the translation put first, the page's first one goes there.
  const breaks = items.filter((i) => i.pe.el.localName === 'br');
  const inPageOrder = breaks.map((i) => i.pe).sort((a, b) => a.pos - b.pos);
  breaks.forEach((item, i) => (item.pe = inPageOrder[i]!));
  const order = items.map((i) => i.pe);
  const found = new Set(order);
  // An element the translation left out stays behind the one it followed.
  for (const pe of c.elems) {
    if (!found.has(pe)) order.splice(pe.pos ? order.indexOf(c.elems[pe.pos - 1]!) + 1 : 0, 0, pe);
  }
  return groupsOf(c).flatMap((group) => {
    const wanted = order.filter((pe) => group.includes(pe));
    const move = reorder(group.map((pe) => pe.el), wanted.map((pe) => pe.el));
    if (move) a.moves.push(move);
    return wanted;
  });
}

/**
 * Stretches formatting over items that belong inside it but were written next to it:
 * "<g0>if <x1/></g0> or <x2/> changes" becomes "<g0>if <x1/> or <x2/></g0> changes".
 */
function widen(list: TItem[], elems: PElem[]): TItem[] {
  let out = list;
  for (const g of list) {
    if (g.k !== 'g') continue;
    const inner = elems[g.id]?.inner;
    const belongs = (it: TItem) => it.k !== 't' && !!inner && elems[it.id]?.parent === inner;
    const at = out.indexOf(g);
    const from = Math.min(at, out.findIndex(belongs) >>> 0); // -1 (none) becomes a large number
    const to = Math.max(at, out.findLastIndex(belongs));
    const span = out.slice(from, to + 1);
    if (span.length > 1 && span.every((it) => it === g || it.k === 't' || belongs(it))) {
      const wide: TItem = { k: 'g', id: g.id, c: [...span.slice(0, at - from), ...g.c, ...span.slice(at - from + 1)] };
      out = [...out.slice(0, from), wide, ...out.slice(to + 1)];
    }
  }
  return out.map((it) => (it.k === 'g' ? { ...it, c: widen(it.c, elems) } : it));
}

/** Words to stand in for an opaque item where the item itself cannot be. */
function wordsOf(el: Element): string {
  if (isCode(el)) return el.textContent ?? '';
  if (kindOf(el) !== Kind.Inline) return '';
  let out = '';
  for (const n of el.childNodes) {
    if (n.nodeType === Node.TEXT_NODE) out += (n as Text).data;
    else if (n.nodeType === Node.ELEMENT_NODE) out += wordsOf(n as Element);
  }
  return out;
}

/**
 * Replace mode. Puts the elements in the order of the <gN>/<xN/> markers in the translation, and
 * its text into the text nodes between them. Page nodes are reused, and only ever moved within
 * their parent; revert() puts everything back.
 *
 * @param strict when true, returns null if the marker of a link, formatting, code or another item
 *               that says something is missing (the caller re-requests the segment once).
 */
export function applyReplace(seg: ReplaceTarget, translation: string, strict: boolean): Applied | null {
  const contents = new Map<PContainer, Content>();
  const used = new Set<PElem>();

  const words = (id: number) => (seg.elems[id]?.kind === 'x' ? wordsOf(seg.elems[id]!.el) : '');
  const read = (c: PContainer, list: TItem[]) => {
    const content: Content = { lead: '', items: [] };
    contents.set(c, content);
    const add = (text: string) => {
      const last = content.items[content.items.length - 1];
      if (last) last.tail += text;
      else content.lead += text;
    };
    for (const it of list) {
      if (it.k === 't') {
        add(it.v);
        continue;
      }
      const pe = seg.elems[it.id];
      if (pe?.kind === it.k && pe.parent === c && !used.has(pe)) {
        used.add(pe);
        content.items.push({ pe, tail: '' });
        if (it.k === 'g') read(pe.inner!, it.c);
      } else {
        // Misplaced, duplicated or unknown marker: keep its words, drop the marker.
        add(it.k === 'g' ? plainOf(it.c, words) : words(it.id));
      }
    }
  };
  const items = parseTagged(translation);
  read(seg.root, strict ? items : widen(items, seg.elems));

  const missing = seg.elems.filter((pe) => !used.has(pe));
  if (strict && missing.some((pe) => !isDecoration(pe.el))) return null;
  // Emphasis the translation did without: its words are already in the text around it.
  for (const pe of missing) if (pe.inner && isEmphasis(pe.el)) read(pe.inner, []);

  const a = newApplied(seg.texts);
  const view = (t: Text) => textOf(t, seg.clips);
  const put = (t: Text, v: string) => {
    const c = seg.clips?.get(t);
    write(a, t, c ? t.data.slice(0, c.start) + v + t.data.slice(c.end) : v);
  };
  for (const [c, { lead, items }] of contents) {
    const order = moveElems(a, c, items);
    const texts = c.slots.map(() => '');
    texts[0] = lead;
    for (const { pe, tail } of items) texts[order.indexOf(pe) + 1] += tail;
    const last = c.slots.length - 1;
    c.slots.forEach((slot, s) => {
      let want = texts[s]!;
      if (c === seg.root && slot.length) {
        // Keep the run's outer whitespace so it does not glue onto neighbouring inline content.
        if (s === 0 && /^\s/.test(view(slot[0]!)) && !/^\s/.test(want)) want = ' ' + want;
        if (s === last && /\s$/.test(view(slot[slot.length - 1]!)) && !/\s$/.test(want)) want += ' ';
      }
      if (slot.length) {
        const main = slot.find((t) => !seg.nested?.has(t)) ?? slot[0]!;
        for (const t of slot) put(t, t === main ? want : '');
      } else if (want) {
        const node = document.createTextNode(want);
        ourNodes.add(node);
        if (insertAt(c, order, s, node)) a.inserted.push(node);
      }
    });
  }
  return a;
}

const BLOCKY = new Set([
  'p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'dd', 'dt', 'figcaption', 'td', 'th', 'div',
  'section', 'article', 'summary', 'caption', 'legend', 'main', 'aside', 'header', 'footer', 'details', 'body',
]);

/** Bilingual mode: keep the original and add the translation right after it. */
export function applyBilingual(seg: Segment, translation: string, lang: string): Applied | null {
  // Opaque items (inline code, line breaks…) are shown by their original text.
  const xText = (id: number) => {
    const e = seg.elems[id]?.el;
    return !e || e.localName === 'br' ? ' ' : e.localName === 'img' ? '' : (e.textContent ?? '');
  };
  const text = plainOf(parseTagged(translation), xText).replace(/\s+/g, ' ').trim();
  if (!text || text === seg.plain) return null;
  const parent = seg.runLast.parentNode;
  if (!parent) return null;
  const el = document.createElement('ft-trans');
  el.setAttribute('lang', lang);
  el.setAttribute('translate', 'no');
  const blocky = BLOCKY.has(seg.block.localName) && seg.plain.length >= 24;
  el.setAttribute('data-mode', blocky ? 'block' : 'inline');
  el.textContent = text;
  ourNodes.add(el);
  parent.insertBefore(el, seg.runLast.nextSibling);
  return { originals: new Map(), written: new Map(), inserted: [], moves: [], extra: el };
}

/**
 * Undo exactly what was applied. Text the page changed in the meantime is left alone.
 *
 * @param byPage nodes the page is known to have inserted or moved since (see restoreOrder)
 */
export function revert(a: Applied, byPage?: ReadonlySet<Node>): void {
  for (const [t, v] of a.written) {
    if (t.data === v) {
      const orig = a.originals.get(t) ?? '';
      t.data = orig;
      lastWrite.set(t, orig);
    }
  }
  for (const n of a.inserted) n.parentNode?.removeChild(n);
  for (const m of [...a.moves].reverse()) restoreOrder(m, byPage);
  a.extra?.parentNode?.removeChild(a.extra);
}
