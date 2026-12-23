import type { TextKind } from '../shared/messages';
import type { Move } from './siblings';

/**
 * A segment is one translatable run of inline content inside a block, e.g. the
 * text of a <p> including its links and bold text. Its structure is kept as a
 * tree of containers so translations can be written back into the page's own
 * nodes: text node values change, elements trade places with their siblings
 * where the translation needs another word order, and new text nodes are
 * inserted if needed. No page node is ever removed, recreated or given another
 * parent. That keeps links, listeners and framework-managed DOM (React, Vue…)
 * working and makes every change exactly reversible.
 */
export interface PContainer {
  /** The element whose children this describes (null for the top-level run). */
  el: Element | null;
  /** Text nodes between element children: slots.length === elems.length + 1. */
  slots: Text[][];
  elems: PElem[];
}

export interface PElem {
  /** Placeholder number used in the serialized source (<gN> / <xN/>): the index in the segment's `elems`. */
  id: number;
  /** g = translatable formatting element, x = opaque item kept as-is. */
  kind: 'g' | 'x';
  el: Element;
  /** Index within parent.elems. */
  pos: number;
  parent: PContainer;
  inner: PContainer | null;
}

/** The part of a text node a selection covers: data[start, end). */
export interface Clip {
  start: number;
  end: number;
}

export interface Applied {
  originals: Map<Text, string>;
  written: Map<Text, string>;
  inserted: Text[];
  moves: Move[];
  extra: Element | null;
}

export type SegState = 'idle' | 'checking' | 'queued' | 'sent' | 'done' | 'skipped' | 'failed' | 'dead';

export interface Segment {
  id: number;
  host: ParentNode;
  /** IntersectionObserver target. */
  block: Element;
  /** Last top-level node of the run; bilingual translations are inserted after it. */
  runLast: Node;
  root: PContainer;
  elems: PElem[];
  texts: Text[];
  /** Serialized source sent to the model. */
  source: string;
  /** Heading, table cell…: sent along with the source. */
  kind: TextKind | undefined;
  /** Plain text (no markup), for language detection and bilingual display. */
  plain: string;
  state: SegState;
  /** Already re-requested once after a markup mismatch. */
  retried: boolean;
  /** Next request must bypass the cache. */
  fresh: boolean;
  /** Transient-error retries so far. */
  attempts: number;
  applied?: Applied;
}
