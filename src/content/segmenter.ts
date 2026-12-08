import { hasBlockDescendant, Kind, kindOf, LETTER_RE } from './dom';
import type { PContainer, PElem, Segment } from './types';

const MAX_SOURCE = 12_000;
/** A <br> ends the run once the run is this long (old-school "text with <br>s" pages). */
const BR_SPLIT_AT = 400;

/** Ancestors under which nothing is ever translated. */
const NO_TRANSLATE_SEL =
  '[translate="no"],.notranslate,pre,code,kbd,samp,textarea,script,style,noscript,template,svg,math,ft-trans,ft-ui';

export interface ScanOptions {
  /** True if the text node already belongs to a live segment. */
  isTaken(t: Text): boolean;
  onSegment(seg: Segment): void;
  onShadowRoot?(root: ShadowRoot): void;
}

let nextId = 1;

export function scan(root: ParentNode, opts: ScanOptions): void {
  const hostEl = root instanceof ShadowRoot ? root.host : (root as Element);
  if (hostEl.nodeType === Node.ELEMENT_NODE) {
    if (hostEl.closest(NO_TRANSLATE_SEL) || (hostEl as HTMLElement).isContentEditable) return;
  }
  if (root instanceof Element) {
    const k = kindOf(root);
    if (k === Kind.Ignore || k === Kind.SkipBlock || k === Kind.Opaque) return;
  }
  const memo = new WeakMap<Element, boolean>();

  const walk = (host: ParentNode): void => {
    let run: Node[] = [];
    let runChars = 0;
    const flush = () => {
      if (run.length) {
        const seg = buildSegment(host, run);
        if (seg && !seg.texts.some((t) => opts.isTaken(t))) opts.onSegment(seg);
      }
      run = [];
      runChars = 0;
    };

    for (let n = host.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === Node.TEXT_NODE) {
        run.push(n);
        runChars += (n as Text).data.length;
        continue;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      const el = n as Element;
      const k = kindOf(el);
      if (k === Kind.Ignore) continue;
      if (el.shadowRoot) {
        // Web component: its rendered text lives in the (open) shadow tree; light DOM children are slotted.
        flush();
        opts.onShadowRoot?.(el.shadowRoot);
        walk(el.shadowRoot);
        if (k !== Kind.SkipBlock && k !== Kind.Opaque) walk(el);
        continue;
      }
      if (k === Kind.Opaque) {
        if (el.localName === 'br' && runChars > BR_SPLIT_AT) {
          flush();
          continue;
        }
        run.push(el);
        continue;
      }
      if (k === Kind.Inline && !hasBlockDescendant(el, memo)) {
        run.push(el);
        runChars += el.textContent?.length ?? 0;
        continue;
      }
      flush();
      if (k === Kind.SkipBlock) continue;
      walk(el);
    }
    flush();
  };

  walk(root);
}

export function buildSegment(host: ParentNode, run: Node[]): Segment | null {
  let any = false;
  for (const n of run) {
    const s = n.textContent;
    if (s && LETTER_RE.test(s)) {
      any = true;
      break;
    }
  }
  if (!any) return null;

  const elems: PElem[] = [];
  const texts: Text[] = [];
  const make = (children: Iterable<Node>, el: Element | null): PContainer => {
    const c: PContainer = { el, slots: [[]], elems: [] };
    for (const n of children) {
      if (n.nodeType === Node.TEXT_NODE) {
        c.slots[c.slots.length - 1]!.push(n as Text);
        texts.push(n as Text);
        continue;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      const e = n as Element;
      const k = kindOf(e);
      if (k === Kind.Ignore) continue;
      const g = k === Kind.Inline && !e.shadowRoot && LETTER_RE.test(e.textContent ?? '');
      const pe: PElem = { id: elems.length, kind: g ? 'g' : 'x', el: e, pos: c.elems.length, parent: c, inner: null };
      elems.push(pe);
      c.elems.push(pe);
      c.slots.push([]);
      if (g) pe.inner = make(Array.from(e.childNodes), e);
    }
    return c;
  };

  let root = make(run, null);
  // A run that is just one formatting element (<li><a>Home</a></li>) needs no markup tokens.
  while (root.elems.length === 1 && root.elems[0]!.kind === 'g' && root.slots.every((s) => s.every((t) => !t.data.trim()))) {
    root = root.elems[0]!.inner!;
  }

  const block = host instanceof ShadowRoot ? host.host : (host as Element);
  const pre = texts.some((t) => /\S\n|\n\S/.test(t.data)) && preservesNewlines(block);
  let source = serialize(root, pre);
  if (!pre) source = source.replace(/ {2,}/g, ' ');
  source = source.trim();
  const plain = plainText(root).replace(/\s+/g, ' ').trim();
  if (!LETTER_RE.test(plain) || source.length > MAX_SOURCE) return null;

  return {
    id: nextId++,
    host,
    block,
    runLast: run[run.length - 1]!,
    root,
    elems,
    texts,
    source,
    plain,
    state: 'idle',
    retried: false,
    fresh: false,
    attempts: 0,
  };
}

export function preservesNewlines(el: Element): boolean {
  try {
    const ws = getComputedStyle(el).whiteSpace;
    return ws.startsWith('pre') || ws === 'break-spaces';
  } catch {
    return false;
  }
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ESC[c]!);

/** @param text what of each text node to serialize (a selection covers only part of its first and last ones). */
export function serialize(c: PContainer, pre = false, text: (t: Text) => string = (t) => t.data): string {
  let out = '';
  for (let s = 0; s < c.slots.length; s++) {
    for (const t of c.slots[s]!) {
      const v = text(t);
      out += esc(pre ? v : v.replace(/\s+/g, ' '));
    }
    const e = c.elems[s];
    if (e) out += e.kind === 'x' ? `<x${e.id}/>` : `<g${e.id}>${serialize(e.inner!, pre, text)}</g${e.id}>`;
  }
  return out;
}

export function plainText(c: PContainer): string {
  let out = '';
  for (let s = 0; s < c.slots.length; s++) {
    for (const t of c.slots[s]!) out += t.data;
    const e = c.elems[s];
    if (e?.kind === 'g') out += plainText(e.inner!);
    else if (e?.el.localName === 'br') out += ' ';
  }
  return out;
}

/** Ids of all g elements reachable from a container (the ones the translation must keep). */
export function reachableG(c: PContainer, out: number[] = []): number[] {
  for (const e of c.elems) {
    if (e.kind === 'g') {
      out.push(e.id);
      reachableG(e.inner!, out);
    }
  }
  return out;
}
