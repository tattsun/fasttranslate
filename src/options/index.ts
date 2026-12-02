import { parseGlossary } from '../shared/glossary';
import { localize, send, t } from '../shared/i18n';
import { findLanguage, LANGUAGES } from '../shared/languages';
import type { KeyStatus } from '../shared/messages';
import { costOf, PRICES_CHECKED } from '../shared/pricing';
import { NO_REGISTER, registerFor, registersOf } from '../shared/registers';
import {
  CUSTOM_ENDPOINT_PRESETS,
  getSettings,
  isInsecureRemote,
  MAX_GLOSSARY,
  MAX_INSTRUCTIONS,
  MODEL_ID_RE,
  normalizeBaseUrl,
  onSettingsChanged,
  originPattern,
  PROVIDERS,
  updateSettings,
  type ProviderId,
  type Settings,
} from '../shared/settings';
import {
  formatTokens,
  formatUsd,
  getUsage,
  monthKey,
  onUsageChanged,
  splitModelKey,
  summarize,
  type UsageData,
} from '../shared/usage';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];

let settings: Settings;
let keys: KeyStatus | null = null;
const cards = new Map<ProviderId, HTMLElement>();

function setResult(card: HTMLElement, text: string, kind: 'ok' | 'err' | '' = ''): void {
  const r = card.querySelector<HTMLElement>('.result')!;
  r.textContent = text;
  r.className = `result ${kind}`;
}

function buildCards(): void {
  const tpl = $<HTMLTemplateElement>('providerCard');
  const host = tpl.parentElement!;
  for (const p of PROVIDER_IDS) {
    const frag = tpl.content.cloneNode(true) as DocumentFragment;
    const card = frag.querySelector<HTMLElement>('.card')!;
    card.dataset.provider = p;
    card.querySelector('.pname')!.textContent = p === 'custom' ? t('provider_custom') : PROVIDERS[p].label;
    const dl = card.querySelector('datalist')!;
    dl.id = `models-${p}`;
    for (const m of PROVIDERS[p].models) dl.append(new Option(m));
    const model = card.querySelector<HTMLInputElement>('.model')!;
    model.setAttribute('list', dl.id);
    const getKey = card.querySelector<HTMLAnchorElement>('.getkey')!;
    if (PROVIDERS[p].consoleUrl) getKey.href = PROVIDERS[p].consoleUrl;
    else getKey.remove();
    localize(card);
    if (p === 'custom') setupCustom(card);

    const radio = card.querySelector<HTMLInputElement>('input[type=radio]')!;
    radio.value = p;
    radio.addEventListener('change', () => radio.checked && void updateSettings({ provider: p }));

    card.querySelector('.key-form')!.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = card.querySelector<HTMLInputElement>('.key')!;
      const key = input.value.trim();
      if (!key) return;
      const r = await send<KeyStatus>({ t: 'setKey', provider: p, key });
      input.value = ''; // never keep the key in the page longer than needed
      if (r.ok) {
        keys = r.data;
        setResult(card, t('saved'), 'ok');
        if (PROVIDERS[settings.provider].keyRequired && !keys[settings.provider].set) await updateSettings({ provider: p });
      } else {
        setResult(card, t(r.message) || r.message, 'err');
      }
      render();
    });

    model.addEventListener('change', async () => {
      const v = model.value.trim();
      if (!MODEL_ID_RE.test(v)) {
        setResult(card, t('invalid_model'), 'err');
        model.value = settings.models[p];
        return;
      }
      await updateSettings({ models: { ...settings.models, [p]: v } });
      setResult(card, t('saved'), 'ok');
    });

    card.querySelector('.test')!.addEventListener('click', async () => {
      setResult(card, t('testing'));
      const r = await send<{ sample: string; ms: number }>({ t: 'testKey', provider: p });
      if (r.ok) setResult(card, t('testOk', [String(r.data.ms), r.data.sample.slice(0, 80)]), 'ok');
      else setResult(card, `${t('err_' + r.code)} ${r.message}`.trim(), 'err');
    });

    card.querySelector('.del')!.addEventListener('click', async () => {
      const r = await send<KeyStatus>({ t: 'deleteKey', provider: p });
      if (r.ok) keys = r.data;
      setResult(card, t('deleted'));
      render();
    });

    cards.set(p, card);
    host.append(frag);
  }
}

