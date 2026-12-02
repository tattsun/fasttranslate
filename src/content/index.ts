import {
  PORT_SELECTION,
  type ErrorCode,
  type SelectionResponse,
  type TabMessage,
  type TabStatus,
} from '../shared/messages';
import { registerFor } from '../shared/registers';
import { getSettings, hostMatches, onSettingsChanged, type Settings } from '../shared/settings';
import { applyBilingual, applyReplace, lastWrite, ourNodes, revert } from './apply';
import { Kind, kindOf, hasBlockDescendant, nearestHost } from './dom';
import { isAlreadyTarget, pageIsInTarget, scriptVerdict, type LangContext } from './lang';
import { Scheduler, type SchedulerHost } from './scheduler';
import { scan } from './segmenter';
import type { Segment } from './types';
import * as ui from './ui';

declare global {
  interface Window {
    __fastTranslateLoaded?: boolean;
  }
}

const msg = (key: string, subs?: string[]) => chrome.i18n.getMessage(key, subs) || key;

function getOrCreate<K extends object, V>(map: WeakMap<K, Set<V>>, key: K): Set<V> {
  let s = map.get(key);
  if (!s) map.set(key, (s = new Set()));
  return s;
}

class Controller implements SchedulerHost {
  active = false;
  private starting: Promise<void> | null = null;
  private settings!: Settings;
  private lang: LangContext = { target: 'en', pageIsTarget: false };
  private segs = new Set<Segment>();
  private byText = new WeakMap<Text, Segment>();
  private byElem = new WeakMap<Element, Segment>();
  private byHost = new WeakMap<ParentNode, Set<Segment>>();
  private byBlock = new WeakMap<Element, Set<Segment>>();
  private visible = new WeakSet<Element>();
  private counted = new WeakSet<Segment>();
  /** source -> translation for this page (validated results only). */
  private memo = new Map<string, string>();
  private memoKey = '';
  private io: IntersectionObserver | null = null;
  private mo: MutationObserver | null = null;
  private scheduler = new Scheduler(this);
  private stats = { total: 0, done: 0, failed: 0 };
  private error: { code: ErrorCode; message: string } | null = null;
  private rescanRoots = new Set<ParentNode>();
  private settleTimers = new WeakMap<ParentNode, ReturnType<typeof setTimeout>>();
  private churn = new WeakMap<ParentNode, { n: number; since: number }>();
  private rescanTimer: ReturnType<typeof setTimeout> | undefined;
  private gcTimer: ReturnType<typeof setInterval> | undefined;
  private pillQueued = false;

  // ---- lifecycle ----

  start(): Promise<void> {
    if (this.active) return this.starting ?? Promise.resolve();
    this.active = true;
    this.starting = this.doStart().finally(() => (this.starting = null));
    return this.starting;
  }

  private async doStart(): Promise<void> {
    this.settings = await getSettings();
    const pageIsTarget = await pageIsInTarget(this.settings.targetLang);
    if (!this.active) return;
    const s = this.settings;
    const key = [
      s.provider,
      s.customBaseUrl,
      s.models[s.provider],
      s.targetLang,
      registerFor(s.targetLang, s.registers),
      s.customInstructions,
      s.glossary,
    ].join('\u0001');
    if (key !== this.memoKey) {
      this.memo.clear();
      this.memoKey = key;
    }
    this.lang = { target: this.settings.targetLang, pageIsTarget };
    this.stats = { total: 0, done: 0, failed: 0 };
    this.error = null;
    ui.resetPillDismissal();
    // Prefetch ~¾ of a screen above and below the viewport so scrolling feels instant.
    this.io = new IntersectionObserver((e) => this.onIntersect(e), { rootMargin: '75% 0px 75% 0px' });
    this.mo = new MutationObserver((r) => this.onMutations(r));
    const body = document.body ?? document.documentElement;
    this.mo.observe(body, { childList: true, subtree: true, characterData: true });
    this.scanRoot(body);
    this.gcTimer = setInterval(() => this.gc(), 20_000);
    this.updatePill();
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    this.io?.disconnect();
    this.mo?.disconnect();
    this.io = this.mo = null;
    clearInterval(this.gcTimer);
    clearTimeout(this.rescanTimer);
    this.rescanRoots.clear();
    this.scheduler.reset();
    for (const seg of this.segs) {
      if (seg.applied) revert(seg.applied);
      seg.state = 'dead';
    }
    this.segs.clear();
    this.byText = new WeakMap();
    this.byElem = new WeakMap();
    this.byHost = new WeakMap();
    this.byBlock = new WeakMap();
    this.visible = new WeakSet();
    this.error = null;
    ui.hidePill();
  }

