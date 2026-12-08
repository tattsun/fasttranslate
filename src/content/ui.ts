/**
 * In-page UI (status pill + selection popup), rendered inside a CLOSED shadow
 * root so page CSS cannot restyle it and page scripts cannot read into it.
 * All dynamic content is set with textContent — never innerHTML.
 */
import type { ErrorCode } from '../shared/messages';

const msg = (key: string, subs?: string[]) => chrome.i18n.getMessage(key, subs) || key;

/** Gap between the popup and the selection / viewport edge, in px. */
const GAP = 8;
/** Tallest the selection popup grows (also capped at 60% of the viewport height). */
const POP_MAX_H = 360;
/** With less room than this on both sides, the popup overlaps the selection instead. */
const POP_MIN_H = 140;

const STYLE = `
:host { all: initial; position: fixed; inset: auto 0 0 auto; z-index: 2147483647; width: 0; height: 0; }
* { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif; }
.pill {
  position: fixed; right: 16px; bottom: 16px; display: flex; align-items: center; gap: 8px;
  max-width: min(440px, calc(100vw - 32px)); padding: 8px 8px 8px 12px; border-radius: 999px;
  background: rgba(24, 24, 27, .92); color: #fafafa; font-size: 12.5px; line-height: 1.3;
  box-shadow: 0 6px 24px rgba(0,0,0,.25), 0 0 0 1px rgba(255,255,255,.06) inset;
  backdrop-filter: blur(8px); transition: opacity .25s ease, transform .25s ease; opacity: 1; transform: translateY(0);
}
.pill.hidden { opacity: 0; transform: translateY(8px); pointer-events: none; }
.pill[data-kind="error"] { background: rgba(127, 29, 29, .95); border-radius: 14px; }
.icon { width: 14px; height: 14px; flex: none; display: grid; place-items: center; }
.spin { width: 12px; height: 12px; border-radius: 50%; border: 2px solid rgba(255,255,255,.25); border-top-color: #a5b4fc; animation: spin .7s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pill[data-kind="error"] .text { white-space: normal; }
button {
  all: unset; cursor: pointer; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600;
  background: rgba(255,255,255,.12); color: inherit; white-space: nowrap;
}
button:hover { background: rgba(255,255,255,.22); }
button:focus-visible { outline: 2px solid #a5b4fc; outline-offset: 1px; }
button.x { padding: 4px 7px; background: transparent; opacity: .7; font-weight: 400; }
button.x:hover { opacity: 1; background: rgba(255,255,255,.12); }
.pop {
  position: fixed; width: min(420px, calc(100vw - 24px)); max-height: min(${POP_MAX_H}px, 60vh); display: flex; flex-direction: column;
  background: #fff; color: #18181b; border-radius: 12px; font-size: 14px; line-height: 1.6;
  box-shadow: 0 12px 40px rgba(0,0,0,.22), 0 0 0 1px rgba(0,0,0,.08);
}
@media (prefers-color-scheme: dark) {
  .pop { background: #1f1f23; color: #f4f4f5; box-shadow: 0 12px 40px rgba(0,0,0,.5), 0 0 0 1px rgba(255,255,255,.08); }
  .pop .bar { border-color: rgba(255,255,255,.08); }
  .pop button { background: rgba(255,255,255,.08); }
}
.pop .body { padding: 12px 14px; overflow: auto; white-space: pre-wrap; word-break: break-word; }
.pop .body.wait { color: #71717a; }
.pop .body.err { color: #b91c1c; }
.pop .bar { display: flex; gap: 6px; justify-content: flex-end; align-items: center; padding: 6px 8px; border-top: 1px solid rgba(0,0,0,.07); }
.pop .brand { margin-right: auto; font-size: 11px; color: #a1a1aa; padding-left: 6px; }
.pop button { background: rgba(0,0,0,.06); }
.pop button:hover { filter: brightness(.95); }
`;

let hostEl: HTMLElement | null = null;
let shadow: ShadowRoot | null = null;

function root(): ShadowRoot {
  if (hostEl?.isConnected && shadow) return shadow;
  hostEl = document.createElement('ft-ui');
  hostEl.setAttribute('translate', 'no');
  shadow = hostEl.attachShadow({ mode: 'closed' });
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLE);
    shadow.adoptedStyleSheets = [sheet];
  } catch {
    const st = document.createElement('style');
    st.textContent = STYLE;
    shadow.append(st);
  }
  document.documentElement.append(hostEl);
  return shadow;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export interface Action {
  label: string;
  onClick: () => void;
}
export interface PillState {
  kind: 'progress' | 'done' | 'error';
  text: string;
  actions?: Action[];
  autoHideMs?: number;
}

let pill: HTMLDivElement | null = null;
let hideTimer: ReturnType<typeof setTimeout> | undefined;
let dismissed = false;

export function showPill(state: PillState): void {
  if (dismissed && state.kind !== 'error') return;
  const r = root();
  if (!pill || !pill.isConnected) {
    pill = el('div', 'pill hidden');
    pill.setAttribute('role', 'status');
    pill.setAttribute('aria-live', 'polite');
    r.append(pill);
    void pill.offsetWidth; // start the fade-in from the hidden state
  }
  clearTimeout(hideTimer);
  pill.dataset.kind = state.kind;
  const icon = el('span', 'icon');
  if (state.kind === 'progress') icon.append(el('span', 'spin'));
  else icon.textContent = state.kind === 'done' ? '✓' : '⚠';
  const children: Node[] = [icon, el('span', 'text', state.text)];
  for (const a of state.actions ?? []) {
    const b = el('button', '', a.label);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      a.onClick();
    });
    children.push(b);
  }
  const close = el('button', 'x', '×');
  close.setAttribute('aria-label', chrome.i18n.getMessage('close') || 'Close');
  close.addEventListener('click', () => {
    dismissed = true;
    hidePill();
  });
  children.push(close);
  pill.replaceChildren(...children);
  pill.classList.remove('hidden');
  if (state.autoHideMs) hideTimer = setTimeout(hidePill, state.autoHideMs);
}

