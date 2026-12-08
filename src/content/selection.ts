/**
 * Translating the selected text: in a popup (Alt+S), or in place (Alt+Shift+S).
 *
 * In place on a page, it works like page translation in Replace mode: the selected inline
 * content of each block is serialized with the same <gN>/<xN/> markers, translated through the
 * page pipeline (cache, glossary, sentence style) and written back into the existing text
 * nodes. Only the selected part of the first and last text node changes, links and formatting
 * stay, and "Original" on the badge undoes it exactly. In a text field or an editable area the
 * translation is typed over the selection with the browser's insert command instead, so the
 * page's editor sees an ordinary edit and Ctrl+Z undoes it.
 */
import {
  PORT_SELECTION,
  PORT_TRANSLATE,
  type ErrorCode,
  type PortRequest,
  type PortResponse,
  type SelectionRequest,
  type SelectionResponse,
} from '../shared/messages';
import { getSettings, type Settings } from '../shared/settings';
import { applyReplace, revert, textOf, type ReplaceTarget } from './apply';
import { hasBlockDescendant, Kind, kindOf, LETTER_RE } from './dom';
import { preservesNewlines, serialize } from './segmenter';
import type { Applied, Clip, PContainer, PElem } from './types';
import * as ui from './ui';

const msg = (key: string, subs?: string[]) => chrome.i18n.getMessage(key, subs) || key;

/** Longest plain text translated in one go (popup, text fields); the service worker enforces it too. */
const MAX_PLAIN = 6000;
/** Longest block the page pipeline accepts (MAX_SEG_CHARS in the service worker). */
const MAX_RUN = 12_000;
/** Longest selection replaced in place on a page; beyond that, translating the page is the better tool. */
const MAX_REPLACE = 20_000;
const MAX_BATCH_SEGS = 48;
const DONE_MS = 8000;

// ---- reading the selection ----

type Field = HTMLInputElement | HTMLTextAreaElement;

/** The focused text field, if text is selected in it. */
function focusedField(): Field | null {
  const a = document.activeElement;
  if (a instanceof HTMLTextAreaElement || (a instanceof HTMLInputElement && /^(text|search|url|email)$/.test(a.type))) {
    const { selectionStart: s, selectionEnd: e } = a;
    if (s !== null && e !== null && e > s) return a;
  }
  return null;
}

function selectedText(): { text: string; rect: DOMRect | null } {
  const f = focusedField();
  if (f) return { text: f.value.slice(f.selectionStart!, f.selectionEnd!), rect: f.getBoundingClientRect() };
  const sel = getSelection();
  const text = sel?.toString() ?? '';
  const rect = sel && sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null;
  return { text, rect };
}

/** Outermost element of the editable area `node` is in, or null when it is not editable. */
function editingHost(node: Node): HTMLElement | null {
  let el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
  if (!el?.isContentEditable) return null;
  while (el.parentElement?.isContentEditable) el = el.parentElement;
  return el;
}

/** The selected inline content of one block, ready for applyReplace. */
export interface SelectionRun extends ReplaceTarget {
  clips: Map<Text, Clip>;
  nested: Set<Text>;
  /** Text node values when the selection was read: a run the page has changed since is left alone. */
  snapshot: Map<Text, string>;
  /** Serialized like a page segment: HTML-escaped text with <gN>/<xN/> markers. */
  source: string;
}

/** True when `node` lies entirely inside `range`. */
function covers(range: Range, node: Node): boolean {
  const p = node.parentNode;
  if (!p) return false;
  const i = Array.prototype.indexOf.call(p.childNodes, node);
  return range.comparePoint(p, i) === 0 && range.comparePoint(p, i + 1) === 0;
}

/**
 * Splits a selection into blocks the way the segmenter splits a page, keeping only what the
 * range covers. Inline elements entirely inside it become markers as on a page; one the
 * selection starts or ends inside (half a link) contributes its selected text to the
 * surrounding text, so the translation is not forced into it. What the page marks as never to
 * translate (code blocks, translate="no", form fields) is kept as is — unless the whole
 * selection is inside it: then the reader asked for exactly that text.
 */
