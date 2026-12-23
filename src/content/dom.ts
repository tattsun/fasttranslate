/** DOM classification shared by the segmenter and the mutation handling. */
import type { TextKind } from '../shared/messages';

export const enum Kind {
  /** Invisible / non-text: not part of the text flow at all. */
  Ignore,
  /** Inline item kept as-is (image, code, form control…): becomes an <xN/> placeholder. */
  Opaque,
  /** Inline formatting: becomes <gN>…</gN> and its text is translated. */
  Inline,
  /** Block-level container: starts new segments. */
  Block,
  /** Block-level element whose content must never be translated (pre, contenteditable…). */
  SkipBlock,
}

const IGNORE = new Set([
  'script', 'style', 'noscript', 'template', 'head', 'title', 'meta', 'link', 'base', 'param',
  'source', 'track', 'datalist', 'rt', 'rp', 'ft-trans', 'ft-ui',
]);
const OPAQUE = new Set([
  'img', 'br', 'wbr', 'code', 'kbd', 'samp', 'var', 'tt', 'svg', 'math', 'input', 'select', 'textarea',
  'canvas', 'video', 'audio', 'iframe', 'object', 'embed', 'picture', 'meter', 'progress',
]);
const CODE = new Set(['code', 'kbd', 'samp', 'var', 'tt']);
const EMPHASIS = new Set(['abbr', 'acronym', 'b', 'cite', 'dfn', 'em', 'i', 'mark', 'small', 'strong', 'u']);
const DECORATION = new Set(['img', 'br', 'wbr', 'svg', 'picture', 'canvas']);
const INLINE = new Set([
  'a', 'abbr', 'acronym', 'b', 'bdi', 'bdo', 'big', 'button', 'cite', 'data', 'del', 'dfn', 'em', 'font',
  'i', 'ins', 'label', 'mark', 'q', 'ruby', 's', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'time',
  'u', 'output', 'nobr',
]);
const SKIP_BLOCK = new Set(['pre', 'hr']);

export function isNoTranslate(el: Element): boolean {
  return (
    el.getAttribute('translate') === 'no' ||
    el.classList.contains('notranslate') ||
    (el as HTMLElement).isContentEditable === true
  );
}

export function kindOf(el: Element): Kind {
  const name = el.localName;
  if (IGNORE.has(name)) return Kind.Ignore;
  const inlineish = OPAQUE.has(name) || INLINE.has(name);
  if (isNoTranslate(el)) return inlineish ? Kind.Opaque : Kind.SkipBlock;
  if (SKIP_BLOCK.has(name)) return Kind.SkipBlock;
  if (OPAQUE.has(name)) return Kind.Opaque;
  if (INLINE.has(name)) return Kind.Inline;
  return Kind.Block;
}

export function isCode(el: Element): boolean {
  return CODE.has(el.localName);
}

/** True for formatting that only changes how its words look, unlike a link or a button. */
export function isEmphasis(el: Element): boolean {
  return EMPHASIS.has(el.localName);
}

/** True for line breaks, images and icons: items a sentence reads the same without. */
export function isDecoration(el: Element): boolean {
  return DECORATION.has(el.localName) || (INLINE.has(el.localName) && !/\S/.test(el.textContent ?? ''));
}

const HEADINGS = 'h1,h2,h3,h4,h5,h6,[role="heading"]';
const TITLES: Readonly<Record<string, TextKind>> = {
  summary: 'heading',
  legend: 'heading',
  th: 'table header',
  dt: 'term',
  caption: 'caption',
  figcaption: 'caption',
  td: 'phrase',
  li: 'phrase',
  dd: 'phrase',
};
/** The end of a sentence anywhere in a text, or a colon that leads on to what follows it. */
const SENTENCE_RE = /[。！？]|[.!?]["'”’)\]]*(?:\s|$)|[:;：；]\s*$/;

/** What `text`, directly inside `block`, is on the page; undefined for running text. */
export function textKindOf(block: Element, text: string): TextKind | undefined {
  if (block.closest(HEADINGS)) return 'heading';
  // A cell, list item or caption can just as well hold whole sentences.
  return SENTENCE_RE.test(text) ? undefined : TITLES[block.localName];
}

/** True when an inline element contains block-level content (e.g. <a><div>…</div></a>). */
export function hasBlockDescendant(el: Element, memo: WeakMap<Element, boolean>): boolean {
  const m = memo.get(el);
  if (m !== undefined) return m;
  let r = false;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    const k = kindOf(c);
    if (k === Kind.Block || k === Kind.SkipBlock || (k === Kind.Inline && hasBlockDescendant(c, memo))) {
      r = true;
      break;
    }
  }
  memo.set(el, r);
  return r;
}

/** Nearest ancestor-or-self that hosts segments (a block, or a shadow root / document body). */
export function nearestHost(node: Node): ParentNode | null {
  const memo = new WeakMap<Element, boolean>();
  let n: Node | null = node.nodeType === Node.ELEMENT_NODE ? node : node.parentNode;
  while (n) {
    if (n.nodeType === Node.DOCUMENT_FRAGMENT_NODE) return n as ShadowRoot;
    if (n.nodeType !== Node.ELEMENT_NODE) return null;
    const el = n as Element;
    const k = kindOf(el);
    if (k === Kind.Block || (k === Kind.Inline && hasBlockDescendant(el, memo))) return el;
    n = el.parentNode;
  }
  return null;
}

export const LETTER_RE = /\p{L}/u;