/** Extra fields for the OpenAI-compatible / local LLM card. */
function setupCustom(card: HTMLElement): void {
  card.classList.add('custom');
  card.querySelector<HTMLElement>('.url-block')!.hidden = false;
  card.querySelector<HTMLInputElement>('.key')!.placeholder = t('keyOptional');
  card.querySelector('.key-form .save')!.classList.remove('primary');
  const list = card.querySelector<HTMLDataListElement>('.url-presets')!;
  list.id = 'url-presets';
  for (const preset of CUSTOM_ENDPOINT_PRESETS) {
    const o = new Option(preset.url);
    o.label = preset.label;
    list.append(o);
  }
  const input = card.querySelector<HTMLInputElement>('.baseurl')!;
  input.setAttribute('list', list.id);
  input.addEventListener('input', () => {
    card.querySelector<HTMLElement>('.insecure')!.hidden = !isInsecureRemote(input.value.trim());
  });
  card.querySelector('.url-form')!.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = normalizeBaseUrl(input.value);
    if (!url) {
      setResult(card, t('invalid_url'), 'err');
      return;
    }
    // Ask for access to just this server (first await: keeps the click's user gesture).
    const granted = await chrome.permissions.request({ origins: [originPattern(url)] }).catch(() => false);
    await updateSettings({ customBaseUrl: url });
    setResult(card, granted ? t('saved') : t('permissionDenied'), granted ? 'ok' : 'err');
  });
}

function customReady(): boolean {
  return !!settings.customBaseUrl && !!settings.models.custom;
}

function chip(text: string, onRemove: () => void): HTMLLIElement {
  const li = document.createElement('li');
  li.append(document.createTextNode(text));
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = '×';
  b.title = t('remove');
  b.setAttribute('aria-label', `${t('remove')} ${text}`);
  b.addEventListener('click', onRemove);
  li.append(b);
  return li;
}

function emptyChip(): HTMLLIElement {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = t('autoSitesEmpty');
  return li;
}

function render(): void {
  for (const [p, card] of cards) {
    const info = keys?.[p];
    const badge = card.querySelector<HTMLElement>('.badge')!;
    card.querySelector<HTMLButtonElement>('.del')!.disabled = !info?.set;
    if (p === 'custom') {
      const ready = customReady();
      badge.textContent = ready ? t('endpointSet', new URL(settings.customBaseUrl).host) : t('keyNotSet');
      badge.classList.toggle('set', ready);
      card.querySelector<HTMLButtonElement>('.test')!.disabled = !ready;
      const url = card.querySelector<HTMLInputElement>('.baseurl')!;
      if (document.activeElement !== url) url.value = settings.customBaseUrl;
      card.querySelector<HTMLElement>('.insecure')!.hidden = !isInsecureRemote(url.value);
    } else {
      badge.textContent = info?.set ? t('keySet', info.hint ?? '') : t('keyNotSet');
      badge.classList.toggle('set', !!info?.set);
      card.querySelector<HTMLButtonElement>('.test')!.disabled = !info?.set;
    }
    const model = card.querySelector<HTMLInputElement>('.model')!;
    if (document.activeElement !== model) model.value = settings.models[p];
    const radio = card.querySelector<HTMLInputElement>('input[type=radio]')!;
    radio.checked = settings.provider === p;
    card.classList.toggle('selected', settings.provider === p);
  }
  $<HTMLSelectElement>('target').value = settings.targetLang;
  renderRegister();
  document.querySelectorAll<HTMLButtonElement>('.seg button').forEach((b) =>
    b.setAttribute('aria-checked', String(b.dataset.mode === settings.displayMode)),
  );
  $<HTMLInputElement>('concurrency').value = String(settings.concurrency);
  $('concurrencyOut').textContent = String(settings.concurrency);
  $<HTMLInputElement>('showPill').checked = settings.showPill;
  $<HTMLInputElement>('autoAll').checked = settings.autoAllForeign;
  $<HTMLInputElement>('cacheEnabled').checked = settings.cacheEnabled;
  renderStyle();
  document.querySelectorAll<HTMLInputElement>('input[name=keyStorage]').forEach((r) => (r.checked = r.value === settings.keyStorage));

  const auto = $('autoSites');
  auto.replaceChildren(
    ...(settings.autoTranslateSites.length
      ? settings.autoTranslateSites.map((o) =>
          chip(o, async () => {
            await updateSettings({ autoTranslateSites: settings.autoTranslateSites.filter((x) => x !== o) });
            if (!settings.autoAllForeign) await chrome.permissions.remove({ origins: [`${o}/*`] }).catch(() => false);
          }),
        )
      : [emptyChip()]),
  );
  const never = $('neverSites');
  never.replaceChildren(
    ...(settings.neverTranslateSites.length
      ? settings.neverTranslateSites.map((h) =>
          chip(h, () => void updateSettings({ neverTranslateSites: settings.neverTranslateSites.filter((x) => x !== h) })),
        )
      : [emptyChip()]),
  );
}

// ---------- sentence style (Japanese です・ます / である, Korean 합니다 / 해요 / 한다) ----------

/** Target language the style picker was last built for. */
let registerLang = '';