  async restart(): Promise<void> {
    if (!this.active) return;
    await this.starting;
    this.stop();
    await this.start();
  }

  onSettings(next: Settings, prev: Settings): void {
    if (!this.active) return;
    this.settings = next;
    const relevant =
      next.targetLang !== prev.targetLang ||
      next.provider !== prev.provider ||
      next.models[next.provider] !== prev.models[prev.provider] ||
      next.customBaseUrl !== prev.customBaseUrl ||
      next.displayMode !== prev.displayMode ||
      registerFor(next.targetLang, next.registers) !== registerFor(prev.targetLang, prev.registers) ||
      next.customInstructions !== prev.customInstructions ||
      next.glossary !== prev.glossary;
    if (relevant) void this.restart();
    else if (!next.showPill) ui.hidePill();
  }

  /** A key was added/changed: retry after an auth/no-key stop. */
  onKeysChanged(): void {
    if (this.active && this.error && ['no_key', 'auth'].includes(this.error.code)) this.retry();
  }

  private retry(): void {
    this.error = null;
    this.scheduler.resume();
    for (const seg of this.segs) {
      if ((seg.state === 'idle' || seg.state === 'failed') && this.visible.has(seg.block)) {
        seg.state = 'idle';
        seg.attempts = 0;
        this.enqueue(seg);
      }
    }
    this.updatePill();
  }

  status(): TabStatus {
    const { total, done, failed } = this.stats;
    return { active: this.active, total, done, failed, pending: Math.max(0, total - done - failed), error: this.error ?? undefined };
  }

  // ---- discovery ----

  private scanRoot(root: ParentNode): void {
    scan(root, {
      isTaken: (t) => this.byText.has(t),
      onSegment: (s) => this.register(s),
      onShadowRoot: (sr) => this.mo?.observe(sr, { childList: true, subtree: true, characterData: true }),
    });
  }

  private register(seg: Segment): void {
    this.segs.add(seg);
    for (const t of seg.texts) this.byText.set(t, seg);
    for (const e of seg.elems) this.byElem.set(e.el, seg);
    getOrCreate(this.byHost, seg.host).add(seg);
    const set = getOrCreate(this.byBlock, seg.block);
    set.add(seg);
    if (set.size === 1) this.io?.observe(seg.block);
    else if (this.visible.has(seg.block)) this.enqueue(seg);
  }

  private unregister(seg: Segment): void {
    this.segs.delete(seg);
    for (const t of seg.texts) if (this.byText.get(t) === seg) this.byText.delete(t);
    for (const e of seg.elems) if (this.byElem.get(e.el) === seg) this.byElem.delete(e.el);
    this.byHost.get(seg.host)?.delete(seg);
    const set = this.byBlock.get(seg.block);
    set?.delete(seg);
    if (set && !set.size) {
      this.byBlock.delete(seg.block);
      this.visible.delete(seg.block);
      this.io?.unobserve(seg.block);
    }
  }

  /** The page changed this segment's DOM: undo our part and forget it (it will be rescanned). */
  private invalidate(seg: Segment): void {
    if (seg.state === 'dead') return;
    if (seg.applied) revert(seg.applied);
    seg.applied = undefined;
    if (seg.state === 'done' && this.counted.has(seg)) this.stats.done--;
    if (this.counted.has(seg)) this.stats.total--;
    seg.state = 'dead';
    this.unregister(seg);
  }

