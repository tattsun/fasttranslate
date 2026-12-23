/**
 * Batches visible segments and streams them through the service worker.
 *
 * Speed tricks:
 * - only segments near the viewport are queued (IntersectionObserver upstream);
 * - queued text is split evenly over the free request slots, so the whole
 *   viewport finishes at about the same time (TTFT + one small batch);
 * - identical strings on a page are requested once;
 * - every segment is applied the moment its line arrives in the stream.
 */
import { FATAL_ERRORS, PORT_TRANSLATE, textKey, type ErrorCode, type PortRequest, type PortResponse, type SourceText } from '../shared/messages';
import type { Segment } from './types';

const MIN_BATCH = 250;
const MAX_BATCH = 2400;
const MAX_SEGS = 48;
const MAX_TRANSIENT_RETRIES = 2;

interface Group {
  /** Identifies the text (textKey). */
  key: string;
  src: SourceText;
  segs: Segment[];
  done: boolean;
}

export interface SchedulerHost {
  concurrency(): number;
  /** @param key identifies the source text (textKey) */
  onTranslated(segs: Segment[], key: string, text: string): void;
  onFailed(segs: Segment[]): void;
  onError(code: ErrorCode, message: string): void;
  onIdle(): void;
}

export class Scheduler {
  private queue: Segment[] = [];
  private inflight = new Map<number, Group[]>();
  private flying = new Map<string, Group>();
  private port: chrome.runtime.Port | null = null;
  private nextId = 1;
  private pumpScheduled = false;
  private paused = false;

  constructor(private readonly host: SchedulerHost) {}

  add(seg: Segment, front = false): void {
    seg.state = 'queued';
    if (front) this.queue.unshift(seg);
    else this.queue.push(seg);
    this.schedule();
  }

  /** Segment scrolled out of range before it was sent. */
  drop(seg: Segment): void {
    if (seg.state === 'queued') seg.state = 'idle';
  }

  get busy(): boolean {
    return this.inflight.size > 0 || this.queue.some((s) => s.state === 'queued');
  }

  resume(): void {
    this.paused = false;
    this.schedule();
  }

  schedule(): void {
    if (this.pumpScheduled) return;
    this.pumpScheduled = true;
    setTimeout(() => {
      this.pumpScheduled = false;
      this.pump();
    }, 0);
  }

  private pump(): void {
    if (this.paused) return;
    this.queue = this.queue.filter((s) => s.state === 'queued');
    const max = this.host.concurrency();
    while (this.inflight.size < max && this.queue.length) {
      const free = max - this.inflight.size;
      const queuedChars = this.queue.reduce((n, s) => n + s.source.length, 0);
      const budget = Math.min(MAX_BATCH, Math.max(MIN_BATCH, Math.ceil(queuedChars / free)));
      const batch = this.take(budget);
      if (!batch) break;
      this.send(batch.groups, batch.fresh);
    }
    if (!this.busy) this.host.onIdle();
  }

  private take(budget: number): { groups: Group[]; fresh: boolean } | null {
    const groups: Group[] = [];
    const index = new Map<string, Group>();
    let chars = 0;
    let fresh: boolean | null = null;
    let i = 0;
    while (i < this.queue.length && groups.length < MAX_SEGS) {
      const seg = this.queue[i]!;
      if (seg.state !== 'queued') {
        this.queue.splice(i, 1);
        continue;
      }
      const src: SourceText = { text: seg.source, kind: seg.kind };
      const key = textKey(src);
      const already = !seg.fresh && (this.flying.get(key) ?? index.get(key));
      if (already) {
        // Same text is already on its way: piggyback.
        already.segs.push(seg);
        seg.state = 'sent';
        this.queue.splice(i, 1);
        continue;
      }
      if (fresh !== null && seg.fresh !== fresh) {
        i++; // cache-bypassing retries travel in their own batches
        continue;
      }
      if (groups.length && chars + src.text.length > budget) break;
      fresh = seg.fresh;
      const g: Group = { key, src, segs: [seg], done: false };
      groups.push(g);
      index.set(key, g);
      chars += src.text.length;
      seg.state = 'sent';
      seg.fresh = false;
      this.queue.splice(i, 1);
    }
    return groups.length ? { groups, fresh: fresh === true } : null;
  }