function renderRegister(): void {
  const lang = settings.targetLang;
  const choices = registersOf(lang);
  $('registerItem').hidden = !choices;
  if (!choices) return;
  const select = $<HTMLSelectElement>('register');
  if (lang !== registerLang) {
    registerLang = lang;
    $('registerLabel').textContent = t('register', findLanguage(lang).native);
    select.replaceChildren(...choices.options.map((o) => new Option(o.label, o.id)), new Option(t('registerNone'), NO_REGISTER));
  }
  select.value = registerFor(lang, settings.registers);
}

function setupRegister(): void {
  const select = $<HTMLSelectElement>('register');
  select.addEventListener('change', () => void updateSettings({ registers: { ...settings.registers, [registerLang]: select.value } }));
}

// ---------- custom instructions & glossary ----------

/** Values last loaded from settings: a textarea still holding them has no unsaved edits. */
let styleSynced = { instructions: '', glossary: '' };

function styleDirty(): boolean {
  return (
    $<HTMLTextAreaElement>('instructions').value !== settings.customInstructions ||
    $<HTMLTextAreaElement>('glossary').value !== settings.glossary
  );
}

function setupStyle(): void {
  const ins = $<HTMLTextAreaElement>('instructions');
  const glo = $<HTMLTextAreaElement>('glossary');
  ins.maxLength = MAX_INSTRUCTIONS;
  glo.maxLength = MAX_GLOSSARY;
  for (const el of [ins, glo]) {
    el.addEventListener('input', () => {
      $('styleResult').textContent = '';
      $<HTMLButtonElement>('saveStyle').disabled = !styleDirty();
    });
  }
  $('styleForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await updateSettings({ customInstructions: ins.value, glossary: glo.value });
    const r = $('styleResult');
    r.textContent = t('styleSaved', String(parseGlossary(glo.value).length));
    r.className = 'result ok';
  });
}

function renderStyle(): void {
  const ins = $<HTMLTextAreaElement>('instructions');
  const glo = $<HTMLTextAreaElement>('glossary');
  // Never overwrite edits that have not been saved yet.
  if (ins.value === styleSynced.instructions) ins.value = settings.customInstructions;
  if (glo.value === styleSynced.glossary) glo.value = settings.glossary;
  styleSynced = { instructions: settings.customInstructions, glossary: settings.glossary };
  $<HTMLButtonElement>('saveStyle').disabled = !styleDirty();
}

// ---------- usage ----------

const locale = chrome.i18n.getUILanguage();
let usage: UsageData = { months: {} };
let usageMonth = monthKey();

function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(new Date(y!, m! - 1, 1));
}

function td(text: string, title?: string): HTMLTableCellElement {
  const c = document.createElement('td');
  c.textContent = text;
  if (title) c.title = title;
  return c;
}

function renderUsage(): void {
  const months = [...new Set([monthKey(), ...Object.keys(usage.months)])].sort().reverse();
  if (!months.includes(usageMonth)) usageMonth = months[0]!;
  $<HTMLSelectElement>('usageMonth').replaceChildren(...months.map((m) => new Option(monthLabel(m), m, false, m === usageMonth)));

  const month = usage.months[usageMonth];
  const sum = summarize(month);
  const num = new Intl.NumberFormat(locale);
  $('usageCost').textContent = `≈ ${formatUsd(sum.cost, locale)}`;
  $('usageTokens').textContent = t('usageTotals', [formatTokens(sum.tokens, locale), num.format(sum.req)]);

  const rows = Object.entries(month?.models ?? {})
    .map(([k, u]) => ({ ...splitModelKey(k), u, cost: costOf(splitModelKey(k).model, u.in, u.out) }))
    .sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1) || b.u.in + b.u.out - (a.u.in + a.u.out));
  $('usageRows').replaceChildren(
    ...rows.map(({ provider, model, u, cost }) => {
      const tr = document.createElement('tr');
      const name = document.createElement('td');
      const engine = document.createElement('span');
      engine.className = 'engine';
      engine.textContent = provider === 'custom' ? t('short_custom') : PROVIDERS[provider].short;
      name.append(document.createTextNode(`${model} `), engine);
      // Some compatible servers do not report token counts.
      const reported = u.in + u.out > 0;
      tr.append(
        name,
        td(num.format(u.req)),
        reported ? td(formatTokens(u.in, locale), num.format(u.in)) : td('—', t('usageNotReported')),
        reported ? td(formatTokens(u.out, locale), num.format(u.out)) : td('—', t('usageNotReported')),
        cost === null ? td('—', t('usageNoPrice')) : td(formatUsd(cost, locale)),
      );
      return tr;
    }),
  );
  $('usageTable').hidden = !rows.length;
  $('usageEmpty').hidden = rows.length > 0;

  const seen = (month?.cached ?? 0) + (month?.translated ?? 0);
  $('usageCache').hidden = !seen;
  if (seen) {
    $('usageCache').textContent = t('usageCache', [num.format(month!.cached), num.format(seen), String(Math.round((month!.cached / seen) * 100))]);
  }
  $<HTMLButtonElement>('resetUsage').disabled = !Object.keys(usage.months).length;
}