export function hidePill(): void {
  clearTimeout(hideTimer);
  pill?.classList.add('hidden');
}

/** Show the pill again on the next explicit start. */
export function resetPillDismissal(): void {
  dismissed = false;
}

/** Badge text for a failed request. */
export function errorText(code: ErrorCode, message: string): string {
  if (code === 'no_key') return msg('errNoKey');
  return `${msg('err_' + code)}${message && code !== 'network' ? ' — ' + message : ''}`;
}

/** A button that opens the settings, for errors only a settings change can fix (no key, rejected key, bad model). */
export function settingsFix(code: ErrorCode): Action | null {
  if (!['no_key', 'auth', 'bad_request'].includes(code)) return null;
  return { label: msg('openSettings'), onClick: () => void chrome.runtime.sendMessage({ t: 'openOptions' }) };
}

export interface SelectionPopup {
  setText(t: string): void;
  setError(t: string): void;
  done(): void;
  onClose: (() => void) | null;
}

let currentPop: { close: () => void } | null = null;

export interface PopupPlacement {
  left: number;
  /** Exactly one of top/bottom is set: a popup anchored by `bottom` grows upward. */
  top?: number;
  bottom?: number;
  maxHeight: number;
}

/**
 * Where to put the selection popup. It opens as a one-line "Translating…" and grows as the
 * translation streams in, so the side is chosen for the height it may grow to, not the height
 * it has now: below the selection if that fits, else above it (anchored by its bottom edge, so
 * it grows upward, away from the selection), else on the roomier side with its height capped to
 * the room there. Only when neither side has usable room does it cover the selection.
 */
export function placePopup(
  anchor: { left: number; top: number; bottom: number },
  width: number,
  vw: number,
  vh: number,
): PopupPlacement {
  const cap = Math.min(POP_MAX_H, vh * 0.6);
  const min = Math.min(cap, POP_MIN_H);
  const left = Math.max(12, Math.min(anchor.left, vw - width - 12));
  // Only the on-screen part of the selection matters (it may be partly scrolled away).
  const top = Math.min(Math.max(anchor.top, 0), vh);
  const bottom = Math.min(Math.max(anchor.bottom, 0), vh);
  const below = vh - bottom - 2 * GAP;
  const above = top - 2 * GAP;
  if (below >= cap || (above < cap && below >= above && below >= min)) {
    return { left, top: bottom + GAP, maxHeight: Math.min(cap, below) };
  }
  if (above >= min) return { left, bottom: vh - top + GAP, maxHeight: Math.min(cap, above) };
  return { left, bottom: GAP, maxHeight: cap };
}

export function selectionPopup(anchor: DOMRect | null): SelectionPopup {
  currentPop?.close();
  const r = root();
  const pop = el('div', 'pop');
  pop.setAttribute('role', 'dialog');
  const body = el('div', 'body wait', chrome.i18n.getMessage('translating') || 'Translating…');
  const bar = el('div', 'bar');
  const brand = el('span', 'brand', 'FastTranslate');
  const copy = el('button', '', chrome.i18n.getMessage('copy') || 'Copy');
  const closeBtn = el('button', 'x', '×');
  closeBtn.style.color = 'inherit';
  bar.append(brand, copy, closeBtn);
  pop.append(body, bar);
  r.append(pop);

  const w = pop.offsetWidth;
  const a = anchor && (anchor.width || anchor.height) ? anchor : new DOMRect(innerWidth / 2 - w / 2, innerHeight / 3, w, 0);
  const p = placePopup(a, w, innerWidth, innerHeight);
  pop.style.left = `${p.left}px`;
  if (p.top !== undefined) pop.style.top = `${p.top}px`;
  else pop.style.bottom = `${p.bottom}px`;
  pop.style.maxHeight = `${p.maxHeight}px`;

  let text = '';
  const api: SelectionPopup = {
    setText(t) {
      text = t;
      body.classList.remove('wait');
      body.textContent = t;
    },
    setError(t) {
      body.className = 'body err';
      body.textContent = t;
    },
    done() {
      if (!text) body.textContent = '—';
    },
    onClose: null,
  };
  const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
  const onDown = (e: MouseEvent) => {
    if (hostEl && !e.composedPath().includes(hostEl)) close();
  };
  const close = () => {
    removeEventListener('keydown', onKey, true);
    removeEventListener('mousedown', onDown, true);
    pop.remove();
    if (currentPop === handle) currentPop = null;
    api.onClose?.();
  };
  const handle = { close };
  currentPop = handle;
  addEventListener('keydown', onKey, true);
  addEventListener('mousedown', onDown, true);
  closeBtn.addEventListener('click', close);
  copy.addEventListener('click', () => {
    void navigator.clipboard?.writeText(text).then(() => {
      copy.textContent = chrome.i18n.getMessage('copied') || 'Copied';
    });
  });
  return api;
}