  private send(groups: Group[], fresh: boolean): void {
    const id = this.nextId++;
    this.inflight.set(id, groups);
    for (const g of groups) this.flying.set(g.key, g);
    const msg: PortRequest = {
      t: 'batch',
      id,
      segs: groups.map((g) => g.src),
      fresh,
    };
    try {
      this.ensurePort().postMessage(msg);
    } catch {
      this.finish(id);
      this.requeue(groups.flatMap((g) => g.segs));
      this.port = null;
    }
  }

  private ensurePort(): chrome.runtime.Port {
    if (this.port) return this.port;
    const port = chrome.runtime.connect({ name: PORT_TRANSLATE });
    port.onMessage.addListener((m: PortResponse) => this.onMessage(m));
    port.onDisconnect.addListener(() => {
      // Service worker restarted (or the extension was reloaded): resend what was in flight.
      if (this.port !== port) return;
      this.port = null;
      const pending = [...this.inflight.values()].flat().filter((g) => !g.done).flatMap((g) => g.segs);
      this.inflight.clear();
      this.flying.clear();
      if (chrome.runtime?.id) {
        this.requeue(pending);
      } else {
        this.paused = true; // extension context is gone for good
      }
    });
    this.port = port;
    return port;
  }

  private finish(id: number): Group[] | undefined {
    const groups = this.inflight.get(id);
    this.inflight.delete(id);
    if (groups) for (const g of groups) if (this.flying.get(g.key) === g) this.flying.delete(g.key);
    return groups;
  }

  private requeue(segs: Segment[]): void {
    for (const s of segs) if (s.state === 'sent') this.add(s, true);
  }

  private onMessage(m: PortResponse): void {
    const groups = this.inflight.get(m.id);
    if (!groups) return;
    if (m.t === 'res') {
      const g = groups[m.i];
      if (!g || g.done) return;
      g.done = true;
      if (this.flying.get(g.key) === g) this.flying.delete(g.key);
      this.host.onTranslated(g.segs, g.key, m.text);
      return;
    }
    this.finish(m.id);
    if (m.t === 'end') {
      for (const i of m.missing) {
        const g = groups[i];
        if (!g || g.done) continue;
        for (const s of g.segs) {
          if (s.state !== 'sent') continue;
          if (!s.retried) {
            s.retried = true;
            this.add(s, true);
          } else {
            s.state = 'failed';
          }
        }
        this.host.onFailed(g.segs.filter((s) => s.state === 'failed'));
      }
    } else {
      const segs = groups.filter((g) => !g.done).flatMap((g) => g.segs).filter((s) => s.state === 'sent');
      if (FATAL_ERRORS.has(m.code)) {
        this.paused = true;
        for (const s of segs) s.state = 'idle';
        this.host.onError(m.code, m.message);
      } else {
        const retry = segs.filter((s) => s.attempts++ < MAX_TRANSIENT_RETRIES);
        const failed = segs.filter((s) => !retry.includes(s));
        for (const s of failed) s.state = 'failed';
        if (failed.length) this.host.onFailed(failed);
        if (retry.length) {
          for (const s of retry) s.state = 'idle';
          setTimeout(() => retry.forEach((s) => s.state === 'idle' && this.add(s, true)), 1500);
        }
        if (!retry.length) this.host.onError(m.code, m.message);
      }
    }
    this.schedule();
  }

  /** Stop everything; in-flight requests are aborted when the port closes. */
  reset(): void {
    this.queue = [];
    this.inflight.clear();
    this.flying.clear();
    this.paused = false;
    const p = this.port;
    this.port = null;
    try {
      p?.disconnect();
    } catch {
      /* already gone */
    }
  }
}
