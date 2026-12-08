/**
 * Writing translations back into the page.
 *
 * Model output is NEVER parsed as HTML. It is tokenized for our own <gN>/<xN/>
 * markers only; everything else is literal text that ends up in Text nodes.
 */
import { reachableG } from './segmenter';
import type { Applied, Clip, PContainer, PElem, Segment } from './types';

export type TItem = { k: 't'; v: string } | { k: 'g'; id: number; c: TItem[] } | { k: 'x'; id: number };

/** Last value this extension wrote into a text node — lets the MutationObserver ignore our own writes. */
export const lastWrite = new WeakMap<Text, string>();
/** Nodes this extension inserted into the page. */
export const ourNodes = new WeakSet<Node>();

const TAG_RE = /<\s*(\/?)\s*([gx])(\d{1,5})\s*(\/?)\s*>/gi;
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
  return { originals, written: new Map(), inserted: [], extra: null };
}

function write(a: Applied, t: Text, v: string): void {
  if (t.data === v) return;
  t.data = v;
  a.written.set(t, v);
  lastWrite.set(t, v);
}

function insertAt(c: PContainer, slot: number, node: Text): boolean {
  let parent: Node | null;
  let before: Node | null;
  if (slot < c.elems.length) {
    before = c.elems[slot]!.el;
    parent = before.parentNode;
  } else if (c.elems.length) {
    const ref = c.elems[c.elems.length - 1]!.el;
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

/**
 * Replace mode. Distributes the translated text over the original text nodes,
 * slot by slot, following the <gN> markers. No page node is moved or removed.
 *
 * @param strict when true, returns null if a formatting marker is missing
 *               (the caller re-requests the segment once).
 */
export function applyReplace(seg: ReplaceTarget, translation: string, strict: boolean): Applied | null {
  const items = parseTagged(translation);
  const slotText = new Map<PContainer, string[]>();
  const used = new Set<number>();

  const assign = (c: PContainer, list: TItem[]) => {
    let texts = slotText.get(c);
    if (!texts) slotText.set(c, (texts = c.slots.map(() => '')));
    let s = 0;
    for (const it of list) {
      if (it.k === 't') {
        texts[s] += it.v;
        continue;
      }
      const pe = seg.elems[it.id];
      if (!pe || pe.parent !== c || used.has(it.id) || pe.kind !== it.k) {
        // Misplaced, duplicated or unknown marker: keep its words, drop the marker.
        if (it.k === 'g') texts[s] += plainOf(it.c);
        continue;
      }
      used.add(it.id);
      s = pe.pos + 1;
      if (it.k === 'g') assign(pe.inner!, it.c);
    }
  };
  assign(seg.root, items);

  if (strict && reachableG(seg.root).some((id) => !used.has(id))) return null;

  const a = newApplied(seg.texts);
  const view = (t: Text) => textOf(t, seg.clips);
  const put = (t: Text, v: string) => {
    const c = seg.clips?.get(t);
    write(a, t, c ? t.data.slice(0, c.start) + v + t.data.slice(c.end) : v);
  };
  for (const [c, texts] of slotText) {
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
        if (insertAt(c, s, node)) a.inserted.push(node);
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
  return { originals: new Map(), written: new Map(), inserted: [], extra: el };
}

/** Undo exactly what was applied. Text the page changed in the meantime is left alone. */
export function revert(a: Applied): void {
  for (const [t, v] of a.written) {
    if (t.data === v) {
      const orig = a.originals.get(t) ?? '';
      t.data = orig;
      lastWrite.set(t, orig);
    }
  }
  for (const n of a.inserted) n.parentNode?.removeChild(n);
  a.extra?.parentNode?.removeChild(a.extra);
}
