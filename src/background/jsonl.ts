/**
 * Incremental extractor for `{"i": n, "t": "..."}` objects from a streamed
 * model response. Tolerates JSON Lines, a JSON array, concatenated objects,
 * code fences and stray prose — anything outside a top-level object is ignored.
 * Each object is emitted as soon as its closing brace arrives.
 */
export class JsonObjectStream {
  private buf = '';
  private pos = 0;
  private depth = 0;
  private inStr = false;
  private esc = false;
  private start = -1;

  constructor(private readonly onItem: (i: number, t: string) => void) {}

  push(chunk: string): void {
    this.buf += chunk;
    const b = this.buf;
    for (; this.pos < b.length; this.pos++) {
      const c = b.charCodeAt(this.pos);
      if (this.inStr) {
        if (this.esc) this.esc = false;
        else if (c === 92 /* \ */) this.esc = true;
        else if (c === 34 /* " */) this.inStr = false;
        continue;
      }
      if (c === 34) {
        if (this.depth > 0) this.inStr = true;
      } else if (c === 123 /* { */) {
        if (this.depth++ === 0) this.start = this.pos;
      } else if (c === 125 /* } */ && this.depth > 0) {
        if (--this.depth === 0) {
          this.emit(b.slice(this.start, this.pos + 1));
          this.start = -1;
        }
      }
    }
    // Drop consumed text to keep memory flat on long streams.
    const keepFrom = this.start >= 0 ? this.start : this.pos;
    if (keepFrom > 4096) {
      this.buf = this.buf.slice(keepFrom);
      this.pos -= keepFrom;
      if (this.start >= 0) this.start -= keepFrom;
    }
  }

  private emit(json: string): void {
    try {
      const o = JSON.parse(json) as { i?: unknown; t?: unknown };
      const i = typeof o.i === 'string' ? Number(o.i) : o.i;
      if (typeof i === 'number' && Number.isInteger(i) && typeof o.t === 'string') this.onItem(i, o.t);
    } catch {
      /* malformed object: ignore; the segment will be reported missing and retried */
    }
  }
}