  private onIntersect(entries: IntersectionObserverEntry[]): void {
    for (const e of entries) {
      const el = e.target;
      const set = this.byBlock.get(el);
      if (!set?.size) {
        this.io?.unobserve(el);
        continue;
      }
      let vis = e.isIntersecting;
      // display:contents boxes never intersect; treat them as visible.
      if (!vis && !e.boundingClientRect.width && !e.boundingClientRect.height && getComputedStyle(el).display === 'contents') vis = true;
      if (vis) {
        this.visible.add(el);
        for (const s of set) this.enqueue(s);
      } else {
        this.visible.delete(el);
        for (const s of set) this.scheduler.drop(s);
      }
    }
    this.scheduler.schedule();
  }

  private enqueue(seg: Segment): void {
    if (seg.state !== 'idle' || this.error) return;
    const memo = this.memo.get(seg.source);
    if (memo !== undefined) {
      seg.state = 'sent';
      this.count(seg);
      this.applyTo(seg, memo);
      this.updatePill();
      return;
    }
    const verdict = scriptVerdict(seg.plain, this.lang.target);
    if (verdict === true) {
      seg.state = 'skipped';
      return;
    }
    if (verdict === false) {
      this.count(seg);
      this.scheduler.add(seg);
      this.updatePill();
      return;
    }
    seg.state = 'checking';
    void isAlreadyTarget(seg.plain, this.lang).then((already) => {
      if (seg.state !== 'checking') return;
      if (already) {
        seg.state = 'skipped';
        return;
      }
      seg.state = 'idle';
      if (!this.visible.has(seg.block)) return;
      this.count(seg);
      this.scheduler.add(seg);
      this.updatePill();
    });
  }

  private count(seg: Segment): void {
    if (this.counted.has(seg)) return;
    this.counted.add(seg);
    this.stats.total++;
  }

  // ---- results ----

  onTranslated(segs: Segment[], src: string, text: string): void {
    let valid = true;
    for (const seg of segs) {
      if (seg.state !== 'sent') continue;
      if (!this.applyTo(seg, text)) valid = false;
    }
    if (valid) this.memo.set(src, text);
    this.updatePill();
  }

  /** @returns false when the markup came back broken and the segment was re-queued. */
  private applyTo(seg: Segment, text: string): boolean {
    if (this.settings.displayMode === 'bilingual') {
      seg.applied = applyBilingual(seg, text, this.settings.targetLang) ?? undefined;
    } else {
      const a = applyReplace(seg, text, !seg.retried);
      if (!a) {
        seg.retried = true;
        seg.fresh = true;
        this.scheduler.add(seg, true);
        return false;
      }
      seg.applied = a;
    }
    seg.state = 'done';
    this.stats.done++;
    return true;
  }

  onFailed(segs: Segment[]): void {
    this.stats.failed += segs.length;
    this.updatePill();
  }

  onError(code: ErrorCode, message: string): void {
    this.error = { code, message };
    this.updatePill();
  }

  onIdle(): void {
    this.updatePill();
  }

  concurrency(): number {
    return this.settings.concurrency;
  }

  // ---- page mutations ----

