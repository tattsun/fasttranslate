/**
 * A segment is one translatable run of inline content inside a block, e.g. the
 * text of a <p> including its links and bold text. Its structure is kept as a
 * tree of containers so translations can be written back WITHOUT moving or
 * removing any page node: only text node values change (and, if needed, new
 * text nodes are inserted). That keeps framework-managed DOM (React, Vue…)
 * intact and makes every change exactly reversible.
 */
export interface PContainer {
  /** The element whose children this describes (null for the top-level run). */
  el: Element | null;
  /** Text nodes between element children: slots.length === elems.length + 1. */
  slots: Text[][];
  elems: PElem[];
}

export interface PElem {
  /** Placeholder number used in the serialized source (<gN> / <xN/>). */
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