function setupUsage(): void {
  $('usageHelp').textContent = t('usageHelp', monthLabel(PRICES_CHECKED));
  $<HTMLSelectElement>('usageMonth').addEventListener('change', (e) => {
    usageMonth = (e.target as HTMLSelectElement).value;
    renderUsage();
  });
  $('resetUsage').addEventListener('click', async () => {
    if (!confirm(t('resetUsageConfirm'))) return;
    await send({ t: 'resetUsage' });
  });
  onUsageChanged((u) => {
    usage = u;
    renderUsage();
  });
}

async function refreshCacheCount(): Promise<void> {
  const r = await send<number>({ t: 'cacheStats' });
  $('cacheCount').textContent = r.ok ? t('cacheCount', String(r.data)) : '';
}

async function init(): Promise<void> {
  localize();
  document.title = t('opt_title');
  settings = await getSettings();
  const ks = await send<KeyStatus>({ t: 'keyStatus' });
  keys = ks.ok ? ks.data : null;
  buildCards();
  setupRegister();
  setupStyle();
  setupUsage();
  usage = await getUsage();

  const target = $<HTMLSelectElement>('target');
  for (const l of LANGUAGES) target.add(new Option(`${l.native} — ${l.name}`, l.code));
  target.addEventListener('change', () => void updateSettings({ targetLang: target.value }));

  document.querySelectorAll<HTMLButtonElement>('.seg button').forEach((b) =>
    b.addEventListener('click', () => void updateSettings({ displayMode: b.dataset.mode as Settings['displayMode'] })),
  );
  const conc = $<HTMLInputElement>('concurrency');
  conc.addEventListener('input', () => ($('concurrencyOut').textContent = conc.value));
  conc.addEventListener('change', () => void updateSettings({ concurrency: Number(conc.value) }));
  $<HTMLInputElement>('showPill').addEventListener('change', (e) => void updateSettings({ showPill: (e.target as HTMLInputElement).checked }));
  $<HTMLInputElement>('cacheEnabled').addEventListener('change', (e) => void updateSettings({ cacheEnabled: (e.target as HTMLInputElement).checked }));

  $<HTMLInputElement>('autoAll').addEventListener('change', async (e) => {
    const box = e.target as HTMLInputElement;
    if (box.checked) {
      // First await in the handler so the permission prompt keeps the user gesture.
      const granted = await chrome.permissions.request({ origins: ['*://*/*'] });
      if (!granted) {
        box.checked = false;
        return;
      }
      await updateSettings({ autoAllForeign: true });
    } else {
      // Drop the broad permission again (least privilege). Per-site entries that it was
      // covering lose access too, so keep only the ones that are still granted.
      await chrome.permissions.remove({ origins: ['*://*/*'] }).catch(() => false);
      const still: string[] = [];
      for (const o of settings.autoTranslateSites) {
        if (await chrome.permissions.contains({ origins: [`${o}/*`] }).catch(() => false)) still.push(o);
      }
      await updateSettings({ autoAllForeign: false, autoTranslateSites: still });
    }
  });

  $('neverForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $<HTMLInputElement>('neverInput');
    let v = input.value.trim().toLowerCase();
    try {
      if (v.includes('/')) v = new URL(v.includes('://') ? v : `https://${v}`).hostname;
    } catch {
      /* keep as typed */
    }
    v = v.replace(/^\*\./, '').replace(/^www\./, '');
    if (!/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(v)) return;
    await updateSettings({ neverTranslateSites: [...new Set([...settings.neverTranslateSites, v])] });
    input.value = '';
  });

  document.querySelectorAll<HTMLInputElement>('input[name=keyStorage]').forEach((r) =>
    r.addEventListener('change', async () => {
      if (!r.checked) return;
      const res = await send<KeyStatus>({ t: 'setKeyStorage', mode: r.value });
      if (res.ok) keys = res.data;
      render();
    }),
  );

  $('clearCache').addEventListener('click', async () => {
    await send({ t: 'clearCache' });
    await refreshCacheCount();
  });

  const cmds = await chrome.commands.getAll();
  $('shortcuts').replaceChildren(
    ...cmds
      .filter((c) => c.name !== '_execute_action')
      .map((c) => {
        const li = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = c.description ?? c.name ?? '';
        const k = document.createElement('kbd');
        k.textContent = c.shortcut || t('noShortcut');
        li.append(label, k);
        return li;
      }),
  );
  $('changeShortcuts').addEventListener('click', () => void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));

  onSettingsChanged((s) => {
    settings = s;
    render();
  });
  render();
  renderUsage();
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  await refreshCacheCount();
}

void init();