  private onMutations(records: MutationRecord[]): void {
    if (!this.active) return;
    for (const r of records) {
      if (r.type === 'characterData') {
        const t = r.target as Text;
        if (lastWrite.get(t) === t.data) continue; // our own write
        const seg = this.byText.get(t);
        if (seg) {
          this.invalidate(seg);
          this.rescanWhenSettled(seg.host);
        } else {
          const h = nearestHost(t);
          if (h) this.rescanWhenSettled(h);
        }
        continue;
      }
      if (r.type !== 'childList') continue;
      const added = Array.from(r.addedNodes).filter((n) => !ourNodes.has(n));
      const removed = Array.from(r.removedNodes).filter((n) => !ourNodes.has(n));
      if (!added.length && !removed.length) continue;

      // Fast path: new block-level content (infinite scroll, chat messages…) — just scan it.
      const memo = new WeakMap<Element, boolean>();
      const isBlockish = (n: Node) => {
        if (n.nodeType !== Node.ELEMENT_NODE) return n.nodeType === Node.COMMENT_NODE;
        const k = kindOf(n as Element);
        return k === Kind.Block || k === Kind.Ignore || (k === Kind.Inline && hasBlockDescendant(n as Element, memo));
      };
      if (!removed.length && added.every(isBlockish)) {
        for (const n of added) if (n.nodeType === Node.ELEMENT_NODE) this.queueRescan(n as Element);
        continue;
      }

      // Inline change inside an existing run: forget the affected segment(s) and rescan their block.
      const host = nearestHost(r.target);
      if (!host) continue;
      const affected = new Set<Segment>();
      const consider = (n: Node | null) => {
        if (!n) return;
        const s = n.nodeType === Node.TEXT_NODE ? this.byText.get(n as Text) : this.byElem.get(n as Element);
        if (s) affected.add(s);
      };
      if (r.target !== host) {
        for (let n: Node | null = r.target; n && n !== host; n = n.parentNode) consider(n);
      } else {
        consider(r.previousSibling);
        consider(r.nextSibling);
      }
      removed.forEach(consider);
      for (const s of affected) this.invalidate(s);
      this.rescanWhenSettled(host);
      for (const n of added) if (n.nodeType === Node.ELEMENT_NODE && isBlockish(n)) this.queueRescan(n as Element);
    }
  }

  /**
   * In-place edits (text streaming into a chat bubble, counters, framework re-renders) are
   * re-translated once the block has been quiet for a moment — one request for the final
   * text instead of one per token. A block that keeps getting rewritten (a page fighting the
   * translation) is left alone after a few rounds.
   */
  private rescanWhenSettled(host: ParentNode): void {
    clearTimeout(this.settleTimers.get(host));
    this.settleTimers.set(
      host,
      setTimeout(() => {
        this.settleTimers.delete(host);
        if (!this.active) return;
        const now = performance.now();
        const c = this.churn.get(host);
        if (c && now - c.since < 10_000) {
          if (++c.n > 8) return;
        } else {
          this.churn.set(host, { n: 1, since: now });
        }
        this.queueRescan(host);
      }, 350),
    );
  }

  private queueRescan(root: ParentNode): void {
    this.rescanRoots.add(root);
    if (this.rescanTimer === undefined) {
      // Coalesce bursts (streaming chat UIs, frameworks rendering in several passes).
      this.rescanTimer = setTimeout(() => {
        this.rescanTimer = undefined;
        this.flushRescans();
      }, 80);
    }
  }

  private flushRescans(): void {
    if (!this.active) return;
    const roots = [...this.rescanRoots].filter((r) => (r as Node).isConnected);
    this.rescanRoots.clear();
    const top = roots.filter((r) => !roots.some((o) => o !== r && (o as Node).contains(r as Node)));
    for (const r of top) this.scanRoot(r);
    this.scheduler.schedule();
  }

  private gc(): void {
    for (const seg of this.segs) {
      if (!seg.block.isConnected) {
        seg.state = 'dead';
        this.unregister(seg);
      }
    }
  }

  // ---- status pill ----

  private updatePill(): void {
    if (this.pillQueued) return;
    this.pillQueued = true;
    requestAnimationFrame(() => {
      this.pillQueued = false;
      this.renderPill();
    });
  }