export function selectionRuns(range: Range): SelectionRun[] {
  const runs: SelectionRun[] = [];
  const anc = range.commonAncestorContainer;
  const top = anc.nodeType === Node.ELEMENT_NODE ? (anc as Element) : anc.parentElement;
  if (!top) return runs;
  for (let e: Element | null = top; e; e = e.parentElement) if (kindOf(e) === Kind.Ignore) return runs;
  const memo = new WeakMap<Element, boolean>();

  const walk = (host: Element): void => {
    let run: Node[] = [];
    const flush = () => {
      const r = run.length ? buildRun(host, run, range) : null;
      if (r) runs.push(r);
      run = [];
    };
    for (let n = host.firstChild; n; n = n.nextSibling) {
      if (!range.intersectsNode(n)) continue;
      if (n.nodeType === Node.TEXT_NODE) {
        run.push(n);
        continue;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      const el = n as Element;
      const k = kindOf(el);
      if (k === Kind.Ignore) continue;
      if (k === Kind.Opaque || (k === Kind.Inline && !hasBlockDescendant(el, memo))) {
        run.push(el);
        continue;
      }
      flush();
      if (k !== Kind.SkipBlock) walk(el);
    }
    flush();
  };

  walk(top);
  return runs;
}

function buildRun(host: Element, run: Node[], range: Range): SelectionRun | null {
  const elems: PElem[] = [];
  const texts: Text[] = [];
  const clips = new Map<Text, Clip>();
  const nested = new Set<Text>();

  const fill = (c: PContainer, children: Iterable<Node>, inPartial: boolean): void => {
    for (const n of children) {
      if (!range.intersectsNode(n)) continue;
      if (n.nodeType === Node.TEXT_NODE) {
        const t = n as Text;
        const start = t === range.startContainer ? range.startOffset : 0;
        const end = t === range.endContainer ? range.endOffset : t.data.length;
        if (start >= end) continue;
        c.slots[c.slots.length - 1]!.push(t);
        texts.push(t);
        clips.set(t, { start, end });
        if (inPartial) nested.add(t);
        continue;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      const e = n as Element;
      const k = kindOf(e);
      if (k === Kind.Ignore) continue;
      if (k === Kind.Inline && !e.shadowRoot && !covers(range, e)) {
        fill(c, Array.from(e.childNodes), true);
        continue;
      }
      const g = k === Kind.Inline && !e.shadowRoot && LETTER_RE.test(e.textContent ?? '');
      const pe: PElem = { id: elems.length, kind: g ? 'g' : 'x', el: e, pos: c.elems.length, parent: c, inner: null };
      elems.push(pe);
      c.elems.push(pe);
      c.slots.push([]);
      if (g) {
        pe.inner = { el: e, slots: [[]], elems: [] };
        fill(pe.inner, Array.from(e.childNodes), false);
      }
    }
  };

  let root: PContainer = { el: null, slots: [[]], elems: [] };
  fill(root, run, false);
  const view = (t: Text) => textOf(t, clips);
  if (!texts.some((t) => LETTER_RE.test(view(t)))) return null;
  // A selection that is just one link or bold phrase needs no markers.
  while (root.elems.length === 1 && root.elems[0]!.kind === 'g' && root.slots.every((s) => s.every((t) => !view(t).trim()))) {
    root = root.elems[0]!.inner!;
  }
  const pre = texts.some((t) => /\S\n|\n\S/.test(view(t))) && preservesNewlines(host);
  let source = serialize(root, pre, view);
  if (!pre) source = source.replace(/ {2,}/g, ' ');
  source = source.trim();
  return { root, elems, texts, clips, nested, snapshot: new Map(texts.map((t) => [t, t.data])), source };
}

/** False once the page has changed any of the run's text since the selection was read. */
export function intact(run: SelectionRun): boolean {
  for (const [t, v] of run.snapshot) if (!t.isConnected || t.data !== v) return false;
  return true;
}

// ---- translation requests ----

interface StreamHandlers {
  delta?(text: string): void;
  done(text: string): void;
  fail(code: ErrorCode, message: string): void;
  /** The connection dropped before the answer was complete (default: a network error). */
  lost?(partial: string): void;
}

/** Streams the plain-text translation of `text`. Returns a function that cancels it. */
function streamTranslation(text: string, h: StreamHandlers): () => void {
  const port = chrome.runtime.connect({ name: PORT_SELECTION });
  let out = '';
  let finished = false;
  const end = () => {
    finished = true;
    try {
      port.disconnect();
    } catch {
      /* already closed */
    }
  };
  port.onMessage.addListener((m: SelectionResponse) => {
    if (finished) return;
    if (m.t === 'delta') {
      out += m.text;
      h.delta?.(out);
    } else if (m.t === 'done') {
      end();
      h.done(out);
    } else {
      end();
      h.fail(m.code, m.message);
    }
  });
  port.onDisconnect.addListener(() => {
    if (finished) return;
    finished = true;
    if (h.lost) h.lost(out);
    else h.fail('network', '');
  });
  port.postMessage({ t: 'sel', text } satisfies SelectionRequest);
  return end;
}

// ---- popup ----

export function translateSelection(hint?: string): void {
  const picked = selectedText();
  const text = (picked.text.trim() || hint?.trim() || '').slice(0, MAX_PLAIN);
  if (!text) return;
  const pop = ui.selectionPopup(picked.rect);
  pop.onClose = streamTranslation(text, {
    delta: (out) => pop.setText(out),
    done: () => pop.done(),
    fail: (code, message) => pop.setError(code === 'no_key' ? msg('errNoKey') : `${msg('err_' + code)} ${message}`.trim()),
    lost: (partial) => {
      if (!partial) pop.setError(msg('err_network'));
    },
  });
}

// ---- in place ----

interface Job {
  start(settings: Settings): void;
  cancel(): void;
}

let running: Job | null = null;

function release(job: Job): void {
  if (running === job) running = null;
}

/** Progress and results follow the badge setting; failures are always shown, or nothing would happen. */
function badge(settings: Settings, state: ui.PillState): void {
  if (state.kind === 'error' || settings.showPill) ui.showPill(state);
}

function failure(code: ErrorCode, message: string, actions: ui.Action[] = []): ui.PillState {
  const fix = ui.settingsFix(code);
  return { kind: 'error', text: ui.errorText(code, message), actions: fix ? [...actions, fix] : actions, autoHideMs: DONE_MS };
}

const tooLong = (): ui.PillState => ({ kind: 'error', text: msg('errSelectionTooLong'), autoHideMs: DONE_MS });
const progress = (): ui.PillState => ({ kind: 'progress', text: msg('translating') });

/** The translation, with the selection's own leading and trailing whitespace. */
function sameOuterSpace(original: string, translation: string): string {
  return /^\s*/.exec(original)![0] + translation.trim() + /\s*$/.exec(original)![0];
}

/**
 * Text fields and editable areas: translate the plain text, then type it over the selection.
 * `write` returns false when the selection changed meanwhile; the translation is then shown
 * in the popup instead of being lost.
 */
function editJob(original: string, anchor: () => DOMRect | null, write: (text: string) => boolean): Job | null {
  const text = original.trim();
  if (!text) return null;
  let stop: (() => void) | null = null;
  const job: Job = {
    start(settings) {
      if (text.length > MAX_PLAIN) {
        release(job);
        badge(settings, tooLong());
        return;
      }
      badge(settings, progress());
      stop = streamTranslation(text, {
        done: (out) => {
          release(job);
          if (!out.trim()) return badge(settings, failure('unknown', ''));
          if (write(sameOuterSpace(original, out))) return badge(settings, { kind: 'done', text: msg('pillReplaced'), autoHideMs: 2200 });
          if (settings.showPill) ui.hidePill();
          const pop = ui.selectionPopup(anchor());
          pop.setText(out.trim());
          pop.done();
        },
        fail: (code, message) => {
          release(job);
          badge(settings, failure(code, message));
        },
      });
    },
    cancel: () => stop?.(),
  };
  return job;
}

function fieldJob(f: Field): Job | null {
  const start = f.selectionStart!;
  const end = f.selectionEnd!;
  const original = f.value.slice(start, end);
  return editJob(
    original,
    () => f.getBoundingClientRect(),
    (text) => {
      if (!f.isConnected || f.value.slice(start, end) !== original) return false;
      f.focus({ preventScroll: true });
      f.setSelectionRange(start, end);
      // insertText keeps the field's undo history and fires the input events frameworks listen to.
      if (!document.execCommand('insertText', false, text)) {
        f.setRangeText(text, start, end, 'end');
        f.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return true;
    },
  );
}

function editableJob(sel: Selection, range: Range, host: HTMLElement): Job | null {
  const saved = range.cloneRange();
  const before = saved.toString();
  return editJob(
    sel.toString(), // unlike Range#toString, keeps the line breaks between paragraphs
    () => (saved.collapsed ? host : saved).getBoundingClientRect(),
    (text) => {
      if (!host.isConnected || saved.toString() !== before) return false;
      host.focus({ preventScroll: true });
      const s = getSelection();
      if (!s) return false;
      s.removeAllRanges();
      s.addRange(saved);
      document.execCommand('insertText', false, text);
      // Rich editors may handle the input themselves; what counts is whether the text changed.
      return saved.toString() !== before;
    },
  );
}

/** Splits runs into requests of about `budget` characters, in document order. */
function batchesOf(runs: SelectionRun[], budget: number): SelectionRun[][] {
  const out: SelectionRun[][] = [];
  let cur: SelectionRun[] = [];
  let chars = 0;
  for (const r of runs) {
    if (cur.length && (chars + r.source.length > budget || cur.length >= MAX_BATCH_SEGS)) {
      out.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(r);
    chars += r.source.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

function pageJob(runs: SelectionRun[], sel: Selection): Job {
  let port: chrome.runtime.Port | null = null;
  const close = () => {
    const p = port;
    port = null;
    release(job);
    try {
      p?.disconnect();
    } catch {
      /* already closed */
    }
  };
  const job: Job = {
    start(settings) {
      const total = runs.reduce((n, r) => n + r.source.length, 0);
      if (total > MAX_REPLACE || runs.some((r) => r.source.length > MAX_RUN)) {
        release(job);
        badge(settings, tooLong());
        return;
      }
      // Rewriting the text under a live selection would leave a meaningless highlight behind.
      sel.removeAllRanges();

      const applied: Applied[] = [];
      const undo: ui.Action = {
        label: msg('showOriginal'),
        onClick: () => {
          for (const a of applied.splice(0).reverse()) revert(a);
          ui.hidePill();
        },
      };
      const settled = new Set<SelectionRun>();
      const retried = new Set<SelectionRun>();
      const batches = new Map<number, SelectionRun[]>();
      let nextId = 1;
      let failed = 0;

      const p = chrome.runtime.connect({ name: PORT_TRANSLATE });
      port = p;
      const send = (list: SelectionRun[], fresh: boolean) => {
        // About one request per allowed parallel request, so the whole selection lands at once.
        const budget = Math.max(600, Math.ceil(list.reduce((n, r) => n + r.source.length, 0) / settings.concurrency));
        for (const batch of batchesOf(list, budget)) {
          const id = nextId++;
          batches.set(id, batch);
          p.postMessage({ t: 'batch', id, segs: batch.map((r) => r.source), fresh } satisfies PortRequest);
        }
      };
      const settle = (run: SelectionRun, a: Applied | null) => {
        settled.add(run);
        if (a) applied.push(a);
        else failed++;
        if (settled.size < runs.length) return;
        close();
        if (!applied.length) return badge(settings, failure('unknown', ''));
        const text = failed ? msg('pillDoneWithFailures', [String(failed)]) : msg('pillReplaced');
        badge(settings, { kind: 'done', text, actions: [undo], autoHideMs: DONE_MS });
      };
      /** One more try for a run that got no answer, or (fresh) whose markup came back broken. */
      const retry = (run: SelectionRun, fresh: boolean) => {
        if (retried.has(run)) return settle(run, null);
        retried.add(run);
        send([run], fresh);
      };

      p.onMessage.addListener((m: PortResponse) => {
        if (port !== p) return;
        const batch = batches.get(m.id);
        if (!batch) return;
        if (m.t === 'res') {
          const run = batch[m.i];
          if (!run || settled.has(run)) return;
          if (!intact(run)) return settle(run, null);
          const a = applyReplace(run, m.text, !retried.has(run));
          if (a) settle(run, a);
          else retry(run, true);
        } else if (m.t === 'end') {
          batches.delete(m.id);
          for (const i of m.missing) {
            const run = batch[i];
            if (run && !settled.has(run)) retry(run, false);
          }
        } else {
          // Stop at the first error; what was already replaced stays and can still be undone.
          close();
          badge(settings, failure(m.code, m.message, applied.length ? [undo] : []));
        }
      });
      p.onDisconnect.addListener(() => {
        if (port !== p) return;
        close();
        badge(settings, failure('network', '', applied.length ? [undo] : []));
      });
      badge(settings, progress());
      send(runs, false);
    },
    cancel: close,
  };
  return job;
}

/** What replacing the current selection takes, or null when it cannot be replaced in place. */
function prepare(): Job | null {
  const f = focusedField();
  if (f) return f.readOnly || f.disabled ? null : fieldJob(f);
  const sel = getSelection();
  const range = sel?.rangeCount ? sel.getRangeAt(0) : null;
  if (!sel || !range || range.collapsed) return null;
  const host = editingHost(range.commonAncestorContainer);
  if (host) return editableJob(sel, range, host);
  const runs = selectionRuns(range);
  return runs.length ? pageJob(runs, sel) : null;
}

/**
 * Replace the selection with its translation. Where that is impossible (nothing selected in
 * this frame, a read-only field, only code selected…) the translation opens in the popup.
 */
export async function replaceSelection(hint?: string): Promise<void> {
  const job = prepare();
  if (!job) return translateSelection(hint);
  running?.cancel();
  running = job;
  ui.resetPillDismissal();
  const settings = await getSettings();
  if (running === job) job.start(settings);
}