  private renderPill(): void {
    if (!this.active || !this.settings?.showPill) return;
    const original = { label: msg('showOriginal'), onClick: () => this.stop() };
    if (this.error) {
      const { code, message } = this.error;
      const text = code === 'no_key' ? msg('errNoKey') : `${msg('err_' + code)}${message && code !== 'network' ? ' — ' + message : ''}`;
      const fix = ['no_key', 'auth', 'bad_request'].includes(code)
        ? { label: msg('openSettings'), onClick: () => void chrome.runtime.sendMessage({ t: 'openOptions' }) }
        : { label: msg('retry'), onClick: () => this.retry() };
      ui.showPill({ kind: 'error', text, actions: [fix] });
      return;
    }
    const { total, done, failed } = this.stats;
    if (this.scheduler.busy) {
      ui.showPill({ kind: 'progress', text: msg('pillTranslating', [String(done), String(total)]), actions: [original] });
    } else if (total > 0) {
      const text = failed ? msg('pillDoneWithFailures', [String(failed)]) : msg('pillDone');
      ui.showPill({ kind: 'done', text, actions: [original], autoHideMs: 2200 });
    }
  }
}

// ---- selection translation ----

function selectedText(): { text: string; rect: DOMRect | null } {
  const a = document.activeElement;
  if (a instanceof HTMLTextAreaElement || (a instanceof HTMLInputElement && /^(text|search|url|email)$/.test(a.type))) {
    const { selectionStart: s, selectionEnd: e } = a;
    if (s !== null && e !== null && e > s) return { text: a.value.slice(s, e), rect: a.getBoundingClientRect() };
  }
  const sel = getSelection();
  const text = sel?.toString() ?? '';
  const rect = sel && sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null;
  return { text, rect };
}

function translateSelection(hint?: string): void {
  const picked = selectedText();
  const text = (picked.text.trim() || hint?.trim() || '').slice(0, 6000);
  if (!text) return;
  const pop = ui.selectionPopup(picked.rect);
  const port = chrome.runtime.connect({ name: PORT_SELECTION });
  let out = '';
  let finished = false;
  port.onMessage.addListener((m: SelectionResponse) => {
    if (m.t === 'delta') {
      out += m.text;
      pop.setText(out);
    } else if (m.t === 'done') {
      finished = true;
      pop.done();
      port.disconnect();
    } else {
      finished = true;
      pop.setError(m.code === 'no_key' ? msg('errNoKey') : `${msg('err_' + m.code)} ${m.message}`.trim());
      port.disconnect();
    }
  });
  port.onDisconnect.addListener(() => {
    if (!finished && !out) pop.setError(msg('err_network'));
  });
  pop.onClose = () => {
    finished = true;
    try {
      port.disconnect();
    } catch {
      /* already closed */
    }
  };
  port.postMessage({ t: 'sel', text });
}

// ---- boot ----

async function autoStart(ctl: Controller): Promise<void> {
  if (!/^https?:$/.test(location.protocol)) return;
  const s = await getSettings();
  if (hostMatches(location.hostname, s.neverTranslateSites)) return;
  if (s.autoTranslateSites.includes(location.origin)) return ctl.start();
  if (s.autoAllForeign && !(await pageIsInTarget(s.targetLang))) return ctl.start();
}

function boot(): void {
  const ctl = new Controller();
  chrome.runtime.onMessage.addListener((m: TabMessage, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return;
    switch (m.t) {
      case 'ping':
        sendResponse({ ok: true });
        return;
      case 'status':
        sendResponse(ctl.status());
        return;
      case 'start':
        void ctl.start().then(() => sendResponse(ctl.status()));
        return true;
      case 'stop':
        ctl.stop();
        sendResponse(ctl.status());
        return;
      case 'toggle':
        if (ctl.active) {
          ctl.stop();
          sendResponse(ctl.status());
          return;
        }
        void ctl.start().then(() => sendResponse(ctl.status()));
        return true;
      case 'selection':
        translateSelection(m.text);
        sendResponse({ ok: true });
        return;
    }
  });
  onSettingsChanged((next, prev) => ctl.onSettings(next, prev));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes['secrets_v1']) ctl.onKeysChanged();
  });
  void autoStart(ctl);
}

if (!window.__fastTranslateLoaded) {
  window.__fastTranslateLoaded = true;
  boot();
}
